import type { ReactNode } from 'react';

export function VariantGrid({
  children,
  columns = 3,
  className,
}: {
  children: ReactNode;
  columns?: number;
  className?: string;
}) {
  return (
    <div
      className={`not-prose border-border my-6 grid gap-4 rounded-lg border p-6 ${className ?? ''}`}
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {children}
    </div>
  );
}

export function VariantCell({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2">
      <div className="flex min-h-[60px] items-center justify-center">{children}</div>
      {label && <span className="text-foreground-muted text-[12px] font-semibold">{label}</span>}
    </div>
  );
}
