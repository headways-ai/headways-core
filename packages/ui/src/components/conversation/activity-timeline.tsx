import * as React from 'react';

import { cn } from '../../utils';
import { StatusDot } from '../ui/status-dot';

// Presentational only: the caller maps its tool calls to ActivityStepData and
// owns the live→authoritative reconciliation.
export type ActivityStatus = 'running' | 'done' | 'error' | 'denied' | 'memory';

/** `card` draws its own chrome; `line` is the same row without it, for a transcript. */
export type ActivityFoldVariant = 'card' | 'line';

// Visually-hidden status word per row, so the glyph (which is aria-hidden, and
// whose error/denied distinction is otherwise carried by colour) is announced.
const STATUS_LABEL: Record<ActivityStatus, string> = {
  running: 'Running',
  done: 'Succeeded',
  error: 'Failed',
  denied: 'Denied',
  memory: 'Saved to memory',
};

/** A workstream image a tool returned (e.g. Read of a PNG). The host resolves
 *  `path` to a fetchable URL via `onLoadImage`. */
export interface ToolResultImage {
  /** Workspace-relative path of the image. */
  path: string;
  /** The image MIME type, when known. */
  mimeType?: string;
}

export interface ActivityStepData {
  /** Display-ready tool name (already run through the friendly-name formatter). */
  name: string;
  /** Display-ready target (file basename, query, connector op); omitted when none. */
  target?: string;
  status: ActivityStatus;
  /** Adjacent-identical runs collapsed into one row carry their count (≥1). */
  count: number;
  /** Expandable detail (a failure reason). Absent → the row shows a status line. */
  detail?: string;
  /** the tool's input args (redacted + gated upstream), shown as INPUT. */
  input?: string;
  /** the tool's result/output (redacted + gated upstream), shown as RESULT. */
  output?: string;
  /** An image the tool returned; rendered as a thumbnail in the expand panel. */
  image?: ToolResultImage;
  /** The target opens a file when clicked (only captured task files are selectable). */
  selectable?: boolean;
}

// error and denied differ by SHAPE, not just colour (WCAG 1.4.1): a failure is a
// red ✕, a refusal is a muted no-entry (circle + slash).
function ActivityGlyph({ status }: { status: ActivityStatus }) {
  return (
    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden="true">
      {status === 'running' ? (
        <span className="relative flex h-2 w-2">
          <span className="bg-primary absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" />
          <span className="bg-primary relative inline-flex h-2 w-2 rounded-full" />
        </span>
      ) : status === 'done' ? (
        <svg
          viewBox="0 0 24 24"
          className="text-primary size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M20 6 9 17l-5-5" />
        </svg>
      ) : status === 'memory' ? (
        <StatusDot className="bg-foreground-lighter/40" />
      ) : status === 'error' ? (
        <svg
          viewBox="0 0 24 24"
          className="text-destructive size-3"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.5}
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      ) : (
        // denied — a no-entry sign (circle + slash), muted.
        <svg
          viewBox="0 0 24 24"
          className="text-foreground-lighter size-3.5"
          fill="none"
          stroke="currentColor"
          strokeWidth={2.25}
        >
          <circle cx="12" cy="12" r="8" />
          <path d="M6.3 6.3l11.4 11.4" strokeLinecap="round" />
        </svg>
      )}
    </span>
  );
}

function Chevron({ expanded }: { expanded: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={cn(
        'text-foreground-lighter size-3 shrink-0 transition-transform',
        expanded && 'rotate-90',
      )}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 18l6-6-6-6" />
    </svg>
  );
}

