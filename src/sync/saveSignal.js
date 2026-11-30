// Client sync 2, step 3: "something was saved here". The central writer (src/db/envelope.js) calls
// signalLocalSave after it queues an outbox row; the sync engine listens and syncs a few seconds
// later (debounced). No imports, so the database layer does not depend on the sync engine.
const listeners = new Set();

export function onLocalSave(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function signalLocalSave() {
  for (const listener of listeners) {
    try {
      listener();
    } catch (error) {
      console.warn("A save listener failed.", error);
    }
  }
}
