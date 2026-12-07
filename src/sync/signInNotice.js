// Wiring 22 "Signed-in confirmation": a sign-in has just happened (Sign in 74, or Choose your own PIN
// 78) and the app has not said so yet. In memory only, so a restart or a refresh forgets it; nothing is
// stored or logged, and it holds nothing about the person. A token renewal or a shop switch never sets it.
let pending = null;
const listeners = new Set();

function set(next) {
  if (pending === next) return;
  pending = next;
  for (const listener of listeners) listener();
}

export function subscribeNotice(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// What the app has still to say: "in", "out", or null.
export function pendingNotice() {
  return pending;
}

export function noteJustSignedIn() {
  set("in");
}

export function justSignedIn() {
  return pending === "in";
}

// The sign-in failed or was refused: never said.
export function dropJustSignedIn() {
  if (pending === "in") set(null);
}

// The person signed this phone out ("Signed out.").
export function noteJustSignedOut() {
  set("out");
}

// The line is on screen: never said again.
export function takeNotice() {
  set(null);
}
