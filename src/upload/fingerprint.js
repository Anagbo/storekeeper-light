// A short name for what a file says: the same rows give the same 16 letters and digits, in any order,
// with any separator, and before or after they were saved (the shop's items are not looked at).
// FNV-1a, 64 bits: crypto.subtle is missing on plain http. It recognises a file; it protects nothing.
const OFFSET = 0xcbf29ce484222325n;
const PRIME = 0x100000001b3n;

export function fingerprintRows(kind, plainRows) {
  const lines = plainRows.map((row) => JSON.stringify(row)).sort();
  let hash = OFFSET;
  for (const byte of new TextEncoder().encode(JSON.stringify([kind, ...lines]))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * PRIME);
  }
  return hash.toString(16).padStart(16, "0");
}
