import { useEffect, useRef, useState } from "react";
import { recordReminderSent } from "../db/reminders.js";
import { useBackHandler } from "./browserBack.js";
import { posText as t } from "./startTexts.js";
import { LeaveButton } from "./PosComponents.jsx";
import { needsReminderCheck, reminderAgainText } from "./reminderLabel.js";
import { CardTitle, SheetHandle } from "./ScreenHeader.jsx";
import { SHEET_EDGE } from "./softTile.js";

// rules_global.reminders: ONE shared path for every WhatsApp reminder button (Home Collect first 22,
// Owed rows 32, debtor detail 29/43, wide D3). A tap that hands over to WhatsApp records a local
// "reminder sent" event for the person (works offline: it is only written on this phone). Receipts
// never come through here, so they never record a reminder and never trigger the check.
//
// The 7-day check: when a reminder to this person was recorded within the last 7 days, the tap first
// opens "Send another reminder?" (a bottom sheet; a dialog on wide screens). Send again opens WhatsApp
// and records a new reminder; Not now (and Back, and Escape) closes it, records nothing and leaves the
// merchant on the same screen. After 7 days, or with no reminder, WhatsApp opens directly.
//
// Each screen calls useReminderCheck() once, renders `sheet`, and passes every reminder button's tap
// to onReminder:
//   <button onClick={(event) => reminders.onReminder(event, { person, lastReminderAt, share })}>
// `person` is { customerId, name }. `share` opens WhatsApp through the shared opener
// (src/lib/openWhatsApp.js, rules_global.whatsapp_links): the person's chat in the installed app with
// a valid number, the share sheet without one (offline: the share sheet first, then the offline sheet).
// It returns "cancelled" when the merchant closed the share sheet or chose Not now on the offline
// sheet; nothing is recorded then. "Copy reminder" ("copied") records, like a hand-over.
// The window and the wording live in reminderLabel.js (needsReminderCheck, reminderAgainText).
export function useReminderCheck({ record = recordReminderSent, now = () => Date.now() } = {}) {
  const [pending, setPending] = useState(null);
  const close = () => setPending(null);
  useBackHandler(Boolean(pending), close);

  // Double taps (A6): while one reminder tap is being handled (the record, or the share sheet), every
  // further tap on any reminder button of this screen is ignored, so two quick taps record one
  // reminder. A reminder recorded here also counts for the 7-day check at once, before the screen's
  // query has re-read the log.
  const busy = useRef(false);
  const recordedHere = useRef(new Map());
  const personKey = (person) => person?.customerId ?? "";

  async function save(person) {
    try {
      const event = await record({ customerId: person?.customerId ?? "", customerName: person?.name ?? "" });
      recordedHere.current.set(personKey(person), event?.createdAt ?? now());
    } catch (error) {
      console.error("Could not record the reminder.", error);
    }
  }

  async function handOver({ person, share }) {
    let result;
    try {
      result = await share();
    } catch (error) {
      console.error("Could not open WhatsApp for the reminder.", error);
      return undefined;
    }
    if (result !== "cancelled") await save(person);
    return result;
  }

  async function guarded(run) {
    busy.current = true;
    try {
      return await run();
    } finally {
      busy.current = false;
    }
  }

  function onReminder(event, request) {
    if (busy.current || pending) {
      event?.preventDefault?.();
      return undefined;
    }
    const lastReminderAt = Math.max(
      typeof request?.lastReminderAt === "number" ? request.lastReminderAt : 0,
      recordedHere.current.get(personKey(request?.person)) ?? 0
    );
    if (needsReminderCheck(lastReminderAt, now())) {
      event?.preventDefault?.();
      setPending({ ...request, lastReminderAt });
      return undefined;
    }
    return guarded(() => handOver(request));
  }

  // Send again opens WhatsApp the same way as the first tap, and records.
  function sendAgain(event) {
    const request = pending;
    if (busy.current || !request) {
      event?.preventDefault?.();
      return undefined;
    }
    close();
    return guarded(() => handOver(request));
  }

  const sheet = pending ? (
    <ReminderAgainSheet
      text={reminderAgainText(pending.person?.name ?? "", pending.lastReminderAt, new Date(now()))}
      onSendAgain={sendAgain}
      onNotNow={close}
    />
  ) : null;

  return { onReminder, sheet, pending };
}

const STRONG = "flex min-h-[60px] w-full items-center justify-center rounded-[18px] border-[3px] border-primary bg-primary px-4 text-xl font-button text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";

// "Send another reminder?": a bottom sheet on a phone, a centred dialog on wide screens.
export function ReminderAgainSheet({ text, onSendAgain, onNotNow }) {
  const notNowRef = useRef(null);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const opener = document.activeElement;
    notNowRef.current?.focus();
    return () => { if (typeof HTMLElement !== "undefined" && opener instanceof HTMLElement) opener.focus(); };
  }, []);

  function handleKeyDown(event) {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onNotNow();
  }

  return (
    <div data-reminder-again="" className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 sm:items-center sm:p-4" onClick={(event) => { if (event.target === event.currentTarget) onNotNow(); }}>
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="reminder-again-title"
        aria-describedby="reminder-again-text"
        onKeyDown={handleKeyDown}
        className={`safe-bottom relative flex w-full min-w-0 max-w-md flex-col gap-3 ${SHEET_EDGE} bg-white p-5 shadow-2xl sm:rounded-[28px] sm:border`}
      >
        <SheetHandle phoneOnly />
        <CardTitle as="h2" id="reminder-again-title">{t("reminderAgain.title")}</CardTitle>
        <p id="reminder-again-text" className="text-lg text-slate-900 [overflow-wrap:anywhere]">{text}</p>
        <button type="button" onClick={onSendAgain} className={STRONG}>{t("reminderAgain.sendAgain")}</button>
        {/* rules_global.button_system.leave: Not now is the grey leave look, as tall as Send again. */}
        <LeaveButton ref={notNowRef} onClick={onNotNow} className="min-h-[60px]!">{t("reminderAgain.notNow")}</LeaveButton>
      </section>
    </div>
  );
}
