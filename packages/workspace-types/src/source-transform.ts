import variant from '@jitl/quickjs-singlefile-cjs-release-sync';
import type { QuickJSContext, QuickJSRuntime } from 'quickjs-emscripten-core';
import { newQuickJSWASMModuleFromVariant } from 'quickjs-emscripten-core';
import {
  buildSemanticPrompt,
  evaluateStructuredFilter,
  type SemanticPromptResult,
  type StructuredEvaluation,
} from './source-filter-evaluation.js';
import {
  SOURCE_RAW_READ_MAX_BYTES,
  SOURCE_TRANSFORM_MAX_CHARS,
  type SourceSemanticFilter,
  type SourceFilterGroup,
  type SourceFilterNode,
} from './source-routing.js';

let engine: ReturnType<typeof newQuickJSWASMModuleFromVariant> | undefined;
const MEMORY_BYTES = 16 * 1024 * 1024;
const EXPRESSION_TIMEOUT_MS = 100;
const FILTER_BUDGET_MS = 600;
/** Structured filters compare scalars, so a large expression result is a mistake. */
const STRUCTURED_RESULT_MAX_BYTES = 64 * 1024;

export type SourceSemanticInput = {
  metadata: Record<string, unknown>;
  payload: unknown;
  payloadIsJson: boolean;
  contentText: string | null;
};

type ExpressionResult = { found: true; value: unknown } | { found: false };
type ExpressionOutcome =
  | { ok: true; result: ExpressionResult }
  | { ok: false; reason: 'transform_error' };

function validExpression(expression: unknown): expression is string {
  return (
    typeof expression === 'string' &&
    expression.trim().length > 0 &&
    expression.length <= SOURCE_TRANSFORM_MAX_CHARS
  );
}

async function newRuntime(): Promise<QuickJSRuntime> {
  const quickjs = await (engine ??= newQuickJSWASMModuleFromVariant(variant));
  const runtime = quickjs.newRuntime();
  runtime.setMemoryLimit(MEMORY_BYTES);
  runtime.setMaxStackSize(256 * 1024);
  return runtime;
}

function evaluate(
  runtime: QuickJSRuntime,
  context: QuickJSContext,
  expression: string,
  data: string,
  deadline: number,
  maxResultBytes: number,
): ExpressionOutcome {
  runtime.setInterruptHandler(() => Date.now() > deadline);
  const result = context.evalCode(`(() => {
    "use strict";
    const { metadata, payload, contentText } = JSON.parse(${JSON.stringify(data)});
    const value = (\n${expression}\n);
    if ((typeof value === 'number' && !Number.isFinite(value)) || typeof value === 'function' || typeof value === 'symbol' ||
        typeof value === 'bigint' || typeof value?.then === 'function') {
      throw new TypeError('Return text or a JSON value.');
    }
    const hasValue = value !== undefined;
    return JSON.stringify({ __headwaysSourceResult: 1, hasValue, value: hasValue ? value : null });
  })()`);
  if (result.error) {
    result.error.dispose();
    return { ok: false, reason: 'transform_error' };
  }
  const serialized: unknown = context.dump(result.value);
  result.value.dispose();
  if (typeof serialized !== 'string' || Buffer.byteLength(serialized, 'utf8') > maxResultBytes) {
    return { ok: false, reason: 'transform_error' };
  }
  try {
    const parsed: unknown = JSON.parse(serialized);
    if (!parsed || typeof parsed !== 'object') return { ok: false, reason: 'transform_error' };
    const envelope = parsed as {
      __headwaysSourceResult?: unknown;
      hasValue?: unknown;
      value?: unknown;
    };
    if (envelope.__headwaysSourceResult !== 1) return { ok: false, reason: 'transform_error' };
    if (envelope.hasValue !== true) return { ok: true, result: { found: false } };
    return { ok: true, result: { found: true, value: envelope.value } };
  } catch {
    return { ok: false, reason: 'transform_error' };
  }
}

export async function evaluateSourceExpression(
  expression: string,
  input: SourceSemanticInput,
): Promise<ExpressionOutcome> {
  if (!validExpression(expression)) return { ok: false, reason: 'transform_error' };

  const runtime = await newRuntime();
  const context = runtime.newContext();
  try {
    return evaluate(
      runtime,
      context,
      expression,
      JSON.stringify(input),
      Date.now() + EXPRESSION_TIMEOUT_MS,
      // The prompt builder truncates oversized content, so allow one raw-read
      // worth of transformed text instead of failing the sample.
      SOURCE_RAW_READ_MAX_BYTES + 4096,
    );
  } finally {
    context.dispose();
    runtime.dispose();
  }
}

export async function prepareSourceSemanticPrompt(
  semantic: SourceSemanticFilter,
  input: SourceSemanticInput,
): Promise<SemanticPromptResult> {
  const evaluated = await evaluateSourceExpression(semantic.expression, input);
  if (!evaluated.ok) return evaluated;
  if (!evaluated.result.found || evaluated.result.value === null)
    return { ok: false, reason: 'empty_input' };
  const body =
    typeof evaluated.result.value === 'string'
      ? evaluated.result.value
      : JSON.stringify(evaluated.result.value);
  if (!body.trim()) return { ok: false, reason: 'empty_input' };
  return buildSemanticPrompt({
    instructions: semantic.instructions,
    metadata: input.metadata,
    content: body,
  });
}

function collectExpressions(node: SourceFilterNode, into: string[]): void {
  if ('field' in node) {
    if (!into.includes(node.field.expression)) into.push(node.field.expression);
    return;
  }
  for (const child of 'all' in node ? node.all : node.any) collectExpressions(child, into);
}

const UNSUPPORTED: StructuredEvaluation = {
  outcome: 'unsupported',
  leaves: [],
  reason: 'JavaScript expression failed or exceeded its time or memory limit.',
};

export async function evaluateSourceStructuredFilter(
  group: SourceFilterGroup,
  input: SourceSemanticInput,
): Promise<StructuredEvaluation> {
  const expressions = new Map<string, ExpressionResult>();
  const pending: string[] = [];
  collectExpressions(group, pending);
  if (!pending.every(validExpression)) return UNSUPPORTED;

  const runtime = await newRuntime();
  const context = runtime.newContext();
  try {
    // Serialize once: a filter can have up to 32 leaves over a multi-MiB source.
    const data = JSON.stringify(input);
    const budgetDeadline = Date.now() + FILTER_BUDGET_MS;
    for (const expression of pending) {
      if (Date.now() >= budgetDeadline) return UNSUPPORTED;
      const outcome = evaluate(
        runtime,
        context,
        expression,
        data,
        Math.min(budgetDeadline, Date.now() + EXPRESSION_TIMEOUT_MS),
        STRUCTURED_RESULT_MAX_BYTES,
      );
      if (!outcome.ok) return UNSUPPORTED;
      expressions.set(expression, outcome.result);
    }
  } finally {
    context.dispose();
    runtime.dispose();
  }
  return evaluateStructuredFilter(group, { expressions });
}
