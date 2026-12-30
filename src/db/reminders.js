import { db } from "./db.js";
import { addEvent } from "./envelope.js";
import { assertCan } from "./ownerOnly.js";
import { createId } from "../lib/ids.js";

// rules_global.reminders: a local "reminder sent" event (person, time, channel). Appended only:
// nothing here edits or deletes an event. It records that the app handed the reminder over to
// WhatsApp, never that the message was delivered.
export const REMINDER_CHANNELS = new Set(["whatsapp"]);

function nameKey(name) {
  return typeof name === "string" ? name.trim().toLowerCase() : "";
}

// The person is the customerId (data model 1C); customerName and nameLower are display copies.
export function makeReminderEvent({ customerId = "", customerName = "", channel = "whatsapp", now = Date.now() }) {
  const nameLower = nameKey(customerName);
  if (typeof customerId !== "string" || !customerId) throw new TypeError("A reminder needs a person.");
  if (!REMINDER_CHANNELS.has(channel)) throw new TypeError("Unknown reminder channel.");
  if (!Number.isSafeInteger(now) || now <= 0) throw new TypeError("A reminder needs a time.");
  return {
    id: createId(),
    customerId,
    customerName: typeof customerName === "string" ? customerName.trim() : "",
    nameLower,
    channel,
    createdAt: now
  };
}

// Its own transaction opens at once; the envelope stamp (addEvent) runs inside it, so a save
// started after this one never goes first.
export async function recordReminderSent(person, database = db) {
  assertCan("take_debt_payment");
  const event = makeReminderEvent(person);
  await database.transaction("rw", database.reminders, database.outbox, async () => {
    await addEvent(database.reminders, event);
  });
  return event;
}

export async function loadReminderEvents(database = db) {
  return database.reminders.toArray();
}

// The same person: the same customerId (never the same name: two people may share one).
export function isReminderFor(event, { customerId = "" } = {}) {
  if (!event || !customerId) return false;
  return event.customerId === customerId;
}

// The latest reminder time for a person, or 0 when none was recorded.
export function latestReminderAt(events = [], person = {}) {
  let latest = 0;
  for (const event of events) {
    if (isReminderFor(event, person) && Number.isSafeInteger(event.createdAt) && event.createdAt > latest) latest = event.createdAt;
  }
  return latest;
}

export async function getLatestReminderAt(person, database = db) {
  return latestReminderAt(await loadReminderEvents(database), person);
}