// Wrong 4-digit PINs (wiring 88; rules_global.owner_lock point 3): 5 wrong tries start a 1-minute wait, kept
// on the phone, so it survives a reload. The same rule for a seller's PIN (src/sync/sellerList.js, one entry
// per person in the shop's syncState) and the owner's lock PIN (src/sync/ownerLock.js, in the lock record).
// A store says where the entry { count, lockedUntil } is kept:
//   read()       -> the entry, or nothing when there is none;
//   update(next) -> writes next(entry) (null removes it) and returns it; the entry is read in the same
//                   transaction as the write, so two wrong PINs at once both count.
export const MAX_WRONG_TRIES = 5;
export const WRONG_TRIES_WAIT_MS = 60_000;

const entryOf = (stored) => ({ count: stored?.count ?? 0, lockedUntil: stored?.lockedUntil ?? 0 });

export async function readTriesIn(store) {
  return entryOf(await store.read());
}

// One wrong PIN. The fifth starts the 1-minute wait (and the count starts again after it).
export function noteWrongTryIn(store, now = Date.now()) {
  return store.update((stored) => {
    const current = entryOf(stored);
    const count = current.count + 1;
    return count >= MAX_WRONG_TRIES ? { count: 0, lockedUntil: now + WRONG_TRIES_WAIT_MS } : { count, lockedUntil: current.lockedUntil };
  });
}

export async function clearTriesIn(store) {
  await store.update(() => null);
}

// The whole seconds still to wait (0: a PIN may be typed).
export function waitSeconds(entry, now = Date.now()) {
  return Math.max(0, Math.ceil((entryOf(entry).lockedUntil - now) / 1000));
}
