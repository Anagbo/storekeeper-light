import { effectiveLevelId } from "./itemPrice.js";

// The price levels of a customer (price levels design, section 13). Pure; `levels`: every level record held.
// A customer keeps priceLevelId (where a sale to them starts) and the optional allowedPriceLevelIds (what they
// may buy at besides the base level). Neither is rewritten when read: an archived, removed or unknown id is
// only ignored.

const inUse = (level) => (level.archivedAt === undefined || level.archivedAt === null) &&
  (level.deletedAt === undefined || level.deletedAt === null);
const inOrder = (left, right) => (left.sort ?? 0) - (right.sort ?? 0) || String(left.id).localeCompare(String(right.id));

// The levels that can be ticked for a customer: every level in use besides the base, in order.
const tickable = (levels) => levels.filter((level) => level.isBase !== true && inUse(level)).sort(inOrder).map((level) => level.id);

const listOf = (customer) => (Array.isArray(customer?.allowedPriceLevelIds) ? customer.allowedPriceLevelIds : []);

// { allowed, start }: allowed is the base level (null while this phone holds no record of it) first, then every
// level in use that the list or priceLevelId names; start is priceLevelId when in use, else the base level.
export function customerLevels(customer, levels) {
  const base = effectiveLevelId(null, levels);
  const start = effectiveLevelId(customer?.priceLevelId, levels);
  const named = new Set([...listOf(customer), start]);
  return { allowed: [base, ...tickable(levels).filter((id) => named.has(id))], start };
}

// Whether this customer may buy at a level (levelId null: the base, which everyone may). THE one answer to it: a customer
// chosen after the level and a level tapped after the customer both ask here, so the two orders cannot differ.
export const mayBuyAt = (customer, levelId, levels) => customerLevels(customer, levels).allowed.includes(effectiveLevelId(levelId, levels));

// The lines at a level of their own (own: productId -> level id, null the base) that may not stay with this person.
// A level no longer in use is none of them: that line follows the sale already (and counts as the base).
export function ownLinesOutside(own, customer, levels) {
  return Object.keys(own).filter((productId) => !mayBuyAt(customer, own[productId], levels));
}

// Where sales start once `ticked` levels (in order) are ticked: none, the base; one, that one; two or more,
// the chosen start when it is among them, else the first.
export function startAmong(ticked, start, base) {
  if (!ticked.length) return base;
  return ticked.includes(start) ? start : ticked[0];
}

// What a save of the customer form writes: both fields together, or null when the form says what is saved
// already, so a customer without the list stays without it. customer: the saved record (nothing for a new
// person, who gets both). chosen: { ticked, start }. A stored id the form does not show (archived, or a level
// this phone has not pulled) stays in the list.
export function customerLevelChanges(customer, levels, chosen) {
  const base = effectiveLevelId(null, levels);
  const shown = tickable(levels);
  const ticked = shown.filter((id) => chosen.ticked.includes(id));
  const start = startAmong(ticked, chosen.start, base);
  if (customer) {
    const held = customerLevels(customer, levels);
    const same = held.allowed.length - 1 === ticked.length && ticked.every((id) => held.allowed.includes(id));
    if (same && held.start === start) return null;
  }
  const kept = listOf(customer).filter((id) => id !== base && !shown.includes(id));
  return { priceLevelId: start, allowedPriceLevelIds: [...ticked, ...kept] };
}
