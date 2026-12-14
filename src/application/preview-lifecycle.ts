/**
 * Pure monotonic render-generation and AbortController coordinator for
 * Print Preview concurrency (R14) and session invalidation (R09).
 */
export type RenderGenerationGuard = {
  next(): { id: number; signal: AbortSignal };
  isCurrent(id: number): boolean;
  invalidate(): void;
};

export function createRenderGenerationGuard(): RenderGenerationGuard {
  let currentId = 0;
  let controller: AbortController | null = null;

  return {
    next() {
      controller?.abort();
      currentId += 1;
      controller = new AbortController();
      return { id: currentId, signal: controller.signal };
    },
    isCurrent(id: number) {
      return (
        id === currentId && controller !== null && !controller.signal.aborted
      );
    },
    invalidate() {
      currentId += 1;
      controller?.abort();
      controller = null;
    },
  };
}

/**
 * Pure non-reentrant guard preventing duplicate concurrent print operations
 * while asynchronous session verification is in flight (R14).
 */
export type InFlightGuard = {
  tryEnter(): boolean;
  exit(): void;
  isActive(): boolean;
};

export function createInFlightGuard(): InFlightGuard {
  let active = false;
  return {
    tryEnter() {
      if (active) return false;
      active = true;
      return true;
    },
    exit() {
      active = false;
    },
    isActive() {
      return active;
    },
  };
}