// Tool input/output often arrives as a JSON object (`{ "skill": "…", "args": "…" }`).
// Parse it so we can render a clean key/value list instead of a raw JSON dump.
// Only a top-level object qualifies; arrays, scalars, plain text (command output,
// file contents) and clamped/truncated JSON fall through to the raw <pre>.
function parseRecord(content: string): Record<string, unknown> | null {
  const t = content.trim();
  if (t.length < 2 || t[0] !== '{' || t[t.length - 1] !== '}') return null;
  try {
    const v: unknown = JSON.parse(t);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

// One value in the key/value view. Scalars print inline (preserving whitespace
// for multi-line strings); arrays summarize as "N items" (matching the
// clarification card); nested objects recurse, indented one step per level
// (tool inputs are shallow in practice, so depth stays small).
function StructuredValue({ value }: { value: unknown }) {
  if (Array.isArray(value)) {
    return (
      <span className="text-foreground-light">
        {value.length} item{value.length === 1 ? '' : 's'}
      </span>
    );
  }
  if (value && typeof value === 'object') {
    return (
      <div className="border-default mt-1 border-l pl-2.5">
        <KeyValueList record={value as Record<string, unknown>} />
      </div>
    );
  }
  return (
    <span className="text-foreground break-words whitespace-pre-wrap">
      {typeof value === 'string' ? value : JSON.stringify(value)}
    </span>
  );
}

function KeyValueList({ record }: { record: Record<string, unknown> }) {
  return (
    <dl className="flex flex-col gap-2">
      {Object.entries(record).map(([key, value]) => (
        <div key={key}>
          <dt className="text-3xs text-foreground-lighter font-medium tracking-wide uppercase">
            {key}
          </dt>
          <dd className="text-foreground mt-0.5 text-xs">
            <StructuredValue value={value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

// One labeled section of a tool's expand panel (INPUT / RESULT / ERROR). Renders
// a JSON object as a key/value list; everything else (text output, file
// contents, errors) stays a raw block. Caps height with a show-more for long
// content.
function DetailSection({
  label,
  content,
  destructive = false,
}: {
  label: string;
  content: string;
  destructive?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const bodyId = React.useId();
  const record = parseRecord(content);

  // Structured metadata renders flush — its keys are self-describing labels, so
  // it needs neither the section header (INPUT/RESULT) nor the inset box.
  if (record) {
    return (
      <div className="mt-3 first:mt-0">
        <KeyValueList record={record} />
      </div>
    );
  }

  // Raw blobs (command output, file contents, error text) keep the labeled,
  // boxed treatment plus a show-more for long content.
  const long = content.length > 600;
  return (
    <div className="mt-3 first:mt-0">
      <div
        className={cn(
          'text-3xs mb-1 font-medium tracking-wide uppercase',
          destructive ? 'text-destructive' : 'text-foreground-light',
        )}
      >
        {label}
      </div>
      <pre
        id={bodyId}
        className={cn(
          'text-foreground overflow-auto rounded-md bg-(--background-surface-200) px-3 py-2 text-xs break-words whitespace-pre-wrap',
          open ? 'max-h-none' : 'max-h-48',
        )}
      >
        {content}
      </pre>
      {long ? (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls={bodyId}
          className="text-foreground-light hover:text-foreground focus-visible:ring-ring mt-1 rounded text-xs focus-visible:ring-2 focus-visible:outline-none"
        >
          {open ? 'Show less' : 'Show more'}
        </button>
      ) : null}
    </div>
  );
}

function ActivityRow({
  step,
  onSelectFile,
  onLoadImage,
  plain = false,
}: {
  step: ActivityStepData;
  onSelectFile?: (target: string) => void;
  onLoadImage?: (image: ToolResultImage) => Promise<string | null>;
  /** Borderless single line — a fold's rows. */
  plain?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(false);
  // Unique per row instance, so disclosures don't collide across the multiple
  // timelines a thread renders (one per message + the live one).
  const detailId = React.useId();
  const hasInput = typeof step.input === 'string' && step.input.length > 0;
  const hasOutput = typeof step.output === 'string' && step.output.length > 0;
  const hasDetail = typeof step.detail === 'string' && step.detail.length > 0;
  const clickableTarget = Boolean(step.target && step.selectable && onSelectFile);
  const imagePath = step.image?.path;
  const canShowImage = Boolean(step.image && onLoadImage);
  const [imageUrl, setImageUrl] = React.useState<string | null>(null);
  const [imageStatus, setImageStatus] = React.useState<'idle' | 'loading' | 'loaded' | 'failed'>(
    'idle',
  );
  // Resolve the image URL only once the row is expanded — a collapsed turn never
  // pays for the signed-URL round-trip. Depend on the path (not the object) so a
  // re-render with a fresh step object doesn't refetch.
  React.useEffect(() => {
    if (!expanded || !imagePath || !onLoadImage) return;
    let cancelled = false;
    setImageStatus('loading');
    setImageUrl(null);
    void onLoadImage({ path: imagePath, mimeType: step.image?.mimeType })
      .then((url) => {
        if (cancelled) return;
        setImageUrl(url);
        setImageStatus(url ? 'loaded' : 'failed');
      })
      .catch(() => {
        if (!cancelled) {
          setImageUrl(null);
          setImageStatus('failed');
        }
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the path; step.image is derived
  }, [expanded, imagePath, onLoadImage]);

  // Expand reveals the redacted, thread-gated INPUT / RESULT panel, falling back
  // to a status line for legacy / pre-settle turns that carry no captured detail.
  return (
    <li>
      <div
        className={cn(
          'overflow-hidden',
          !plain && 'border-default bg-surface-100 rounded-lg border',
        )}
      >
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-controls={detailId}
          className={cn(
            'focus-visible:ring-ring flex w-full items-center gap-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none',
            plain ? 'rounded-md py-1' : 'px-3 py-2 hover:bg-(--background-surface-200)',
          )}
        >
          <Chevron expanded={expanded} />
          <ActivityGlyph status={step.status} />
          <span className="sr-only">{STATUS_LABEL[step.status]}:</span>
          <span
            className={cn(
              'text-foreground truncate text-sm',
              step.status === 'error' && 'text-destructive',
              step.status === 'denied' && 'text-foreground-lighter',
              step.status === 'running' && 'font-semibold',
            )}
          >
            {step.name}
          </span>
          {step.target ? (
            <>
              {plain ? (
                <span
                  aria-hidden
                  className="bg-foreground-lighter size-0.5 shrink-0 rounded-full"
                />
              ) : null}
              <span className="text-foreground-light truncate text-sm">{step.target}</span>
            </>
          ) : null}
          {step.count > 1 ? (
            <span className="text-foreground-lighter text-xs tabular-nums">×{step.count}</span>
          ) : null}
          {step.status === 'memory' ? (
            <span className="text-foreground-lighter text-3xs tracking-wide uppercase">memory</span>
          ) : null}
        </button>
        {expanded ? (
          <div id={detailId} className={cn('px-3 py-2.5', !plain && 'border-default border-t')}>
            {hasInput ? <DetailSection label="Input" content={step.input!} /> : null}
            {hasOutput ? <DetailSection label="Result" content={step.output!} /> : null}
            {/* A failure's reason (errors/denied have no `output`), labeled distinctly. */}
            {hasDetail && !hasOutput ? (
              <DetailSection
                label={step.status === 'error' || step.status === 'denied' ? 'Error' : 'Detail'}
                content={step.detail!}
                destructive={step.status === 'error' || step.status === 'denied'}
              />
            ) : null}
            {canShowImage ? (
              imageStatus === 'failed' ? (
                <p className="text-foreground-lighter mt-3 text-xs">Preview unavailable</p>
              ) : imageUrl ? (
                <figure className="mt-3 first:mt-0">
                  <img
                    src={imageUrl}
                    alt=""
                    onError={() => setImageStatus('failed')}
                    className="border-default max-h-64 max-w-full rounded-md border object-contain"
                  />
                  <figcaption className="text-foreground-lighter text-3xs mt-1 truncate">
                    {step.image!.path}
                  </figcaption>
                </figure>
              ) : (
                <p className="text-foreground-lighter mt-3 text-xs">Loading image…</p>
              )
            ) : null}
            {!hasInput && !hasOutput && !hasDetail && !canShowImage ? (
              <p className="text-foreground-lighter text-xs">
                {STATUS_LABEL[step.status]}
                {step.target ? ` · ${step.target}` : ''}
              </p>
            ) : null}
            {clickableTarget ? (
              <button
                type="button"
                onClick={() => onSelectFile!(step.target!)}
                className="text-primary focus-visible:ring-ring mt-3 text-xs hover:underline focus-visible:ring-2 focus-visible:outline-none"
              >
                Open {step.target}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

// A burst of this many rows or more collapses into one summary row by default;
// shorter bursts read fine expanded, so they stay inline.
const COLLAPSE_THRESHOLD = 3;

// Summary status reflects the last step in the group — an earlier failure that
// got retried and eventually succeeded shouldn't leave the umbrella red.
function summarizeSteps(steps: ActivityStepData[]): {
  label: string;
  count: number;
  status: ActivityStatus;
} {
  const count = steps.reduce((n, s) => n + (s.count || 1), 0);
  const names = new Set(steps.map((s) => s.name));
  const label = names.size === 1 ? steps[0]!.name : `${count} tool calls`;
  const status: ActivityStatus = steps.some((s) => s.status === 'running')
    ? 'running'
    : steps[steps.length - 1]!.status;
  return { label, count, status };
}

function CollapsibleGroup({
  steps,
  onSelectFile,
  onLoadImage,
  defaultExpanded,
  className,
  title,
  detail,
  meta,
  status: statusProp,
  variant = 'card',
  plainRows = false,
  expandable = true,
}: {
  steps: ActivityStepData[];
  onSelectFile?: (target: string) => void;
  onLoadImage?: (image: ToolResultImage) => Promise<string | null>;
  defaultExpanded?: boolean;
  className?: string;
  /** Caller-composed summary; defaults to the derived tool-name label. */
  title?: string;
  /** Flushing preview beside the title (line variant), e.g. the newest call. */
  detail?: string;
  /** Caller-composed right-hand meta; defaults to the collapsed ×count. */
  meta?: string;
  /** Caller-composed verdict; defaults to the group's own last-step status. */
  status?: ActivityStatus;
  variant?: ActivityFoldVariant;
  /** Borderless rows, for a fold whose caller already draws the chrome. */
  plainRows?: boolean;
  /** While a burst is still running it stays one line and cannot be opened. */
  expandable?: boolean;
}) {
  const [expanded, setExpanded] = React.useState(Boolean(defaultExpanded) && expandable);
  const listId = React.useId();
  const derived = summarizeSteps(steps);
  const status = statusProp ?? derived.status;
  const label = title ?? derived.label;
  const metaText = meta ?? (derived.count > 1 ? `×${derived.count}` : undefined);
  const line = variant === 'line';
  const rowClass = cn(
    'flex w-full items-center gap-2 text-left transition-colors',
    // A line row sits in the prose column: same type scale, leading and left edge,
    // so a burst reads as one more line of the transcript rather than a label.
    line ? 'rounded-md leading-relaxed' : 'px-3 py-2',
    expandable &&
      'hover:bg-(--background-surface-200) focus-visible:ring-ring focus-visible:ring-2 focus-visible:outline-none',
  );
  const header = (
    <>
      {expandable ? <Chevron expanded={expanded} /> : null}
      <ActivityGlyph status={status} />
      <span className="sr-only">{STATUS_LABEL[status]}:</span>
      <span
        className={cn(
          'text-foreground min-w-0 truncate',
          line ? 'text-base' : 'text-sm',
          status === 'error' && 'text-destructive',
          status === 'denied' && 'text-foreground-lighter',
          // A live burst keeps its weight; the shimmer is its only motion.
          line && status === 'running' && 'text-shimmer',
        )}
      >
        {label}
      </span>
      {detail ? (
        <>
          <span aria-hidden className="bg-foreground-lighter size-0.5 shrink-0 rounded-full" />
          <span
            className={cn(
              'text-foreground-lighter min-w-0 truncate',
              line ? 'text-base' : 'text-sm',
              line && status === 'running' && 'text-shimmer',
            )}
          >
            {detail}
          </span>
        </>
      ) : null}
      {metaText ? (
        <span className="text-foreground-lighter shrink-0 text-xs tabular-nums">{metaText}</span>
      ) : null}
      {expandable ? (
        <span className="text-foreground-lighter text-3xs ml-auto shrink-0 tracking-wide uppercase">
          {expanded ? 'Hide' : 'Details'}
        </span>
      ) : null}
    </>
  );
  return (
    <div
      data-slot="activity-timeline"
      data-testid="activity-timeline-fold"
      data-status={status}
      className={cn('flex flex-col gap-1.5', className)}
    >
      <div
        className={cn(!line && 'border-default bg-surface-100 overflow-hidden rounded-lg border')}
      >
        {expandable ? (
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-expanded={expanded}
            aria-controls={listId}
            data-testid="activity-timeline-fold-toggle"
            className={rowClass}
          >
            {header}
          </button>
        ) : (
          <div className={rowClass} data-testid="activity-timeline-fold-row">
            {header}
          </div>
        )}
      </div>
      {expanded && expandable ? (
        <ol
          id={listId}
          data-slot="activity-timeline-steps"
          data-testid="activity-timeline-fold-steps"
          // Cap the height so a long burst (30–50 calls) scrolls in place instead
          // of pushing the rest of the conversation off-screen.
          className="border-default ml-2 flex max-h-96 flex-col gap-1.5 overflow-y-auto overscroll-contain border-l pl-3"
        >
          {steps.map((step, i) => (
            <ActivityRow
              key={i}
              step={step}
              onSelectFile={onSelectFile}
              onLoadImage={onLoadImage}
              plain={plainRows}
            />
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function ActivityTimeline({
  steps,
  onSelectFile,
  onLoadImage,
  defaultExpanded,
  grouped,
  title,
  detail,
  meta,
  status,
  variant,
  plainRows,
  expandable,
  className,
  ...props
}: {
  steps: ActivityStepData[];
  /** Open a captured file when a selectable target is clicked. */
  onSelectFile?: (target: string) => void;
  /** Resolve a tool-returned image to a fetchable URL for the expand thumbnail.
   *  Called lazily on expand; return null to show nothing. */
  onLoadImage?: (image: ToolResultImage) => Promise<string | null>;
  /** Start the fold open (the live, still-streaming burst). */
  defaultExpanded?: boolean;
  /** Fold even a 1–2 call burst, so every burst reads as one row. */
  grouped?: boolean;
  title?: string;
  /** Flushing preview beside the title, e.g. the newest call of a live burst. */
  detail?: string;
  meta?: string;
  status?: ActivityStatus;
  variant?: ActivityFoldVariant;
  /** Borderless rows inside the fold. */
  plainRows?: boolean;
  /** `false` keeps the row one line and unopenable (a burst still running). */
  expandable?: boolean;
} & Omit<React.ComponentProps<'ol'>, 'children'>) {
  if (steps.length === 0) return null;
  if (grouped || steps.length >= COLLAPSE_THRESHOLD) {
    return (
      <CollapsibleGroup
        steps={steps}
        onSelectFile={onSelectFile}
        onLoadImage={onLoadImage}
        defaultExpanded={defaultExpanded}
        className={className}
        title={title}
        detail={detail}
        meta={meta}
        status={status}
        variant={variant}
        plainRows={plainRows}
        expandable={expandable}
      />
    );
  }
  return (
    <ol data-slot="activity-timeline" className={cn('flex flex-col gap-1.5', className)} {...props}>
      {steps.map((step, i) => (
        <ActivityRow
          key={i}
          step={step}
          onSelectFile={onSelectFile}
          onLoadImage={onLoadImage}
          plain={plainRows}
        />
      ))}
    </ol>
  );
}
