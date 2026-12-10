// Client sync 2, step 3: "something was saved here". The central writer (src/db/envelope.js) calls
// signalLocalSave after it queues an outbox row. The chip counts it immediately and the
// engine uses the row's creation time to schedule the batch.
const listeners = new Set();

export function onLocalSave(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function signalLocalSave(change) {
  for (const listener of listeners) {
    try {
      listener(change);
    } catch (error) {
      console.warn("A save listener failed.", error);
    }
  }
}
