import { useEffect, useRef, useState } from "react";
import { authErrorKind } from "../sync/auth.js";
import { keepAsAnotherShop, leaveOnThisPhone, noteShopLimit, refusedShopLimit, shopLimitReached, useLocalRecordsQuestion } from "../sync/localRecordsQuestion.js";
import { useBackHandler } from "./browserBack.js";
import { reachProblem } from "./serverReach.js";
import { useOnline } from "./useOnline.js";
import { posText as t } from "./i18n.js";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, SheetHandle } from "./ScreenHeader.jsx";
import { SHEET_EDGE, SOFT_TILE } from "./softTile.js";
import WideDialog, { useWideDialogs } from "./WideDialog.jsx";

// Wiring 90 This phone has records from before (LocalRecordsQuestion, approved 5 Dec 2026): a bottom
// sheet on phone, the shared dialog on wide. Shown to an owner right after a sign-in, before the server
// shop opens, only when the phone's local shop holds records (src/sync/localRecordsQuestion.js). Title,
// the count line (only the non-zero counts among items, customers, debts and sales), the soft grey note
// and two buttons: Keep as another shop (primary) and Leave on this phone only (outlined). No Close:
// the phone back, Escape and a click outside do nothing; the owner must choose.

const NAMED = ["items", "customers", "debts", "sales"];

// Pure. counts: countLocalRecords' answer. The line names only the non-zero counts among the four.
export function countLine(counts) {
  const parts = NAMED
    .filter((name) => Number.isSafeInteger(counts?.[name]) && counts[name] > 0)
    .map((name) => ({ count: counts[name], text: counts[name] === 1 ? t(`localRecords.${name}One`) : t(`localRecords.${name}`, { count: counts[name] }) }));
  if (!parts.length) return t("localRecords.lineOther");
  const texts = parts.map((part) => part.text);
  const list = texts.length === 1 ? texts[0] : t("localRecords.and", { first: texts.slice(0, -1).join(", "), last: texts.at(-1) });
  return parts.length === 1 && parts[0].count === 1 ? t("localRecords.lineOne", { list }) : t("localRecords.line", { list });
}

const nothing = () => {};

