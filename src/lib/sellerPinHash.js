// Shared phone seller PIN (docs/handoff/contract/shared-phone.json, pinHashing): PBKDF2-HMAC-SHA256
// over the 4 PIN digits as UTF-8, 20 000 iterations, 16-byte random salt, 32-byte hash, salt and hash
// in standard base64 with padding. The phone checks the PIN itself, so it works offline. WebCrypto
// when the page has it; plain http on a local network (the real-phone test on http://192.168.x.x) is
// not a secure context and has no crypto.subtle, so a small pure JavaScript PBKDF2 does the same work
// there. A convenience lock so nobody sells under another name, never account security.
// The typed PIN is only an argument here: never stored, logged or returned.

export const SELLER_PIN_ITERATIONS = 20000;
export const SELLER_SALT_BYTES = 16;
export const SELLER_HASH_BYTES = 32;
const SELLER_PIN = /^\d{4}$/;

// --- base64 (standard, padded) ---

export function bytesToBase64(bytes) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function base64ToBytes(value) {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

// --- The seller PIN ---

function webCrypto() {
  const subtle = globalThis.crypto?.subtle;
  return subtle && typeof subtle.importKey === "function" && typeof subtle.deriveBits === "function" ? subtle : null;
}

// The base64 hash of `pin` with the base64 `salt`. `subtle: null` uses the plain JavaScript path.
export async function sellerPinHash(pin, salt, iterations = SELLER_PIN_ITERATIONS, { subtle = webCrypto() } = {}) {
  const password = new TextEncoder().encode(String(pin));
  const saltBytes = base64ToBytes(salt);
  if (subtle) {
    try {
      const key = await subtle.importKey("raw", password, "PBKDF2", false, ["deriveBits"]);
      const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: saltBytes, iterations }, key, SELLER_HASH_BYTES * 8);
      return bytesToBase64(new Uint8Array(bits));
    } catch {
      // A browser that has subtle but refuses PBKDF2: the plain path gives the same answer.
    }
  }
  const { pbkdf2Sha256Js } = await import("./pbkdf2Js.js");
  return bytesToBase64(pbkdf2Sha256Js(password, saltBytes, iterations));
}

// true when `pin` is the seller's PIN. A seller without a hash (no PIN set) never matches.
export async function verifySellerPin(pin, { salt, hash, iterations = SELLER_PIN_ITERATIONS } = {}, options = {}) {
  if (!SELLER_PIN.test(String(pin ?? "")) || typeof salt !== "string" || !salt || typeof hash !== "string" || !hash) return false;
  const rounds = Number.isSafeInteger(iterations) && iterations > 0 ? iterations : SELLER_PIN_ITERATIONS;
  return (await sellerPinHash(pin, salt, rounds, options)) === hash;
}

// A new salt and hash for a PIN the seller chose here: { salt, hash, iterations }.
export async function makeSellerHash(pin, { random = (bytes) => globalThis.crypto.getRandomValues(bytes), ...options } = {}) {
  if (!SELLER_PIN.test(String(pin ?? ""))) throw new TypeError("A seller PIN is 4 digits.");
  const salt = bytesToBase64(random(new Uint8Array(SELLER_SALT_BYTES)));
  return { salt, hash: await sellerPinHash(pin, salt, SELLER_PIN_ITERATIONS, options), iterations: SELLER_PIN_ITERATIONS };
}
