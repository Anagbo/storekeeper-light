// UUID v7 (RFC 9562): 48 bits of Unix time in milliseconds, then a 12-bit counter, then random bits.
// Ids made on this device sort by the order they were made, also within one millisecond: the
// counter goes up by one for each id in the same millisecond (it starts at a random value with room
// left), and when it runs out the time part moves on by one millisecond. If the clock goes back,
// the last time is kept, so ids never go down.
let lastMs = -1;
let counter = 0;

function randomBytes(length) {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj?.getRandomValues) {
    throw new Error("Cryptographically secure random values are not supported in this environment.");
  }
  return cryptoObj.getRandomValues(new Uint8Array(length));
}

// A record id as createId makes it, or any other non-empty text (ids are never numbers since v15).
export function isRecordId(value) {
  return typeof value === "string" && value.trim() !== "";
}

export function createId() {
  const bytes = randomBytes(16);
  let ms = Date.now();
  if (ms <= lastMs) {
    ms = lastMs;
    counter += 1;
    if (counter > 0xfff) {
      ms += 1;
      counter = bytes[6] & 0x07;
    }
  } else {
    // A random start below 0x800 leaves at least 2048 ids for the same millisecond.
    counter = ((bytes[6] & 0x07) << 8) | bytes[7];
  }
  lastMs = ms;

  bytes[0] = Math.floor(ms / 2 ** 40) & 0xff;
  bytes[1] = Math.floor(ms / 2 ** 32) & 0xff;
  bytes[2] = Math.floor(ms / 2 ** 24) & 0xff;
  bytes[3] = Math.floor(ms / 2 ** 16) & 0xff;
  bytes[4] = Math.floor(ms / 2 ** 8) & 0xff;
  bytes[5] = ms & 0xff;
  bytes[6] = 0x70 | (counter >> 8);
  bytes[7] = counter & 0xff;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
