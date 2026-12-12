import { authErrorKind, PHONE_USED_BY_OTHER } from "../sync/auth.js";

// UI polish 3, item 7: why a sign-in request failed, from the contract's error codes (docs/handoff/auth.md,
// tests/fixtures/contract/auth/errors). Only codes that exist are mapped.
// - The request never got an answer (offline, refused, timeout, no server address) or the answer had no
//   error code (a gateway page): { kind: "offline" }, the amber notice.
// - The server answered with a code: a red line.
//   invalid_credentials (wrong PIN, unknown number, wrong recovery code, locked: one answer by design):
//   "wrong"; too_many_attempts: "tooManyAttempts"; registration_failed (register-shop: the phone is
//   already registered): "alreadyRegistered"; user_id_taken (this phone's owner id has an account):
//   "shopHasAccount", with Sign in; invalid_userId: "phoneNotReady", with support; invalid_name, invalid_phone, invalid_pin, invalid_newPin:
//   "field" with the field; any other code: "refused" (the screen's generic sentence and support).
// The server's own text is never shown.
const FIELD_CODES = Object.freeze({ invalid_name: "name", invalid_phone: "phone", invalid_pin: "pin", invalid_newPin: "newPin" });

export function authFailure(error) {
  const kind = authErrorKind(error);
  if (kind === "offline" || kind === "noServer" || !error?.code) return { kind: "offline" };
  if (kind === "wrongPhoneOrPin") return { kind: "wrong" };
  if (kind === "tooManyAttempts") return { kind: "tooManyAttempts" };
  // rules_global.server_busy (12 Dec 2026): 503 busy is the amber notice, not a refusal and not a wrong try.
  if (kind === "busy") return { kind: "busy" };
  if (error.code === "registration_failed") return { kind: "alreadyRegistered" };
  if (error.code === "user_id_taken") return { kind: "shopHasAccount" };
  // Not from the server: this phone belongs to someone else in this shop (src/sync/auth.js).
  if (error.code === PHONE_USED_BY_OTHER) return { kind: "phoneUsedByOther" };
  if (error.code === "invalid_userId") return { kind: "phoneNotReady" };
  // rules_global.weak_pin (12 Dec 2026): a chosen PIN the server finds too easy to guess.
  if (error.code === "pin_too_weak") return { kind: "weakPin" };
  if (Object.hasOwn(FIELD_CODES, error.code)) return { kind: "field", field: FIELD_CODES[error.code] };
  return { kind: "refused" };
}
