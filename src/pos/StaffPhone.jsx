import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import { currentShopName } from "../db/shops.js";
import { getShopState } from "../db/shopState.js";
import { displayName } from "../lib/displayName.js";
import { useCan } from "../sync/role.js";
import { ApiError } from "../sync/auth.js";
import { addPhoneSeller, removePhone, removePhoneSeller, setPhoneShared, setSellerPin } from "../sync/sharedPhone.js";
import { AuthErrorLine, FieldHint } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { posText as t } from "./i18n.js";
import { LimitedList } from "./LimitedList.jsx";
import PlanLimitNotice, { PLAN_LIMIT_NOTICE_ID } from "./PlanLimitNotice.jsx";
import { AddButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { SellerPinOwnerSets } from "./SellerPinOwnerSets.jsx";
import { SETTINGS_CARD } from "./SettingsPane.jsx";
import { reachProblem } from "./serverReach.js";
import { phoneSeenText } from "./staff.js";
import { loadPhone, phoneChangeFailure, phoneLoadFailure, phonePlanNotice } from "./staffPhone.js";
import { ServerUnreachable, StaffCard, StaffColumns, StaffLine, StaffList, StaffNotice, StaffPage, useWide } from "./StaffScreens.jsx";
import { SECONDARY_DISABLED, SECONDARY_FILL } from "./softTile.js";
import SwitchRow from "./SwitchRow.jsx";
import { useOnline } from "./useOnline.js";
import { useShowAboveKeyboard } from "./useShowAboveKeyboard.js";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";

const OFFLINE_ID = "shared-phone-offline";
const SWITCH_ID = "shared-phone-switch";
const PHONE_ROW = "this-phone";

// A change that got no answer: offline keeps the old sentence, an online browser means the server is unreachable.
const noAnswerText = (online) => (reachProblem(online, true) === "offline" ? t("sharedPhone.offline") : t("server.unreachable"));

// 89 Phone (approved 5 Dec 2026, mock; owner only, from a phone row on 82): the phone's name and last
// seen, "Several people sell on this phone", its seller list (a row opens 88 owner sets), + Add a person
// to this phone and Remove. Every change needs a connection and is asked of the server; nothing is kept.
// A plan refusal is the amber notice of 84 and 86; switching off and removing stay open on any plan.
export function StaffPhone({ params = {}, onBack, onNavigate, onReturnTo }) {
  const online = useOnline();
  const wide = useWide();
  const wideDialog = useWideDialogs();
  const manages = useCan("manage_staff");
  const phone = params.staffPhone ?? null;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: "loading" });
  // The open sheet: null, { kind: "add" }, { kind: "remove", seller } or { kind: "pin", seller }.
  const [sheet, setSheet] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [failure, setFailure] = useState("");
  const [plan, setPlan] = useState(null);
  const [notice, setNotice] = useState("");
  const { shopId } = getShopState();
  const deviceId = phone?.id;

  useEffect(() => {
    if (!online || !deviceId || !manages) return undefined;
    let active = true;
    setState((current) => (current.status === "ready" ? current : { status: "loading" }));
    loadPhone(shopId, deviceId).then(
      (loaded) => { if (active) setState({ status: "ready", ...loaded }); },
      (error) => {
        console.warn("Could not load the phone.", error?.message);
        if (active) setState({ status: phoneLoadFailure(error) });
      }
    );
    return () => { active = false; };
  }, [online, attempt, shopId, deviceId, manages]);

  function close() {
    if (busyRef.current) return;
    setSheet(null);
    setFailure("");
  }
  useBackHandler(Boolean(sheet), close);
  useBackBlock(busy);

  // The phone's inline PIN card and Remove question are brought into view when they open; the question
  // follows the visible area (88's own Save PIN does that for the PIN card).
  const cardRef = useRef(null);
  const card = !wideDialog && ["pin", "remove", "removePhone"].includes(sheet?.kind) ? sheet.kind : null;
  useShowAboveKeyboard(cardRef, card, { follow: card === "remove" || card === "removePhone" });

  // After a person's PIN card or Remove question closes, focus goes back to their row (a wide dialog
  // does this itself). Waits until the change is done, as the row is disabled until then.
  const returnTo = useRef(null);
  useEffect(() => {
    if (sheet || busy || !returnTo.current) return;
    const id = returnTo.current;
    returnTo.current = null;
    if (wideDialog) return;
    const target = id === PHONE_ROW ? "[data-phone-remove-open]" : `[data-seller-row="${id}"] [data-seller-open]`;
    globalThis.document?.querySelector?.(target)?.focus?.();
  }, [sheet, busy]);

  function open(next) {
    if (next.seller) returnTo.current = next.seller.userId;
    if (next.kind === "removePhone") returnTo.current = PHONE_ROW;
    setFailure("");
    setNotice("");
    setSheet(next);
  }

  // One change: asked of the server, shown at once, then the phone is read again.
  async function change(request, apply, { done = "", failed }) {
    if (!online || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      await request();
      setState((current) => (current.status === "ready" ? { ...current, ...apply(current) } : current));
      setSheet(null);
      setNotice(done);
      setAttempt((count) => count + 1);
    } catch (error) {
      console.warn("Could not change the phone.", error?.message);
      const kind = phoneChangeFailure(error);
      if (kind === "plan") {
        setPlan(phonePlanNotice(error));
        setSheet(null);
      } else {
        setFailure(kind === "offline" ? noAnswerText(online) : failed);
        setSheet((current) => (current?.kind === "pin" ? current : null));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const switchTo = (shared) => change(() => setPhoneShared(shopId, deviceId, shared), () => ({ shared }), { failed: t("sharedPhone.changeFailed") });

  function add(person) {
    const name = displayName(person.name);
    const listed = { ...person, pinSet: false };
    return change(
      () => addPhoneSeller(shopId, deviceId, person.userId),
      (current) => ({ sellers: [...current.sellers, listed], others: current.others.filter((other) => other.userId !== person.userId) }),
      { done: t("sharedPhone.added", { name }), failed: t("sharedPhone.addFailed", { name }) }
    );
  }

  function remove(seller) {
    const name = displayName(seller.name);
    return change(
      () => removePhoneSeller(shopId, deviceId, seller.userId),
      (current) => ({ sellers: current.sellers.filter((entry) => entry.userId !== seller.userId), others: [...current.others, seller] }),
      { done: t("sharedPhone.removed", { name }), failed: t("staff.removeFailed", { name }) }
    );
  }

  // Remove this phone for good: on success back to 82 (it reads the list again) with the notice. A
  // phone another owner's shop used (409 device_in_other_shops) says so and nothing else changes.
  async function removeThisPhone() {
    if (!online || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      await removePhone(deviceId);
      busyRef.current = false;
      onReturnTo?.("StaffAndDevices", { staffNotice: t("sharedPhone.removePhoneDone"), staffAdded: false });
    } catch (error) {
      console.warn("Could not remove the phone.", error?.message);
      setFailure(!(error instanceof ApiError) ? noAnswerText(online) : error.code === "device_in_other_shops" ? t("sharedPhone.otherShops") : t("sharedPhone.removePhoneFailed"));
      setSheet(null);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function savePin(seller, pin) {
    return change(
      () => setSellerPin(shopId, deviceId, seller.userId, pin),
      (current) => ({ sellers: current.sellers.map((entry) => (entry.userId === seller.userId ? { ...entry, pinSet: true } : entry)) }),
      { done: t("sharedPhone.pinDone", { name: displayName(seller.name) }), failed: t("sharedPhone.pinFailed") }
    );
  }

  if (!phone || !manages) return <StaffPage title={t("sharedPhone.title")} onBack={onBack} columns><StaffLine>{t("sharedPhone.loadFailed")}</StaffLine></StaffPage>;

  const ready = state.status === "ready";
  // Why a control that asks the server is off: offline, or the plan (the amber notice).
  const offlineReason = online ? undefined : OFFLINE_ID;
  const planReason = plan ? PLAN_LIMIT_NOTICE_ID : undefined;
  const addOff = !online || busy || Boolean(plan);

  let content = null;
  if (!ready) {
    if (!online) content = <div id={OFFLINE_ID}><StaffLine>{t("sharedPhone.offline")}</StaffLine></div>;
    else if (state.status === "offline") content = <ServerUnreachable onTryAgain={() => setAttempt((count) => count + 1)} />;
    else if (state.status === "loading") content = <StaffLine>{t("sharedPhone.loading")}</StaffLine>;
    else if (state.status === "noSalesperson") content = <StaffLine>{t("sharedPhone.noSalesperson")}</StaffLine>;
    else if (state.status === "signIn") {
      content = (
        <>
          <StaffLine>{t("staff.signIn")}</StaffLine>
          <PosSecondaryButton type="button" onClick={() => onNavigate("SignIn")} className={wide ? "w-full max-w-[240px]" : "w-full"}>{t("auth.signIn")}</PosSecondaryButton>
        </>
      );
    }
    if (online && state.status === "failed") {
      content = (
        <>
          <StaffLine role="alert">{t("sharedPhone.loadFailed")}</StaffLine>
          <PosSecondaryButton type="button" onClick={() => setAttempt((count) => count + 1)} className={wide ? "w-full max-w-[240px]" : "w-full"}>{t("staff.tryAgain")}</PosSecondaryButton>
        </>
      );
    }
  }

  let sheetBody = null;
  let sheetRole = "dialog";
  let sheetTitle = "";
  if (sheet?.kind === "add") {
    sheetTitle = "shared-phone-add-title";
    sheetBody = (
      <>
        <CardTitle as="h2" id={sheetTitle}>{t("sharedPhone.add")}</CardTitle>
        {wideDialog && !online && <FieldHint>{t("sharedPhone.offline")}</FieldHint>}
        {busy && <FieldHint>{t("sharedPhone.saving")}</FieldHint>}
        {ready && state.others.length === 0 && <p className="text-[17px] font-body text-[#475569]">{t("sharedPhone.nobodyToAdd")}</p>}
        <div className="flex flex-col gap-2">
          {ready && state.others.map((person) => (
            <button key={person.userId} type="button" data-seller-add={person.userId} onClick={() => void add(person)} disabled={addOff} aria-describedby={offlineReason} className={`flex min-h-16 w-full items-center rounded-2xl ${SECONDARY_FILL} px-4 py-2 text-left text-[17px] font-name text-[#0F172A] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`}>
              <span className="min-w-0 break-words">{displayName(person.name)}</span>
            </button>
          ))}
        </div>
        <PosSecondaryButton type="button" autoFocus onClick={close} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
      </>
    );
  } else if (sheet?.kind === "remove") {
    sheetTitle = "shared-phone-remove-title";
    sheetRole = "alertdialog";
    sheetBody = (
      <>
        <CardTitle as="h2" id={sheetTitle} className="break-words">{t("sharedPhone.removeAsk", { name: displayName(sheet.seller.name) })}</CardTitle>
        {wideDialog && !online && <FieldHint>{t("sharedPhone.offline")}</FieldHint>}
        <DialogButtons>
          <PosSecondaryButton type="button" tone="danger" data-seller-remove-confirm="" onClick={() => void remove(sheet.seller)} disabled={busy || !online} aria-describedby={offlineReason}>{busy ? t("staff.removing") : t("staff.removeConfirm")}</PosSecondaryButton>
          <PosSecondaryButton type="button" autoFocus onClick={close} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
        </DialogButtons>
      </>
    );
  } else if (sheet?.kind === "removePhone") {
    sheetTitle = "shared-phone-remove-phone-title";
    sheetRole = "alertdialog";
    sheetBody = (
      <>
        <CardTitle as="h2" id={sheetTitle} className="break-words">{t("sharedPhone.removePhoneAsk")}</CardTitle>
        <p className="text-[17px] font-body text-[#0F172A]">{t("sharedPhone.removePhoneBody", { shop: currentShopName() || t("app.defaultShopName") })}</p>
        {wideDialog && !online && <FieldHint>{t("sharedPhone.offline")}</FieldHint>}
        <DialogButtons>
          <PosSecondaryButton type="button" tone="danger" data-phone-remove-confirm="" onClick={() => void removeThisPhone()} disabled={busy || !online} aria-describedby={offlineReason}>{busy ? t("staff.removing") : t("sharedPhone.removePhoneConfirm")}</PosSecondaryButton>
          <PosSecondaryButton type="button" autoFocus onClick={close} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
        </DialogButtons>
      </>
    );
  } else if (sheet?.kind === "pin") {
    sheetTitle = "seller-pin-title";
    sheetBody = (
      <SellerPinOwnerSets key={sheet.seller.userId} name={displayName(sheet.seller.name)} online={online} busy={busy} error={failure} wideDialog={wideDialog} planLine={plan?.line ?? ""} offlineId={offlineReason} onCancel={close} onSave={(pin) => void savePin(sheet.seller, pin)} onRemove={() => open({ kind: "remove", seller: sheet.seller })} />
    );
  }

  // The switch on this page decides; until the phone is read, what 82 knew.
  const shared = ready ? state.shared : Boolean(phone.shared);
  const namedShared = shared && !phone.thisOne;
  const heading = namedShared ? t("staff.sharedPhoneName") : phone.title;
  // Under "Shared phone": whose account the phone is signed in with, worded as its row on 82.
  const signedIn = phone.signedInOwner ? t("staff.you") : displayName(phone.signedInName ?? "");
  const seen = phoneSeenText(phone);
  const seenLine = namedShared && signedIn ? t("staff.sharedPhoneUser", { name: signedIn, seen }) : seen;

  return (
    <StaffPage title={heading} onBack={sheet ? close : onBack} busy={busy} columns>
      <p data-phone-seen="" className="-mt-2 min-w-0 break-words text-helper font-body text-[#475569]">{seenLine}</p>
      {plan && <PlanLimitNotice title={plan.title} line={plan.line} />}
      {notice && <StaffNotice key={notice} text={notice} added />}
      {failure && sheet?.kind !== "pin" && online && <AuthErrorLine id="shared-phone-failed">{failure}</AuthErrorLine>}
      {content}
      {ready && (
        <>
          {!online && <div id={OFFLINE_ID}><StaffLine>{t("sharedPhone.offline")}</StaffLine></div>}
          {/* Wide (wide_v2 F): the switch's card at the left, the people's card at the right. */}
          <StaffColumns>
          <div data-shared-switch="" className={`overflow-hidden ${SETTINGS_CARD} ${wide ? "px-5" : ""}`}>
            <SwitchRow
              id={SWITCH_ID}
              label={t("sharedPhone.switch")}
              helper={t("sharedPhone.switchHelp")}
              checked={state.shared}
              wide={wide}
              disabled={!online || busy || (Boolean(plan) && !state.shared)}
              describedBy={offlineReason ?? (state.shared ? undefined : planReason)}
              onChange={() => void switchTo(!state.shared)}
            />
          </div>
          <StaffCard>
          {busy && !sheet && <FieldHint>{t("sharedPhone.saving")}</FieldHint>}
          <LimitedList rows={state.sellers} rowSelector="[data-seller-open]">{(shownRows) => (
          <StaffList id="shared-phone-people" title={t("sharedPhone.people")}>
            {state.sellers.length === 0 && <p data-staff-row="" className={`flex min-h-16 items-center text-[17px] font-body text-[#475569] ${wide ? "px-1" : "px-4"}`}>{t("sharedPhone.nobody")}</p>}
            {shownRows.map((seller) => {
              const name = displayName(seller.name);
              const pinLine = seller.pinSet ? t("sharedPhone.pinSet") : t("sharedPhone.pinNotSet");
              return (
                <div key={seller.userId} data-staff-row="" data-seller-row={seller.userId} className="flex min-h-16 items-center gap-2">
                  <button type="button" data-seller-open="" data-thin-ring="inset" aria-label={`${name}, ${pinLine}`} onClick={() => open({ kind: "pin", seller })} disabled={!online || busy || (wide && Boolean(plan))} aria-describedby={offlineReason ?? (wide ? planReason : undefined)}className={`flex min-h-16 min-w-0 flex-1 items-center gap-2 py-3 text-left hover:bg-light-page focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring disabled:cursor-not-allowed disabled:opacity-60 ${wide ? "px-1" : "px-4"}`}>
                    <span className="min-w-0 flex-1">
                      <span className="block break-words text-[17px] font-name text-[#0F172A]">{name}</span>
                      <span className="block text-helper font-body text-[#475569]">{pinLine}</span>
                    </span>
                    <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
                  </button>
                  {/* Phone: no Remove beside the row's own tap area; it is at the bottom of 88. */}
                  {wide && (
                    <button type="button" data-seller-remove="" data-thin-ring="" data-look="danger-quiet" aria-label={t("staff.remove", { name })} onClick={() => open({ kind: "remove", seller })} disabled={!online || busy} aria-describedby={offlineReason} className="min-h-12 min-w-12 shrink-0 rounded-[10px] px-3 text-[17px] font-button text-status-red-900 hover:bg-status-red-50 disabled:cursor-not-allowed disabled:opacity-50">
                      {t("staff.removeConfirm")}
                    </button>
                  )}
                </div>
              );
            })}
          </StaffList>
          )}</LimitedList>
          {state.shared && state.sellers.length === 0 && (
            <p data-shared-empty-note="" className="text-helper font-body text-[#475569]">
              {t("sharedPhone.emptyListNote", { name: phone.signedInName ? displayName(phone.signedInName) : t("sharedPhone.signedInPerson") })}
            </p>
          )}
          {(!sheet || wideDialog) && (
            <AddButton data-seller-add-open="" onClick={() => open({ kind: "add" })} disabled={addOff} aria-describedby={offlineReason ?? planReason} className={`whitespace-nowrap${wide ? " max-w-[240px]" : ""}`}>
              {t("sharedPhone.add")}
            </AddButton>
          )}
          </StaffCard>
          </StaffColumns>
        </>
      )}
      {!phone.thisOne && (!sheet || wideDialog) && (
        // Same outlined danger button as Remove {name} on 83. Phone: full width under a hairline with 24px above it.
        <div data-phone-remove-zone="" className={wide ? "w-full max-w-[240px] self-start" : "border-t border-edge-soft pt-6"}>
          <PosSecondaryButton type="button" tone="danger" data-phone-remove-open="" onClick={() => open({ kind: "removePhone" })} disabled={!online || busy} aria-describedby={offlineReason} className="w-full">
            {t("sharedPhone.removePhone")}
          </PosSecondaryButton>
        </div>
      )}
      {sheetBody && (ready || sheet?.kind === "removePhone") && (wideDialog ? (
        <WideDialog labelledBy={sheetTitle} role={sheetRole} onClose={close}>
          <div className="flex flex-col gap-3">{sheetBody}</div>
        </WideDialog>
      ) : (
        <section ref={cardRef} role={sheetRole} aria-labelledby={sheetTitle} data-shared-sheet={sheet.kind} className="flex scroll-my-4 flex-col gap-3 rounded-[18px] border-2 border-primary bg-white p-4">{sheetBody}</section>
      ))}
    </StaffPage>
  );
}
