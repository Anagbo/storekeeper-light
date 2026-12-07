import { useLiveQuery } from "dexie-react-hooks";
import { useState } from "react";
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
import { AuthPage, IntroTile } from "./AuthForm.jsx";
import { posText as t } from "./i18n.js";
import { PosSecondaryButton } from "./PosComponents.jsx";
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

export function notSentTypeKey(row, record) {
  if (row.table === "transactions") return record?.type === "sale" ? "notSent.type.sale" : record?.type === "expense" ? "notSent.type.spent" : "notSent.type.record";
  return TYPE_KEYS[row.table] ?? "notSent.type.record";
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

function Card({ card, now, onTryAgain, onGotIt, sending, message }) {
  const messageId = `not-sent-message-${card.row.id}`;
  return (
    <li data-not-sent-card="" data-reason={card.kind} className="flex flex-col gap-2 rounded-[20px] border-2 border-[#CBD5E1] bg-white p-4">
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="text-[19px] font-name text-[#0F172A]">{t(card.typeKey)}</span>
        <span className="min-w-0 truncate text-[19px] font-name text-[#0F172A]">
          {card.amount !== null ? formatGhs(card.amount) : card.name}
        </span>
      </div>
      <span className="text-[15px] text-[#475569]">{formatDate(card.time)}, {formatTime(card.time)}</span>
      <p className="text-[17px] text-[#0F172A]">{reasonText(card.kind, now)}</p>
      {message && <p id={messageId} role="status" data-not-sent-message="" className="text-[17px] text-[#0F172A]">{message}</p>}
      {canTryAgain(card) && (
        // While it is sent, the button itself says why it waits ("Sending…").
        <PosSecondaryButton type="button" data-not-sent-try-again="" disabled={sending} aria-describedby={message ? messageId : undefined} onClick={() => onTryAgain(card)} className="w-full">
          {sending ? t("notSent.sending") : t("notSent.tryAgain")}
        </PosSecondaryButton>
      )}
      {card.kind === "signature" && (
        <PosSecondaryButton type="button" onClick={() => onGotIt(card)} className="w-full">{t("notSent.gotIt")}</PosSecondaryButton>
      )}
    </li>
  );
}

// Is the record still waiting in the outbox (a run that was already going did not take it)?
async function stillQueued(database, row) {
  return (await database.outbox.where("recordId").equals(row.recordId).filter((entry) => entry.table === row.table).count()) > 0;
}

export default function NotSent({ onBack, supportNumber = supportWhatsAppNumber(), runSync = () => activeSyncEngine()?.run("retry"), share = openWhatsApp, shopName = currentShopName(), ownerPhone = getAuthState().phone, online: onlineProp }) {
  const browserOnline = useOnline();
  const online = onlineProp ?? browserOnline;
  // The card being sent (its record id) and one message per card: { [recordId]: text }.
  const [sending, setSending] = useState(null);
  const [messages, setMessages] = useState({});
  const data = useLiveQuery(async () => ({ cards: await loadRejected() }), [], null);
  const now = Date.now();
  const cards = data?.cards ?? [];

  const say = (card, text) => setMessages((current) => ({ ...current, [card.row.recordId]: text }));

  // Try again: the SAME record (same id, unchanged) goes back in the outbox and a sync runs. Accepted:
  // the push clears the card. Refused again: the push keeps the card with the server's reason. Offline
  // or no answer: the card stays as it was and says so (the record waits in the outbox for the next sync).
  async function tryAgain(card) {
    if (sending) return;
    say(card, "");
    if (reachProblem(online) === "offline") {
      say(card, t("notSent.offline"));
      return;
    }
    setSending(card.row.recordId);
    try {
      const database = currentShopDatabase();
      if (!(await requeueRejected(database, card.row))) return;
      // A run already going answers first without this record: one more run takes it.
      for (let run = 0; run < 2; run += 1) {
        const result = await runSync?.();
        if (result?.skipped === "offline") {
          say(card, t("notSent.offline"));
          return;
        }
        if (result?.error) {
          if (gotNoAnswer(result.error)) say(card, t("server.unreachable"));
          return;
        }
        if (!(await stillQueued(database, card.row))) return;
      }
    } catch (error) {
      console.warn("The record could not be sent again.", error);
    } finally {
      setSending(null);
    }
  }

  async function gotIt(card) {
    await db.syncRejected.delete(card.row.id).catch((error) => console.warn("The note could not be dismissed.", error));
  }

  return (
    <AuthPage title={t("notSent.title")} onBack={onBack}>
      <IntroTile before={t("notSent.introBefore")} strong={t("notSent.introStrong")} after={t("notSent.introAfter")} />
      {!data ? <p role="status" className="text-[17px]">{t("app.loadingScreen")}</p> : (
        <ul className="flex flex-col gap-3">
          {cards.map((card) => <Card key={card.row.id} card={card} now={now} sending={sending === card.row.recordId} message={messages[card.row.recordId] ?? ""} onTryAgain={tryAgain} onGotIt={gotIt} />)}
        </ul>
      )}
      {supportNumber && cards.length > 0 && (
        <button
          type="button"
          data-support-link=""
          onClick={() => void share({ text: supportText(cards, { shopName, ownerPhone, now }), phone: supportNumber, title: t("notSent.sendToSupport") })}
          className="mx-auto flex min-h-12 items-center justify-center rounded-lg px-3 text-[18px] font-button text-[#03543F] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800"
        >
          {t("notSent.sendToSupport")}
        </button>
      )}
    </AuthPage>
  );
}
