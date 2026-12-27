import * as React from 'react';
import { useEffect, useRef } from 'react';

interface AudioVolumeIndicatorProps {
  /** Normalized RMS volume in the range 0–1. Each render appends the latest
   *  sample to the right side of the waveform so the visual travels left→right. */
  volume: number;
  visible?: boolean;
  className?: string;
}

export function AudioVolumeIndicator({
  volume,
  visible = true,
  className = '',
}: AudioVolumeIndicatorProps) {
  const numBars = 24;

  const historyRef = useRef<number[]>(Array(numBars).fill(0));
  const smoothedRef = useRef(0);

  useEffect(() => {
    const attack = 0.45;
    const decay = 0.25;
    const prev = smoothedRef.current;
    const next = volume > prev ? prev + (volume - prev) * attack : prev - (prev - volume) * decay;
    smoothedRef.current = next;

    const history = historyRef.current;
    history.shift();
    history.push(next);
  }, [volume]);

  if (!visible) return null;

  const history = historyRef.current;
  const peak = Math.max(0.01, ...history);

  return (
    <div
      className={`flex h-6 items-center justify-center gap-px ${className}`}
      aria-label="Audio volume indicator"
    >
      {history.map((sample, i) => {
        const normalized = sample / peak;
        const height = Math.max(2, normalized * 20);
        const age = i / (numBars - 1);
        const opacity = 0.35 + age * 0.65;
        return (
          <div
            key={i}
            className="bg-(--brand-default) flex-1 rounded-sm transition-none"
            style={{
              height: `${height}px`,
              opacity,
              minWidth: '2px',
            }}
          />
        );
      })}
    </div>
  );
}
