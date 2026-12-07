// Wiring 22 "Signed-in confirmation": a sign-in has just happened (Sign in 74, or Choose your own PIN
// 78) and Home has not said so yet. In memory only, so a restart or a refresh forgets it; nothing is
// stored or logged, and it holds nothing about the person. A token renewal or a shop switch never sets it.
let pending = false;

export function noteJustSignedIn() {
  pending = true;
}

export function justSignedIn() {
  return pending;
}

// Shown on Home, or the sign-in ended somewhere else (or failed): never later.
export function dropJustSignedIn() {
  pending = false;
}
