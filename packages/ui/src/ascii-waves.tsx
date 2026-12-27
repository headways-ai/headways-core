'use client';

import * as React from 'react';
import { useRef, useEffect, useCallback } from 'react';

function flowField(px: number, py: number, t: number): number {
  return Math.sin(px + Math.sin(py + t * 0.1)) * Math.sin(py * px * 0.1 + t * 0.2);
}

function computeField(
  px: number,
  py: number,
  t: number,
  tension: number,
  twist: number,
): [number, number] {
  const ep = 0.05;
  let x = px,
    y = py,
    gx = 0,
    gy = 0;
  for (let i = 0; i < 20; i++) {
    const t0 = flowField(x, y, t);
    const t1 = flowField(x + ep, y, t);
    const t2 = flowField(x, y + ep, t);
    gx = (t1 - t0) / ep;
    gy = (t2 - t0) / ep;
    x += -gy * tension + gx * 0.005;
    y += gx * tension + gy * 0.005;
    x += Math.sin(t * 0.25) * twist;
    y += Math.cos(t * 0.25) * twist;
  }
  return [gx, gy];
}

interface AsciiWavesProps {
  characters?: string;
  color?: string;
  invert?: boolean;
  noiseScale?: number;
  elementSize?: number;
  speed?: number;
  intensity?: number;
  waveTension?: number;
  waveTwist?: number;
  className?: string;
}

export function AsciiWaves({
  characters = ' .:-+*=%@#',
  color = '#B4FB6D',
  invert = false,
  noiseScale = 2.0,
  elementSize = 14,
  speed = 0.4,
  intensity = 0.8,
  waveTension = 0.3,
  waveTwist = 0.08,
  className = '',
}: AsciiWavesProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animRef = useRef<number>(0);
  const startTime = useRef(0);
  const reducedMotionRef = useRef(false);

  const render = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio, 2);
    const w = rect.width,
      h = rect.height;

    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.scale(dpr, dpr);
    }

    const t = ((performance.now() - startTime.current) / 1000) * speed;
    const cols = Math.ceil(w / elementSize);
    const rows = Math.ceil(h / elementSize);

    ctx.clearRect(0, 0, w, h);
    ctx.font = `bold ${elementSize * 0.85}px monospace`;
    ctx.fillStyle = color;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const px = col * elementSize;
        const py = row * elementSize;
        const cx = px + elementSize / 2;
        const cy = py + elementSize / 2;

        const sx = (px / w) * noiseScale;
        const sy = (py / h) * noiseScale;
        const [gx, gy] = computeField(sx, sy, t, waveTension, waveTwist);
        let val = Math.sqrt(gx * gx + gy * gy) * intensity;
        val = Math.min(Math.max(val, 0), 1);
        if (invert) val = 1 - val;

        const charIdx = Math.floor(val * (characters.length - 1));
        const char = characters[charIdx] ?? ' ';
        if (char === ' ') continue;
        ctx.globalAlpha = val * 0.8 + 0.2;
        ctx.fillText(char, cx, cy);
      }
    }
    if (!reducedMotionRef.current) animRef.current = requestAnimationFrame(render);
  }, [
    characters,
    color,
    invert,
    noiseScale,
    elementSize,
    speed,
    intensity,
    waveTension,
    waveTwist,
  ]);

  useEffect(() => {
    // Honor prefers-reduced-motion: draw a single static frame instead of looping.
    reducedMotionRef.current = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    startTime.current = performance.now();
    animRef.current = requestAnimationFrame(render);
    return () => cancelAnimationFrame(animRef.current);
  }, [render]);

  return (
    <div data-ascii-container className={`relative h-full w-full overflow-hidden ${className}`}>
      <canvas ref={canvasRef} className="h-full w-full" style={{ display: 'block' }} />
    </div>
  );
}
