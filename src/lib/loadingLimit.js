// The loading screen must never be endless (27 Dec 2026). A step with a screen waiting on it gets this long; then the
// screen says what happened, with a way to try again. The step itself is not stopped: one that comes late still counts.
export const LOADING_LIMIT_MS = 15_000;

export class LoadingLimitError extends Error {
  constructor(ms) {
    super(`A step did not finish within ${ms} ms.`);
    this.name = "LoadingLimitError";
  }
}

// A step made of several parts: it is given up on when `ms` passes with no part done. `work(step)` calls step.done()
// after each part; step.isOver() is true once it was given up on, and the work then keeps nothing.
export function withStallLimit(work, ms = LOADING_LIMIT_MS) {
  return new Promise((resolve, reject) => {
    let timer;
    let over = false;
    const step = {
      done() {
        if (over) return;
        clearTimeout(timer);
        timer = setTimeout(() => { over = true; reject(new LoadingLimitError(ms)); }, ms);
      },
      isOver: () => over
    };
    step.done();
    work(step).then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function withLimit(promise, ms = LOADING_LIMIT_MS) {
  return withStallLimit(() => promise, ms);
}

// A lazily loaded file is asked for once more when it does not arrive.
export const askTwice = (load) => load().catch(() => load());

// A file of the app, asked for twice; then the error says it did not arrive (screenNotLoaded).
export function loadAppFile(load) {
  return askTwice(load).catch((cause) => {
    throw Object.assign(new Error("A file of the app did not arrive.", { cause }), { screenNotLoaded: true });
  });
}
