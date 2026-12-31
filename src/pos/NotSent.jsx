import { useLiveQuery } from "dexie-react-hooks";
import { Check } from "lucide-react";
import { useEffect, useReducer, useRef, useState } from "react";
import { currentShopDatabase, db } from "../db/db.js";
import { requeueRejected } from "../db/envelope.js";
import { currentShopName } from "../db/shops.js";
import { formatDate, formatTime } from "../lib/formatDate.js";
import { formatGhs } from "../lib/money.js";
import { debtPersonName } from "../lib/debtName.js";
import { openWhatsApp } from "../lib/openWhatsApp.js";
import { toInternationalPhone } from "../lib/phoneNumber.js";
import { supportWhatsAppNumber } from "../lib/supportContact.js";
import { getAuthState } from "../sync/auth.js";
import { activeSyncEngine } from "../sync/engine.js";
import { useIsViewer } from "../sync/role.js";
import { syncCountsChanged } from "../sync/status.js";
import { AuthPage, IntroTile } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import { useLayoutContext } from "./layout.js";
import { PosActionBar, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { gotNoAnswer, reachProblem } from "./serverReach.js";
import { useOnline } from "./useOnline.js";

// Wiring 79 Not sent (sign-in mock, 30 Nov 2026): the records the server refused (syncRejected), each
// in a card with its type, amount or name, date and time, and one reason in plain words. Nothing is
// hidden or deleted. Try again (every refusal) queues the same record again and runs a sync; Got it
// dismisses a signature conflict; Send this list to support opens WhatsApp to
// VITE_SUPPORT_WHATSAPP (hidden when that is empty).

const TYPE_KEYS = {
  payments: "notSent.type.payment",
  reminders: "notSent.type.reminder",
  signatures: "notSent.type.signature",
  stockEvents: "notSent.type.stock",
  products: "notSent.type.item",
  customers: "notSent.type.person",
  suppliers: "notSent.type.supplier",
  debts: "notSent.type.credit",
  shop: "notSent.type.shop"
};

// "actor" (another person's record), "ownerOnly", "notInPlan" and "limitReached" (the owner's plan),
// "soldBy", "quantity", "date" (a time in the future or before 2020), "money", "signature" (a signature conflict) or
// "other".
export function notSentReason(row) {
  const reason = String(row?.reason ?? "");
  if (reason === "invalid_actor") return "actor";
  if (reason === "owner_only") return "ownerOnly";
  if (reason === "not_in_plan") return "notInPlan";
  if (reason === "limit_reached") return "limitReached";
  // Shared phone: a seller the server never had on this phone's list.
  if (reason === "invalid_soldBy") return "soldBy";
  // A bad quantityMilli or unit on an item.
  if (reason === "invalid_quantity") return "quantity";
  if (/time|date|2020/.test(reason)) return "date";
  if (/money|amount|integer/.test(reason)) return "money";
  if (reason === "conflict" && row.table === "signatures") return "signature";
  return "other";
}

// A return and its undo (2.5.0) are Record until the owner confirms a word for each: never Sale.
const TRANSACTION_TYPE_KEYS = {
  sale: "notSent.type.sale",
  expense: "notSent.type.spent",
  return: "notSent.type.record",
  return_undo: "notSent.type.record"
};

export function notSentTypeKey(row, record) {
  const keys = row.table === "transactions" ? TRANSACTION_TYPE_KEYS : TYPE_KEYS;
  return keys[row.table === "transactions" ? record?.type : row.table] ?? "notSent.type.record";
}

const reasonText = (kind, now) => kind === "date" ? t("notSent.reasonDate", { date: formatDate(now) }) : t(`notSent.reason.${kind}`);

async function loadRejected() {
  const rows = await db.syncRejected.orderBy("at").toArray();
  return Promise.all(rows.map(async (row) => {
    let record = null;
    try {
      record = await db.table(row.table).get(row.recordId);
    } catch {
      record = null;
    }
    const amount = Number.isSafeInteger(record?.amountPesewas) ? record.amountPesewas : Number.isSafeInteger(record?.total_amount) ? record.total_amount : null;
    // A debt keeps no copy of the name: its person's current name (an older debt's copy when missing).
    const person = row.table === "debts" && record?.customerId ? await db.customers.get(record.customerId).catch(() => null) : null;
    const name = row.table === "debts" ? debtPersonName(record, person) : record?.customerName || record?.name || "";
    const time = record?.createdAt ?? record?.timestamp ?? row.at;
    return { row, typeKey: notSentTypeKey(row, record), amount, name, time, kind: notSentReason(row) };
  }));
}

// The WhatsApp text: the shop name and the owner's phone (international form), then one line per
// record with its type, date, amount and reason (the support person needs the amounts). Never a
// customer or supplier name or phone, never a PIN, recovery code or token.
export function supportText(cards, { shopName = "", ownerPhone = "", now = Date.now() } = {}) {
  const shop = String(shopName ?? "").trim() || t("app.defaultShopName");
  const phone = toInternationalPhone(String(ownerPhone ?? "")) ?? "";
  const intro = phone ? t("notSent.supportIntroPhone", { shop, phone }) : t("notSent.supportIntro", { shop });
  const lines = cards.map((card) => {
    const amount = card.amount !== null ? `, ${formatGhs(card.amount)}` : "";
    return `- ${t(card.typeKey)}, ${formatDate(card.time)}${amount}: ${reasonText(card.kind, now)}`;
  });
  return [intro, ...lines].join("\n");
}

// Every refusal can be tried again (the server may accept it now, and the same id is never kept twice);
// a signature conflict is not a refusal: Got it.
const canTryAgain = (card) => card.kind !== "signature";

function CardHead({ card }) {
  return (
    <>
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="text-[19px] font-name text-[#0F172A]">{t(card.typeKey)}</span>
        <span className="min-w-0 truncate text-[19px] font-name text-[#0F172A]">
          {card.amount !== null ? formatGhs(card.amount) : card.name}
        </span>
      </div>
      <span className="text-helper text-[#475569]">{formatDate(card.time)} {formatTime(card.time)}</span>
    </>
  );
}

// How long "Sending…" is shown at least, and how long an accepted card says "Sent" before it goes.
const MIN_SENDING_MS = 500;
const SENT_MS = 1500;
// pos-notice-fade runs 600ms: it starts so that it ends as the card goes.
const FADE_MS = 600;
// After the last record was sent from here, how long the confirmation is shown before Home opens.
const HOME_MS = 2000;
const TIMERS = { set: (run, ms) => setTimeout(run, ms), clear: (id) => clearTimeout(id) };

const recordKey = (card) => `${card.row.table}:${card.row.recordId}`;

function Card({ card, now, onTryAgain, onGotIt, sending, sent, fadeDelayMs, message }) {
  // Wide: a card's button is at the right end of its card (rules_global.wide_v2 C).
  const { wide } = useLayoutContext();
  // Owner (view only): his phone sends nothing, also not a record kept from an earlier role.
  const viewer = useIsViewer();
  const messageId = `not-sent-message-${card.row.id}`;
  if (sent) {
    return (
      <li data-not-sent-card="" data-not-sent-sent="" className="pos-notice-fade flex flex-col gap-2 rounded-[20px] border-2 border-edge-strong bg-white p-4" style={{ animationDelay: `${fadeDelayMs}ms` }}>
        <CardHead card={card} />
        <p role="status" className="flex items-center gap-2 text-[17px] font-button text-status-green-900">
          <Check size={22} aria-hidden="true" data-not-sent-tick="" className="shrink-0 text-status-green-700" />
          <span>{t("notSent.sent")}</span>
        </p>
      </li>
    );
  }
  return (
    <li data-not-sent-card="" data-reason={card.kind} className="flex flex-col gap-2 rounded-[20px] border-2 border-edge-strong bg-white p-4">
      <CardHead card={card} />
      <p className="text-[17px] text-[#0F172A]">{reasonText(card.kind, now)}</p>
      {message && <p id={messageId} role="status" data-not-sent-message="" className="text-[17px] text-[#0F172A]">{message}</p>}
      {canTryAgain(card) && !viewer && (
        // While it is sent, the button itself says why it waits ("Sending…").
        <PosActionBar pane={wide}>
          <PosSecondaryButton type="button" data-not-sent-try-again="" disabled={sending} aria-describedby={message ? messageId : undefined} onClick={() => onTryAgain(card)} className="w-full">
            {sending ? t("notSent.sending") : t("notSent.tryAgain")}
          </PosSecondaryButton>
        </PosActionBar>
      )}
      {card.kind === "signature" && (
        <PosActionBar pane={wide}><PosSecondaryButton type="button" onClick={() => onGotIt(card)} className="w-full">{t("notSent.gotIt")}</PosSecondaryButton></PosActionBar>
      )}
    </li>
  );
}

// Is the record still waiting in the outbox (a run that was already going did not take it)?
async function stillQueued(database, row) {
  return (await database.outbox.where("recordId").equals(row.recordId).filter((entry) => entry.table === row.table).count()) > 0;
}

// Was the record refused once more (the push replaces the old refusal with the new one)?
async function stillRefused(database, row) {
  return (await database.syncRejected.where("recordId").equals(row.recordId).filter((entry) => entry.table === row.table && entry.reason !== "conflict").count()) > 0;
}

// The listed records, with the cards being sent or just sent held in their places: the server's answer
// removes the record from syncRejected before the card has finished saying what happened.
function withHeld(cards, held) {
  const shown = cards.map((card) => held.get(recordKey(card)) ?? { card });
  const listed = new Set(cards.map(recordKey));
  const gone = [...held].filter(([key]) => !listed.has(key)).map(([, entry]) => entry).sort((a, b) => a.index - b.index);
  for (const entry of gone) shown.splice(entry.index, 0, entry);
  return shown;
}

// Nothing left to send. allSent: the last card left because the server accepted its record.
function EmptyList({ allSent, onHome }) {
  return (
    <>
      <div role="status" data-not-sent-empty="" className="flex flex-col items-center gap-3 py-4 text-center">
        {allSent && <Check size={48} aria-hidden="true" data-not-sent-tick="" className="shrink-0 text-status-green-700" />}
        <p className="text-[19px] font-name text-[#0F172A]">{t(allSent ? "notSent.allSent" : "notSent.nothingWaiting")}</p>
      </div>
      <PosActionBar><PosPrimaryButton type="button" onClick={onHome}>{t("notSent.goHome")}</PosPrimaryButton></PosActionBar>
    </>
  );
}

export default function NotSent({ onBack, onHome, supportNumber = supportWhatsAppNumber(), runSync = () => activeSyncEngine()?.run("retry"), share = openWhatsApp, shopName = currentShopName(), ownerPhone = getAuthState().phone, online: onlineProp, minSendingMs = MIN_SENDING_MS, sentMs = SENT_MS, homeMs = HOME_MS, timers = TIMERS }) {
  const { wide } = useLayoutContext();
  const browserOnline = useOnline();
  const online = onlineProp ?? browserOnline;
  // One message per card: { [recordId]: text }.
  const [messages, setMessages] = useState({});
  // The cards held on screen, by record: { card, index, phase: "sending" | "sent" }.
  const held = useRef(new Map()).current;
  const [, redraw] = useReducer((count) => count + 1, 0);
  // The waits still running (timer id → its resolve), all ended when the screen goes.
  const waits = useRef(new Map()).current;
  const gone = useRef(false);
  const data = useLiveQuery(async () => ({ cards: await loadRejected() }), [], null);
  const now = Date.now();
  const shown = withHeld(data?.cards ?? [], held);
  const unsent = shown.filter((entry) => entry.phase !== "sent").map((entry) => entry.card);
  const empty = Boolean(data) && shown.length === 0;
  // The list as it is now, for a wait that ends later.
  const listed = useRef([]);
  listed.current = data?.cards ?? [];
  // The last card left because it was sent from here (not dismissed): "All sent", and Home opens by itself.
  const [sentLast, setSentLast] = useState(false);
  const leaving = empty && sentLast;
  const homeTimer = useRef(null);
  const stopHomeTimer = () => {
    if (homeTimer.current !== null) timers.clear(homeTimer.current);
    homeTimer.current = null;
  };

  useEffect(() => {
    if (!leaving) return undefined;
    homeTimer.current = timers.set(() => {
      homeTimer.current = null;
      onHome?.();
    }, homeMs);
    return stopHomeTimer;
  }, [leaving]);

  function goHome() {
    stopHomeTimer();
    onHome?.();
  }

  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      for (const [id, resolve] of waits) {
        timers.clear(id);
        resolve(false);
      }
      waits.clear();
    };
  }, []);

  // True after ms; false when the screen was left first.
  const wait = (ms) => new Promise((resolve) => {
    if (gone.current) resolve(false);
    else if (ms <= 0) resolve(true);
    else {
      const id = timers.set(() => {
        waits.delete(id);
        resolve(true);
      }, ms);
      waits.set(id, resolve);
    }
  });

  const say = (card, text) => setMessages((current) => ({ ...current, [card.row.recordId]: text }));

  // Queues the record and runs a sync: { accepted } or { message } for the card.
  async function send(card) {
    try {
      const database = currentShopDatabase();
      if (!(await requeueRejected(database, card.row))) return {};
      // A run already going answers first without this record: one more run takes it.
      for (let run = 0; run < 2; run += 1) {
        const result = await runSync?.();
        if (result?.skipped === "offline") return { message: t("notSent.offline") };
        if (result?.error) return gotNoAnswer(result.error) ? { message: t("server.unreachable") } : {};
        if (!(await stillQueued(database, card.row))) return { accepted: !(await stillRefused(database, card.row)) };
      }
    } catch (error) {
      console.warn("The record could not be sent again.", error);
    }
    return {};
  }

  // Try again: the SAME record (same id, unchanged) goes back in the outbox and a sync runs, with
  // "Sending…" shown for at least minSendingMs. Accepted: the card says "Sent" with a tick for sentMs, then goes.
  // Refused again: the card stays with the server's reason. Offline or no answer: the card stays as it
  // was and says so (the record waits in the outbox for the next sync).
  async function tryAgain(card) {
    // One at a time.
    if ([...held.values()].some((entry) => entry.phase === "sending")) return;
    say(card, "");
    if (reachProblem(online) === "offline") {
      say(card, t("notSent.offline"));
      return;
    }
    const key = recordKey(card);
    const index = shown.findIndex((entry) => recordKey(entry.card) === key);
    held.set(key, { card, index, phase: "sending" });
    redraw();
    const seen = wait(minSendingMs);
    const { accepted, message } = await send(card);
    if (!(await seen)) return;
    if (!accepted) {
      held.delete(key);
      if (message) say(card, message);
      redraw();
      return;
    }
    held.set(key, { card, index, phase: "sent" });
    redraw();
    void wait(sentMs).then((stillHere) => {
      if (!stillHere) return;
      held.delete(key);
      setSentLast(held.size === 0 && listed.current.every((other) => recordKey(other) === key));
      redraw();
    });
  }

  async function gotIt(card) {
    // A dismissed note was not sent: no "All sent" and no leaving by itself.
    setSentLast(false);
    await db.syncRejected.delete(card.row.id).catch((error) => console.warn("The note could not be dismissed.", error));
    // The header chip counts again, so it goes with the last record.
    syncCountsChanged();
  }

  return (
    <AuthPage title={t("notSent.title")} onBack={onBack}>
      {!empty && <IntroTile before={t("notSent.introBefore")} strong={t("notSent.introStrong")} after={t("notSent.introAfter")} />}
      {!data ? <p role="status" className="text-[17px]">{t("app.loadingScreen")}</p> : empty ? <EmptyList allSent={sentLast} onHome={goHome} /> : (
        <ul className="flex flex-col gap-3">
          {shown.map(({ card, phase }) => <Card key={recordKey(card) + (card.kind === "signature" ? ":signature" : "")} card={card} now={now} sending={phase === "sending"} sent={phase === "sent"} fadeDelayMs={Math.max(0, sentMs - FADE_MS)} message={messages[card.row.recordId] ?? ""} onTryAgain={tryAgain} onGotIt={gotIt} />)}
        </ul>
      )}
      {supportNumber && unsent.length > 0 && (
        <PosActionBar>
          <button
            type="button"
            data-support-link=""
            onClick={() => void share({ text: supportText(unsent, { shopName, ownerPhone, now }), phone: supportNumber, anyCountry: true, title: t("notSent.sendToSupport") })}
            className={`${wide ? "" : "mx-auto"} flex min-h-12 items-center justify-center rounded-lg px-3 text-[18px] font-button text-primary-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}
          >
            {t("notSent.sendToSupport")}
          </button>
        </PosActionBar>
      )}
    </AuthPage>
  );
}
