import assert from "node:assert/strict";

// Envelope fields every synced record carries (target-data-model.md section 2).
export const ENVELOPE_FIELDS = Object.freeze(["shopId", "deviceId", "actorId", "v", "deletedAt"]);
export const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// A stored record without the stamped envelope fields, for whole-record comparisons. id, createdAt
// and updatedAt are kept: they were on the records before the envelope.
export function withoutEnvelope(record) {
  if (!record || typeof record !== "object") return record;
  const copy = { ...record };
  for (const field of ENVELOPE_FIELDS) delete copy[field];
  return copy;
}

// Checks the envelope on a stored record: kind "event" or "thing".
export function expectEnvelope(record, meta, kind, label = "record") {
  assert.ok(record, `${label} is stored`);
  assert.match(record.id, UUID_V7, `${label} id`);
  assert.equal(record.shopId, meta.shopId, `${label} shopId`);
  assert.equal(record.deviceId, meta.deviceId, `${label} deviceId`);
  assert.equal(typeof record.createdAt, "number", `${label} createdAt`);
  assert.equal(record.v, 1, `${label} v`);
  if (kind === "event") {
    assert.equal(record.actorId, meta.localOwnerActorId, `${label} actorId`);
  } else {
    assert.equal(typeof record.updatedAt, "number", `${label} updatedAt`);
    assert.equal(record.deletedAt, null, `${label} deletedAt`);
    assert.equal("actorId" in record, false, `${label} has no actorId`);
  }
}
