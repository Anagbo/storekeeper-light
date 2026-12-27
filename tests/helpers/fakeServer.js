// Client sync 1, step 6: an in-memory stand-in for POST /v1/sync/push, with the server rules the client
// tests need (tests/fixtures/contract/README.md): idempotency by id, seq per shop, per-field merge with
// (at, deviceId) and a tie to the larger JSON text, cache fields stripped (counted), and rejections for
// a time more than a day ahead, before 2020 or not an integer, and money that is not an integer.
// It is checked against the same contract fixtures as the client (tests/syncFakeServer.test.js).

export const DAY_MS = 86_400_000;
export const YEAR_2020_MS = 1_577_836_800_000;

const EVENT_TYPES = new Set(["transaction", "payment", "reminder", "signature", "stockEvent", "attentionAck"]);
const THING_KINDS = new Set(["product", "customer", "supplier", "debt", "shop", "priceLevel", "itemPrice"]);
const CACHE_FIELDS = {
  customer: ["totalDebtPesewas"],
  debt: ["amountPesewas", "status", "installmentsRemaining", "totalInstallments", "installmentPaymentCarryPesewas", "nextDueDate", "isInstallmentPlan", "total_owed"],
  product: ["onHandMilli"]
};
const TIME_FIELDS = new Set(["createdAt", "updatedAt", "deletedAt"]);

export class FakeServerError extends Error {
  constructor(status, body) {
    super(`Sync server returned HTTP ${status}.`);
    this.status = status;
    this.body = body;
  }
}

function isMoneyField(name) {
  return name.endsWith("Pesewas") || name.endsWith("_pesewas") || name === "total_amount" || name === "installmentAmount";
}

// The first problem with the money in `value` (any depth), or "".
function moneyProblem(value) {
  if (Array.isArray(value)) return value.map(moneyProblem).find(Boolean) ?? "";
  if (!value || typeof value !== "object") return "";
  for (const [name, inner] of Object.entries(value)) {
    if (isMoneyField(name) && inner !== null && !Number.isSafeInteger(inner)) return "non_integer_money";
    const nested = moneyProblem(inner);
    if (nested) return nested;
  }
  return "";
}

// Device-only data (README "Device-only data is never expected"): a field named like the Ghana Card
// number or signature strokes, at any depth, is stripped and counted. Returns the cleaned value.
const DEVICE_ONLY = (name) => /ghana.?card|stroke/i.test(name.replace(/[^a-z]/gi, ""));
function withoutDeviceOnly(value, metrics) {
  if (Array.isArray(value)) return value.map((inner) => withoutDeviceOnly(inner, metrics));
  if (!value || typeof value !== "object") return value;
  const copy = {};
  for (const [name, inner] of Object.entries(value)) {
    if (DEVICE_ONLY(name)) metrics.strippedCacheFields += 1;
    else copy[name] = withoutDeviceOnly(inner, metrics);
  }
  return copy;
}

// A signature payload never holds strokes or an image (README, signature).
function signatureProblem(value) {
  if (Array.isArray(value)) return value.map(signatureProblem).find(Boolean) ?? "";
  if (typeof value === "string") return /^data:/i.test(value) ? "invalid" : "";
  if (!value || typeof value !== "object") return "";
  for (const [name, inner] of Object.entries(value)) {
    if (/stroke|^image|png$|svg$|dataurl/i.test(name)) return "invalid";
    const nested = signatureProblem(inner);
    if (nested) return nested;
  }
  return "";
}

function timeProblem(value, now, { nullable = false } = {}) {
  if (value === null && nullable) return "";
  if (!Number.isSafeInteger(value) || value < YEAR_2020_MS) return "invalid";
  if (value > now + DAY_MS) return "future_time";
  return "";
}

function itemsProblem(payload) {
  if (!("items_json" in payload)) return "";
  if (typeof payload.items_json !== "string") return "invalid";
  let lines;
  try {
    lines = JSON.parse(payload.items_json);
  } catch {
    return "invalid";
  }
  if (!Array.isArray(lines) || lines.some((line) => !line || typeof line !== "object" || Array.isArray(line))) return "invalid";
  return moneyProblem(lines);
}

// A stable text of a JSON value (keys sorted), for "identical content" and the tie-break.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

