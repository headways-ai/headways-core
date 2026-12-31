#!/usr/bin/env node
import { lstatSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const policyPath = 'config/publication/public-context-approvals.yaml';
const globChars = /[*?[\]{}]/;

function display(value) {
  return typeof value === 'string' ? value.replace(/[\r\n]/g, ' ') : '(missing)';
}

function inspect(root, parse, reportFile) {
  const findings = new Map();
  const add = (code, path) => findings.set(`${path}\0${code}`, { code, path });

  let rules = {};
  let approvals = [];
  let policyValid = false;
  try {
    const document = parse(readFileSync(resolve(root, policyPath), 'utf8'));
    if (
      document === null ||
      typeof document !== 'object' ||
      Array.isArray(document) ||
      document.version !== 1 ||
      document.rules === null ||
      typeof document.rules !== 'object' ||
      Array.isArray(document.rules) ||
      !Array.isArray(document.approvals) ||
      document.approvals.length === 0
    ) {
      add('POLICY_INVALID', policyPath);
    } else {
      rules = document.rules;
      approvals = document.approvals;
      policyValid = true;
    }
  } catch {
    add('POLICY_MISSING', policyPath);
  }

  const validApprovals = [];
  let contexts = 0;
  let occurrences = 0;
  if (policyValid) {
    for (const approval of approvals) {
      if (
        approval === null ||
        typeof approval !== 'object' ||
        typeof approval.rule !== 'string' ||
        !Object.hasOwn(rules, approval.rule)
      ) {
        add('APPROVAL_RULE_UNKNOWN', policyPath);
        continue;
      }
      if (
        typeof approval.path !== 'string' ||
        approval.path === '' ||
        approval.path.startsWith('/') ||
        approval.path.endsWith('/') ||
        globChars.test(approval.path) ||
        approval.path.split('/').includes('..')
      ) {
        add('APPROVAL_PATH_INVALID', policyPath);
        continue;
      }
      const absolute = resolve(root, approval.path);
      if (!absolute.startsWith(resolve(root) + sep)) {
        add('APPROVAL_PATH_INVALID', policyPath);
        continue;
      }
      let stat;
      try {
        stat = lstatSync(absolute);
      } catch {
        add('APPROVAL_PATH_MISSING', approval.path);
        continue;
      }
      if (!stat.isFile()) {
        add('APPROVAL_PATH_INVALID', policyPath);
        continue;
      }
      if (
        typeof approval.literal !== 'string' ||
        approval.literal === '' ||
        globChars.test(approval.literal)
      ) {
        add('APPROVAL_LITERAL_INVALID', policyPath);
        continue;
      }
      if (
        !Array.isArray(approval.contexts) ||
        approval.contexts.length === 0 ||
        approval.contexts.some(
          (context) =>
            typeof context !== 'string' ||
            context.trim() === '' ||
            !context.toLowerCase().includes(approval.literal.toLowerCase()),
        ) ||
        new Set(approval.contexts).size !== approval.contexts.length
      ) {
        add('APPROVAL_CONTEXT_INVALID', policyPath);
        continue;
      }
      const literal = approval.literal.toLowerCase();
      if (
        validApprovals.some((entry) => entry.path === approval.path && entry.literal === literal)
      ) {
        add('APPROVAL_DUPLICATE', policyPath);
        continue;
      }

      const text = readFileSync(absolute, 'utf8');
      const lines = text.split(/\r?\n/).map((line) => line.trim());
      const literalLines = lines.filter((line) => line.toLowerCase().includes(literal));
      for (const line of literalLines) {
        if (!approval.contexts.includes(line)) add('UNAPPROVED_LITERAL', approval.path);
      }
      for (const context of approval.contexts) {
        if (!literalLines.includes(context)) add('APPROVAL_CONTEXT_MISSING', approval.path);
      }
      const actualOccurrences = text.toLowerCase().split(literal).length - 1;
      const expectedOccurrences = approval.contexts.reduce(
        (sum, context) => sum + context.toLowerCase().split(literal).length - 1,
        0,
      );
      if (actualOccurrences !== expectedOccurrences) {
        add('LITERAL_MULTIPLICITY_MISMATCH', approval.path);
      }
      contexts += approval.contexts.length;
      occurrences += actualOccurrences;
      validApprovals.push({ path: approval.path, literal });
    }
  }

  let reportFindings = 0;
  let approved = 0;
  let remaining = 0;
  if (reportFile !== undefined) {
    let report;
    let reportParsed = false;
    try {
      report = JSON.parse(readFileSync(resolve(root, reportFile), 'utf8'));
      reportParsed = true;
    } catch {
      add('REPORT_INVALID', '(report)');
    }
    if (reportParsed) {
      if (
        report === null ||
        typeof report !== 'object' ||
        Array.isArray(report) ||
        !Array.isArray(report.findings)
      ) {
        add('REPORT_INVALID', '(report)');
      } else {
        for (const finding of report.findings) {
          reportFindings += 1;
          const category = finding?.category;
          const path = display(finding?.path);
          let covered = false;
          if (category === 'sensitive-pattern' && typeof finding?.detail === 'string') {
            const tokens = finding.detail
              .split(',')
              .map((token) => token.trim().toLowerCase())
              .filter(Boolean);
            covered =
              tokens.length > 0 &&
              tokens.every((token) =>
                validApprovals.some((entry) => entry.path === path && entry.literal === token),
              );
          }
          if (covered) approved += 1;
          else {
            remaining += 1;
            add('UNAPPROVED_FINDING', path);
          }
        }
      }
    }
  }

  return {
    findings: [...findings.values()].sort(
      (a, b) => a.path.localeCompare(b.path) || a.code.localeCompare(b.code),
    ),
    scanned: {
      approvals: validApprovals.length,
      contexts,
      occurrences,
      reportFindings,
      approved,
      remaining,
    },
  };
}

function main(args) {
  let json = false;
  let reportFile;
  let rootArg;
  const rest = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') json = true;
    else if (arg === '--report') {
      if (args[index + 1] === undefined) return 'USAGE';
      reportFile = args[index + 1];
      index += 1;
    } else if (arg === '--root') {
      if (args[index + 1] === undefined) return 'USAGE';
      rootArg = args[index + 1];
      index += 1;
    } else rest.push(arg);
  }
  if (rest.length > 1 || rest[0]?.startsWith('-')) return 'USAGE';
  const root = resolve(rootArg ?? rest[0] ?? repoRoot);
  try {
    if (!lstatSync(root).isDirectory()) return 'ROOT_NOT_DIRECTORY';
  } catch {
    return 'ROOT_NOT_DIRECTORY';
  }
  let parse;
  try {
    ({ parse } = createRequire(import.meta.url)('yaml'));
  } catch {
    return 'RUNTIME_DEPENDENCY_MISSING';
  }
  const { findings, scanned } = inspect(root, parse, reportFile);
  const ok = findings.length === 0;
  if (json) console.log(JSON.stringify({ ok, scanned, findings }));
  else {
    const counts = `approvals=${scanned.approvals} contexts=${scanned.contexts} occurrences=${scanned.occurrences}${
      reportFile === undefined
        ? ''
        : ` report-findings=${scanned.reportFindings} approved=${scanned.approved} remaining=${scanned.remaining}`
    }`;
    console.log(
      ok
        ? `public-context: PASS ${counts}`
        : `public-context: FAIL findings=${findings.length} ${counts}`,
    );
    for (const { code, path } of findings) console.log(`FAIL ${code} ${path}`);
  }
  process.exitCode = ok ? 0 : 1;
}

let error;
try {
  error = main(process.argv.slice(2));
} catch {
  error = 'INTERNAL_ERROR';
}
if (error) {
  console.error(`public-context: error ${error}`);
  process.exitCode = 2;
}
