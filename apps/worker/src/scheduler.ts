export interface WorkerLoopErrorContext {
  name: string;
  tick: number;
}

export interface WorkerLoopOptions {
  name: string;
  intervalMs: number;
  maxTicks?: number;
  runTick: (tick: number) => Promise<void> | void;
  onError?: (error: unknown, context: WorkerLoopErrorContext) => void;
}

export interface WorkerLoopStats {
  name: string;
  running: boolean;
  inFlight: boolean;
  ticksStarted: number;
  ticksCompleted: number;
  ticksFailed: number;
  lastTickAt: string | null;
  lastErrorAt: string | null;
}

export interface WorkerLoop {
  start: () => void;
  stop: () => Promise<void>;
  isRunning: () => boolean;
  stats: () => WorkerLoopStats;
}

/**
 * Create an explicit, opt-in bounded polling loop for worker tasks.
 * Importing this module never starts timers, listeners, or network/DB work;
 * callers must explicitly invoke `start()`.
 */
export function createWorkerLoop(options: WorkerLoopOptions): WorkerLoop {
  const { name, intervalMs, maxTicks, runTick, onError } = options;

  if (!name || typeof name !== 'string') {
    throw new TypeError('worker loop name must be a non-empty string');
  }
  if (typeof intervalMs !== 'number' || !Number.isFinite(intervalMs) || intervalMs < 0) {
    throw new TypeError('worker loop intervalMs must be a non-negative finite number');
  }
  if (
    maxTicks !== undefined &&
    (typeof maxTicks !== 'number' || !Number.isInteger(maxTicks) || maxTicks < 1)
  ) {
    throw new TypeError('worker loop maxTicks must be a positive integer');
  }
  if (typeof runTick !== 'function') {
    throw new TypeError('worker loop runTick must be a function');
  }

  let running = false;
  let stopRequested = false;
  let inFlight = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let activeTick: Promise<void> | null = null;

  let ticksStarted = 0;
  let ticksCompleted = 0;
  let ticksFailed = 0;
  let runTicksStarted = 0;
  let lastTickAt: string | null = null;
  let lastErrorAt: string | null = null;

  function clearPendingTimer(): void {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function scheduleNext(delayMs: number): void {
    if (!running || stopRequested) return;
    if (maxTicks !== undefined && runTicksStarted >= maxTicks) {
      running = false;
      return;
    }
    clearPendingTimer();
    timer = setTimeout(() => {
      timer = null;
      void executeTick();
    }, delayMs);
  }

  async function executeTick(): Promise<void> {
    if (!running || stopRequested || inFlight) return;
    if (maxTicks !== undefined && runTicksStarted >= maxTicks) {
      running = false;
      return;
    }

    inFlight = true;
    runTicksStarted += 1;
    const tickNumber = (ticksStarted += 1);
    lastTickAt = new Date().toISOString();

    const tickPromise = (async () => {
      try {
        await runTick(tickNumber);
        ticksCompleted += 1;
      } catch (error) {
        ticksFailed += 1;
        lastErrorAt = new Date().toISOString();
        if (onError) {
          try {
            onError(error, { name, tick: tickNumber });
          } catch {
            // Never allow an error handler failure to crash the polling loop.
          }
        }
      } finally {
        inFlight = false;
        activeTick = null;
      }
    })();

    activeTick = tickPromise;
    await tickPromise;

    if (!stopRequested) {
      if (maxTicks !== undefined && runTicksStarted >= maxTicks) {
        running = false;
      } else {
        scheduleNext(intervalMs);
      }
    }
  }

  function start(): void {
    if (running) return;
    stopRequested = false;
    running = true;
    runTicksStarted = 0;
    scheduleNext(0);
  }

  async function stop(): Promise<void> {
    stopRequested = true;
    running = false;
    clearPendingTimer();
    if (activeTick !== null) {
      await activeTick;
    }
  }

  function isRunning(): boolean {
    return running;
  }

  function stats(): WorkerLoopStats {
    return {
      name,
      running,
      inFlight,
      ticksStarted,
      ticksCompleted,
      ticksFailed,
      lastTickAt,
      lastErrorAt,
    };
  }

  return { start, stop, isRunning, stats };
}