// true when (at, deviceId, value) beats the clock entry held now.
function wins(incoming, held) {
  if (!held) return true;
  if (incoming.t !== held.t) return incoming.t > held.t;
  if (incoming.d !== held.d) return incoming.d > held.d;
  return canonical(incoming.value) > canonical(held.value);
}

export function createFakeServer({ now = () => Date.now(), shops = [] } = {}) {
  const serverEpoch = crypto.randomUUID();
  const registered = new Set(shops);
  const seqs = new Map();
  const events = new Map();
  const things = new Map();
  const metrics = { strippedCacheFields: 0, pushes: 0, restorePushes: 0 };

  const nextSeq = (shopId) => {
    const seq = (seqs.get(shopId) ?? 0) + 1;
    seqs.set(shopId, seq);
    return seq;
  };

  function applyEvent(event, at) {
    if (!EVENT_TYPES.has(event.type)) return "unknown_type";
    if (event.type === "signature" && signatureProblem(event.payload)) return "invalid";
    event = { ...event, payload: withoutDeviceOnly(event.payload, metrics) };
    const problem = timeProblem(event.createdAt, at) || moneyProblem(event.payload) ||
      (event.payload && typeof event.payload === "object" ? itemsProblem(event.payload) : "invalid");
    if (problem) return problem;
    const held = events.get(event.id);
    if (held) return canonical(held.event) === canonical(event) ? "" : "conflict";
    events.set(event.id, { event, seq: nextSeq(event.shopId), receivedAt: at });
    return "";
  }

  function applyThing(change, at) {
    if (!THING_KINDS.has(change.kind)) return "unknown_kind";
    const changes = withoutDeviceOnly({ ...(change.changes ?? {}) }, metrics);
    for (const field of CACHE_FIELDS[change.kind] ?? []) {
      if (field in changes) {
        delete changes[field];
        metrics.strippedCacheFields += 1;
      }
    }
    const problem = timeProblem(change.at, at) ||
      Object.entries(changes).filter(([field]) => TIME_FIELDS.has(field))
        .map(([field, value]) => timeProblem(value, at, { nullable: field === "deletedAt" })).find(Boolean) ||
      moneyProblem(changes);
    if (problem) return problem;
    const held = things.get(change.id) ?? { id: change.id, shopId: change.shopId, kind: change.kind, values: {}, clock: {}, seq: 0 };
    if (held.kind !== change.kind) return "conflict";
    let moved = false;
    for (const [field, value] of Object.entries(changes)) {
      const incoming = { t: change.at, d: change.deviceId, value };
      const current = held.clock[field] ? { ...held.clock[field], value: held.values[field] } : null;
      if (wins(incoming, current)) {
        held.values[field] = value;
        held.clock[field] = { t: change.at, d: change.deviceId };
        moved = true;
      }
    }
    if (moved || !things.has(change.id)) held.seq = nextSeq(change.shopId);
    things.set(change.id, held);
    return "";
  }

  // POST /v1/sync/push. Throws FakeServerError for a whole-batch refusal (403, 404, 413).
  // `caller` is who sends it: role (owner by default) and, when given, userId. With a userId a record
  // under another actorId is refused with invalid_actor, as on the server. A restore push (restore:
  // true, contract "Restore push") is owner only (403 owner_only) and keeps every actorId as sent: the
  // actor check is skipped (this fake has no soldBy or plan checks). Identical repeats are accepted
  // and the same id with other content is a conflict, as in any push.
  function push(batch, { role = "owner", userId = null } = {}) {
    metrics.pushes += 1;
    const records = [...(batch.events ?? []), ...(batch.things ?? [])];
    if (records.length > 200) throw new FakeServerError(413, { error: "too_many_records" });
    if (!registered.has(batch.shopId)) throw new FakeServerError(404, { error: "shop_not_registered" });
    const restore = batch.restore === true;
    if (restore) metrics.restorePushes += 1;
    if (restore && role !== "owner") throw new FakeServerError(403, { error: "owner_only" });
    const at = now();
    const acceptedIds = [];
    const rejected = [];
    const answer = (record, reason) => {
      if (reason) rejected.push({ id: record.id, reason });
      else if (!acceptedIds.includes(record.id)) acceptedIds.push(record.id);
    };
    const checkFirst = (record) => {
      if (record.shopId !== batch.shopId) return "shop_mismatch";
      if (!restore && userId && record.actorId && record.actorId !== userId) return "invalid_actor";
      return "";
    };
    for (const event of batch.events ?? []) answer(event, checkFirst(event) || applyEvent(event, at));
    for (const change of batch.things ?? []) answer(change, checkFirst(change) || applyThing(change, at));
    return { acceptedIds, rejected, cursor: seqs.get(batch.shopId) ?? 0 };
  }

  // A thing as a pull would return it: data (without deletedAt), fieldClock, updatedAt (the latest
  // at over all fields), deletedAt.
  function thing(id) {
    const held = things.get(id);
    if (!held) return null;
    const { deletedAt = null, ...data } = held.values;
    const updatedAt = Math.max(...Object.values(held.clock).map((entry) => entry.t));
    return { id, shopId: held.shopId, kind: held.kind, data, fieldClock: structuredClone(held.clock), updatedAt, deletedAt, seq: held.seq };
  }

  // What a salesperson's pull leaves out (README, Pull; OwnerOnly.java on the server).
  function hideOwnerOnly(kindOrType, record, isThing) {
    const copy = structuredClone(record);
    const strip = (target, fields) => fields.forEach((field) => {
      delete target[field];
      if (isThing) delete copy.fieldClock[field];
    });
    if (isThing && kindOrType === "product") strip(copy.data, ["cost_price_pesewas", "costPricePesewas"]);
    if (isThing && kindOrType === "shop") strip(copy.data, ["paystackPayoutNumber", "paystackPayoutNetwork"]);
    if (!isThing && kindOrType === "stockEvent") strip(copy.payload, ["unitCostPesewas"]);
    if (!isThing && kindOrType === "transaction" && typeof copy.payload.items_json === "string") {
      const lines = JSON.parse(copy.payload.items_json);
      if (lines.some((line) => "cost_at_sale_pesewas" in line)) {
        copy.payload.items_json = JSON.stringify(lines.map(({ cost_at_sale_pesewas: _cost, ...line }) => line));
      }
    }
    return copy;
  }

  // GET /v1/sync/pull?shopId=&since=&limit=: events and things with a seq after `since`, in seq
  // order (a thing once, at its latest seq), tombstones included. A salesperson gets no owner-only
  // data and no attentionAck (the cursor still moves past it).
  function pull({ shopId, since = 0, limit = 500, role = "owner" }) {
    if (!registered.has(shopId)) throw new FakeServerError(404, { error: "shop_not_registered" });
    const rows = [
      ...[...events.values()].filter((held) => held.event.shopId === shopId && held.seq > since)
        .map((held) => ({ seq: held.seq, event: held })),
      ...[...things.values()].filter((held) => held.shopId === shopId && held.seq > since)
        .map((held) => ({ seq: held.seq, thing: held }))
    ].sort((left, right) => left.seq - right.seq);
    const page = rows.slice(0, limit);
    const reply = { events: [], things: [], cursor: page.at(-1)?.seq ?? since, hasMore: rows.length > page.length, latestSeq: seqs.get(shopId) ?? 0, serverEpoch };
    for (const row of page) {
      if (row.event) {
        const { event, seq, receivedAt } = row.event;
        if (role !== "owner" && event.type === "attentionAck") continue;
        const wire = { ...structuredClone(event), receivedAt, seq };
        reply.events.push(role === "owner" ? wire : hideOwnerOnly(event.type, wire, false));
      } else {
        const wire = thing(row.thing.id);
        reply.things.push(role === "owner" ? wire : hideOwnerOnly(wire.kind, wire, true));
      }
    }
    return reply;
  }

  return {
    push,
    pull,
    thing,
    event: (id) => events.get(id)?.event ?? null,
    eventCount: () => events.size,
    thingCount: () => things.size,
    cursor: (shopId) => seqs.get(shopId) ?? 0,
    registerShop: (shopId) => registered.add(shopId),
    metrics,
    // The `send` pushOnce takes: the same answer a real server gives, as a promise.
    send: async (body) => push(structuredClone(body)),
    // The same for a given caller: sendAs({ role, userId }).
    sendAs: (caller) => async (body) => push(structuredClone(body), caller),
    // The `fetchPage` pullOnce takes, for an owner or (fetchPageAs("salesperson")) a salesperson.
    fetchPage: async (query) => structuredClone(pull(query)),
    fetchPageAs: (role) => async (query) => structuredClone(pull({ ...query, role }))
  };
}
