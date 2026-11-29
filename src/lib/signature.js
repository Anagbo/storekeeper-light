// rules_global.customer_proof (decided 16 Nov 2026): the customer's finger signature on ONE credit
// event. Points are whole numbers 0..1000 (the box is scaled to 1000 x 1000), at most 1,500 points,
// under 20 KB as JSON. Written once, never replaced.
// Data model 1D (target-data-model.md section 6): a signature is its own record in the signatures
// table (src/db/signatures.js), never fields on the transaction. Local only: not in the sync payload.
export const SIGNATURE_TARGET_TYPES = new Set(["debt", "transaction"]);
// "drawn" now; "qr" and "whatsapp" come later. "device" now; "server" later.
export const SIGNATURE_METHODS = new Set(["drawn"]);
export const SIGNATURE_SOURCES = new Set(["device"]);
export const SIGNATURE_SCALE = 1000;
export const SIGNATURE_MAX_POINTS = 1500;
export const SIGNATURE_MAX_BYTES = 20_000;
const SIGNED_REASON_MAX_LENGTH = 5000;

const isCoordinate = (value) => Number.isSafeInteger(value) && value >= 0 && value <= SIGNATURE_SCALE;
const isPoint = (point) => Array.isArray(point) && point.length === 2 && isCoordinate(point[0]) && isCoordinate(point[1]);

export function countSignaturePoints(strokes) {
  return Array.isArray(strokes) ? strokes.reduce((sum, stroke) => sum + (Array.isArray(stroke) ? stroke.length : 0), 0) : 0;
}

// The stored shape: a non-empty list of strokes, each a non-empty list of [x, y] points.
export function isValidSignature(strokes) {
  if (!Array.isArray(strokes) || strokes.length === 0) return false;
  let points = 0;
  for (const stroke of strokes) {
    if (!Array.isArray(stroke) || stroke.length === 0 || !stroke.every(isPoint)) return false;
    points += stroke.length;
    if (points > SIGNATURE_MAX_POINTS) return false;
  }
  return JSON.stringify(strokes).length <= SIGNATURE_MAX_BYTES;
}

const clampCoordinate = (value) => Math.min(SIGNATURE_SCALE, Math.max(0, Math.round(value)));

// What Done saves: coordinates rounded into 0..1000, empty strokes dropped, and the strokes thinned
// (every n-th point, always the last point of a stroke) until they fit the point and size limits.
export function thinSignature(strokes) {
  const clean = (Array.isArray(strokes) ? strokes : [])
    .map((stroke) => (Array.isArray(stroke) ? stroke : [])
      .filter((point) => Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1]))
      .map(([x, y]) => [clampCoordinate(x), clampCoordinate(y)]))
    .filter((stroke) => stroke.length > 0)
    .slice(0, SIGNATURE_MAX_POINTS);
  if (!clean.length) return [];
  for (let step = 1; ; step += 1) {
    const thinned = step === 1 ? clean : clean.map((stroke) => stroke.filter((_, index) => index % step === 0 || index === stroke.length - 1));
    if (isValidSignature(thinned)) return thinned;
    // Every stroke is down to its first and last point: keep the longest strokes that fit.
    if (thinned.every((stroke) => stroke.length <= 2)) {
      const kept = [...thinned];
      while (kept.length && !isValidSignature(kept)) kept.pop();
      return kept;
    }
  }
}

// A signatures record, whole and well formed: the strokes, what it signs, how it was made, and a
// snapshot of the amount and the reason as they were when the customer signed.
export function isValidSignatureRecord(record) {
  return Boolean(record) && typeof record === "object" &&
    typeof record.id === "string" && record.id !== "" &&
    SIGNATURE_TARGET_TYPES.has(record.targetType) &&
    typeof record.targetId === "string" && record.targetId !== "" &&
    SIGNATURE_METHODS.has(record.method) &&
    SIGNATURE_SOURCES.has(record.source) &&
    isValidSignature(record.strokes) &&
    Number.isSafeInteger(record.createdAt) && record.createdAt > 0 &&
    Number.isSafeInteger(record.amountPesewas) && record.amountPesewas >= 0 &&
    typeof record.reason === "string" && record.reason.length <= SIGNED_REASON_MAX_LENGTH;
}

export function signatureKey(targetType, targetId) {
  return `${targetType}:${targetId}`;
}

// The one way screens read a signature: from the signatures records, the one for this target
// (or null). `signatures` is a list or a Map from signaturesByTarget.
export function signaturesByTarget(signatures = []) {
  if (signatures instanceof Map) return signatures;
  const byTarget = new Map();
  for (const record of signatures) {
    if (isValidSignatureRecord(record)) byTarget.set(signatureKey(record.targetType, record.targetId), record);
  }
  return byTarget;
}

export function findSignature(signatures, targetType, targetId) {
  if (!targetId) return null;
  return signaturesByTarget(signatures).get(signatureKey(targetType, targetId)) ?? null;
}
