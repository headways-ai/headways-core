'use client';

import { useState } from 'react';

export function InstallBlock({ pkg }: { pkg: string }) {
  const [pm, setPm] = useState<'pnpm' | 'npm' | 'yarn'>('pnpm');
  const commands = {
    pnpm: `pnpm add ${pkg}`,
    npm: `npm install ${pkg}`,
    yarn: `yarn add ${pkg}`,
  };

  return (
    <div className="not-prose border-border my-4 overflow-hidden rounded-lg border">
      <div className="border-border bg-surface-75 flex items-center gap-0 border-b">
        {(['pnpm', 'npm', 'yarn'] as const).map((name) => (
          <button
            key={name}
            type="button"
            onClick={() => setPm(name)}
            className={`cursor-pointer px-3 py-2 text-[12px] font-semibold transition-colors ${
              pm === name
                ? 'bg-surface-200 text-foreground'
                : 'text-foreground-muted hover:text-foreground-light'
            }`}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="bg-surface-75 px-4 py-3">
        <code className="text-[13px]">{commands[pm]}</code>
      </div>
    </div>
  );
}
