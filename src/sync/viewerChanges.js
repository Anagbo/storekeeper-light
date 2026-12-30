// rules_global.view_only_owner point 7: what Undone and changed needs beside the shop's own records. Fetched only for the
// owner who may only look (viewerShops.js).
// - changes: GET /shops/{id}/changes, page by page from the last `next`, kept with the copy of the shop.
// - people: GET /shops/{id}/people, a name for every actorId of the shop's records (the staff list is the owner's).
// - viewer events: GET /viewer-events, his own: when his profit switch was moved, and by whom.
// changes and people are records of the copy's own syncState table, never synced and in no backup: they go with the copy,
// and emptyCopy (viewerCopies.js) takes the changes out, so a copy loaded anew starts them at 0 again.
import { appDb } from "../db/appDb.js";
import { CHANGES_CURSOR_KEY, CHANGES_PAGE_KEY, withCopy } from "../db/viewerCopies.js";
import { authorizedRequest, getAuthState } from "./auth.js";
import { callServer } from "./push.js";

const PEOPLE_KEY = "viewerPeople";
const EVENTS_KEY = "viewerEvents";
const PAGE_LIMIT = 500;

const shopPath = (shopId, what) => `/shops/${encodeURIComponent(shopId)}/${what}`;
const get = (path) => callServer((_body, { signal } = {}) => authorizedRequest(path, { method: "GET", signal }));

// The pages keep their order in the table: `next` with leading zeros.
const pageKey = (next) => `${CHANGES_PAGE_KEY}${String(next).padStart(16, "0")}`;

// true: something new is on the phone.
async function pullChanges(shopId) {
  let found = false;
  for (;;) {
    const after = await withCopy(shopId, async (database) => (await database.syncState.get(CHANGES_CURSOR_KEY))?.next ?? 0);
    const reply = await get(shopPath(shopId, `changes?after=${after}&limit=${PAGE_LIMIT}`));
    const rows = Array.isArray(reply?.changes) ? reply.changes : [];
    const next = Number.isSafeInteger(reply?.next) ? reply.next : after;
    if (next <= after) return found;
    // The page and its cursor in one step; a copy that was emptied meanwhile starts at 0 with the next run.
    const kept = await withCopy(shopId, (database) => database.transaction("rw", database.syncState, async () => {
      if (((await database.syncState.get(CHANGES_CURSOR_KEY))?.next ?? 0) !== after) return false;
      if (rows.length) await database.syncState.put({ key: pageKey(next), rows });
      await database.syncState.put({ key: CHANGES_CURSOR_KEY, next });
      return true;
    }));
    if (!kept) return found;
    found ||= rows.length > 0;
    if (reply.hasMore !== true) return found;
  }
}

async function pullPeople(shopId) {
  const reply = await get(shopPath(shopId, "people"));
  if (!Array.isArray(reply)) return false;
  const people = reply.filter((person) => typeof person?.id === "string" && typeof person.name === "string" && person.name.trim())
    .map(({ id, name }) => ({ id, name }));
  return withCopy(shopId, async (database) => {
    const old = (await database.syncState.get(PEOPLE_KEY))?.people;
    if (JSON.stringify(old) === JSON.stringify(people)) return false;
    await database.syncState.put({ key: PEOPLE_KEY, people });
    return true;
  });
}

// An older server, no network, a plan without it: what is on the phone stays, and nothing waits for it.
const quietly = (what, work) => work.catch((error) => {
  console.warn(`${what} could not be asked.`, error?.status ?? error?.message ?? error);
  return false;
});

// One shop; true when there is something new to show.
export async function bringChanges(shopId) {
  const people = await quietly("The names", pullPeople(shopId));
  const changes = await quietly("What was changed", pullChanges(shopId));
  return people || changes;
}

export function bringViewerEvents() {
  return quietly("What was changed for him", (async () => {
    const { userId } = getAuthState();
    const events = await get("/viewer-events");
    if (!Array.isArray(events) || !userId) return false;
    const old = (await appDb.settings.get(EVENTS_KEY))?.value;
    const value = { userId, events: events.filter((event) => event?.kind === "profit_on" || event?.kind === "profit_off") };
    if (JSON.stringify(old) === JSON.stringify(value)) return false;
    await appDb.settings.put({ key: EVENTS_KEY, value });
    return true;
  })());
}

export async function keptViewerEvents() {
  const kept = (await appDb.settings.get(EVENTS_KEY))?.value;
  const { userId } = getAuthState();
  return !userId || kept?.userId === userId ? kept?.events ?? [] : [];
}

export const forgetViewerEvents = () => appDb.settings.delete(EVENTS_KEY);

// Read inside a transaction that holds syncState.
export async function keptChanges(database) {
  const [pages, people] = await Promise.all([
    database.syncState.where("key").startsWith(CHANGES_PAGE_KEY).toArray(),
    database.syncState.get(PEOPLE_KEY)
  ]);
  return { changes: pages.flatMap(({ rows }) => rows), people: people?.people ?? [] };
}