// busy: "keep" or "leave" while that answer runs (both buttons wait, the pressed one says so).
// blocked: why Keep as another shop is disabled (offline, plan full), shown above it. failure: why the
// last try failed (the button stays enabled to try again).
export function LocalRecordsQuestionDialog({ question, busy = null, blocked = "", failure = "", onKeep = nothing, onLeave = nothing }) {
  const wide = useWideDialogs();
  const sheetRef = useRef(null);
  // The phone back does nothing while the question is up.
  useBackHandler(true, nothing);

  // Phone: focus starts on the first button and Tab stays in the sheet (the WideDialog does it on wide).
  useEffect(() => {
    if (wide || typeof document === "undefined") return undefined;
    sheetRef.current?.querySelector?.("button:not([disabled])")?.focus?.();
    const onKey = (event) => {
      if (event.key === "Escape") {
        event.preventDefault();
        return;
      }
      if (event.key !== "Tab") return;
      const items = [...(sheetRef.current?.querySelectorAll("button:not([disabled])") ?? [])];
      if (!items.length) return;
      const active = document.activeElement;
      const inside = sheetRef.current.contains(active);
      if (event.shiftKey && (active === items[0] || !inside)) {
        event.preventDefault();
        items.at(-1).focus();
      } else if (!event.shiftKey && (active === items.at(-1) || !inside)) {
        event.preventDefault();
        items[0].focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [wide]);

  const reason = blocked || failure;
  const body = (
    <div data-local-records-question="" className="flex min-w-0 flex-col gap-4">
      <CardTitle as="h2" id="local-records-title">{t("localRecords.title")}</CardTitle>
      <p id="local-records-line" data-local-records-line="" className="text-[17px] font-body text-[#0F172A]">{countLine(question.counts)}</p>
      <p data-local-records-note="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{t("localRecords.note")}</p>
      {reason && <p id="local-records-keep-reason" role="status" data-local-records-reason="" className="text-[17px] font-body text-[#0F172A]">{reason}</p>}
      <div className="flex flex-col gap-3">
        <PosPrimaryButton
          type="button"
          data-local-records-keep=""
          disabled={Boolean(busy || blocked)}
          aria-describedby={reason ? "local-records-keep-reason" : undefined}
          onClick={onKeep}
        >
          {busy === "keep" ? t("localRecords.keeping") : t("localRecords.keep")}
        </PosPrimaryButton>
        <PosSecondaryButton type="button" data-local-records-leave="" disabled={Boolean(busy)} onClick={onLeave}>
          {busy === "leave" ? t("localRecords.leaving") : t("localRecords.leave")}
        </PosSecondaryButton>
      </div>
    </div>
  );

  if (wide) {
    return <WideDialog labelledBy="local-records-title" describedBy="local-records-line" onClose={nothing}>{body}</WideDialog>;
  }
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center" data-local-records-sheet="">
      <div aria-hidden="true" className="absolute inset-0" style={{ backgroundColor: "rgba(15, 23, 42, 0.55)" }} />
      <section ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby="local-records-title" aria-describedby="local-records-line" className={`safe-bottom relative w-full max-w-md ${SHEET_EDGE} bg-white p-5 shadow-2xl`}>
        <SheetHandle />
        {body}
      </section>
    </div>
  );
}

// PosApp: the question while one is held (src/sync/localRecordsQuestion.js), else nothing.
// Why Keep as another shop failed, in the app's words (the server's own text is never shown).
function keepFailure(error, online = true) {
  // Trying again cannot help a refused name: say what to change.
  if (error?.code === "invalid_shopName") return t("localRecords.keepName");
  if (error?.code === "shop_exists") return t("localRecords.keepExists");
  if (error?.code === "invalid_country") return t("localRecords.keepCountry");
  const kind = authErrorKind(error);
  // No answer: the browser offline keeps the old sentence; online, StoreKeeper could not be reached.
  if (kind === "offline" || kind === "noServer") return reachProblem(online, true) === "offline" ? t("localRecords.keepOffline") : t("server.unreachable");
  if (kind === "signedOut" || kind === "unauthorized") return t("localRecords.keepSignIn");
  return t("localRecords.keepFailed");
}

function limitText(limit) {
  if (limit == null) return t("localRecords.keepLimitUnknown");
  return limit === 1 ? t("localRecords.keepLimitOne") : t("localRecords.keepLimit", { count: limit });
}

export default function LocalRecordsQuestion({ keep = keepAsAnotherShop, leave = leaveOnThisPhone }) {
  const question = useLocalRecordsQuestion();
  const online = useOnline();
  const [busy, setBusy] = useState(null);
  const [failure, setFailure] = useState("");
  if (!question) return null;
  const blocked = !online ? t("localRecords.keepOffline") : shopLimitReached(question) ? limitText(question.maxShops) : "";

  async function onKeep() {
    if (busy || blocked) return;
    setBusy("keep");
    setFailure("");
    try {
      // On success the server shop opens (the app remounts) and the question is gone.
      await keep();
    } catch (error) {
      console.warn("Could not keep the shop.", error?.message);
      // Plan reason limit_reached: shown as the plan limit, and Keep stays disabled.
      if (error?.code === "limit_reached") noteShopLimit(refusedShopLimit(error));
      else setFailure(keepFailure(error, online));
    } finally {
      setBusy(null);
    }
  }

  async function onLeave() {
    if (busy) return;
    setBusy("leave");
    setFailure("");
    try {
      await leave();
    } catch (error) {
      console.warn("Could not open your shop.", error?.message);
      setFailure(t("localRecords.leaveFailed"));
    } finally {
      setBusy(null);
    }
  }

  return <LocalRecordsQuestionDialog question={question} busy={busy} blocked={blocked} failure={blocked ? "" : failure} onKeep={() => void onKeep()} onLeave={() => void onLeave()} />;
}
