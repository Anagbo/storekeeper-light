// Undo straight after a save (a cash sale, a Stock arrived): for 10 seconds from the save, both ends
// included, and never when the clock went back.
export const UNDO_WINDOW_MS = 10_000;

export function isInUndoWindow(savedAt, now) {
  return now >= savedAt && now <= savedAt + UNDO_WINDOW_MS;
}
