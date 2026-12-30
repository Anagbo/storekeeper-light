import { useEffect, useRef, useState } from "react";
import { displayName } from "../lib/displayName.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { addViewer, removeViewer, resetViewerPin, setViewerSeesProfit } from "../sync/ownerViewers.js";
import { AuthErrorLine, AuthNotice, AuthPhoneField, AuthTextField, FieldHint, useAuthPhone } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { accountFirstName } from "./MenuAccount.jsx";
import { posText as t } from "./ownerViewerTexts.js";
import PinField, { isFullPin } from "./PinField.jsx";
import PlanLimitNotice, { PLAN_LIMIT_NOTICE_ID } from "./PlanLimitNotice.jsx";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle } from "./ScreenHeader.jsx";
import { SETTINGS_CARD } from "./SettingsPane.jsx";
import { SOFT_TILE } from "./softTile.js";
import { addStaffFailure, lastSeenText, planRefusalLine, removeStaffFailure } from "./staff.js";
import { missingInForm, ResetPinSheet, ServerUnreachable, StaffLine, StaffPage, useWide } from "./StaffScreens.jsx";
import SwitchRow from "./SwitchRow.jsx";
import { useOnline } from "./useOnline.js";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";

// The owner who may only look, as an owner sees him (rules_global.view_only_owner, pictures owner-3 and owner-4): the page
// that adds one and his page, both opened from Staff and devices (82). Only with the right manage_viewers (ownerRoutes.js).
// On wide they are in the pane of Settings (SettingsScreens.jsx), beside its list. Every change is asked of the server.

// One request at a time. After an answer nothing is done for a page that was left.
function useOneRequest() {
  const [busy, setBusy] = useState("");
  const running = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  useBackBlock(Boolean(busy));
  async function run(what, request, done, failed) {
    if (running.current) return;
    running.current = true;
    setBusy(what);
    try {
      await request();
      if (here.current) done();
    } catch (error) {
      console.warn(`The owner (view only): ${what} did not finish.`, error?.message);
      if (here.current) await failed(error);
    } finally {
      running.current = false;
      if (here.current) setBusy("");
    }
  }
  return [busy, run];
}

function SeesProfit({ helper, checked, onChange, disabled = false }) {
  return (
    <div className={SETTINGS_CARD}>
      <SwitchRow id="viewer-sees-profit" label={t("viewers.seesProfit")} helper={helper} checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
    </div>
  );
}

// Add owner (view only): as 84, with the switch. The temporary PIN is only in this screen's state.
export function AddViewer({ onBack, onReturnTo }) {
  const online = useOnline();
  const wide = useWide();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [seesProfit, setSeesProfit] = useState(true);
  const [failure, setFailure] = useState(null);
  const [planLine, setPlanLine] = useState("");
  const [busy, run] = useOneRequest();
  const phoneCheck = useAuthPhone(phone);
  const ready = name.trim() !== "" && phoneCheck.ready && isFullPin(pin);
  const reached = failure === "limit";
  const reason = online && !busy && !reached ? missingInForm({ name, phoneCheck, pin }) : "";

  function submit(event) {
    event.preventDefault();
    if (!ready || !online || reached) return;
    const cleanName = name.trim();
    void run("add", () => addViewer({ name: cleanName, phone, tempPin: pin, seesProfit }), () => {
      onReturnTo("StaffAndDevices", { staffNotice: t("staff.added", { name: displayName(cleanName) }), staffAdded: true });
    }, async (error) => {
      if (error?.code === "limit_reached") {
        // At most five on every plan: the words without the number of salespersons.
        setPlanLine(t("plan.limitReached"));
        setFailure("limit");
        return;
      }
      const kind = addStaffFailure(error);
      setPlanLine(kind === "plan" ? await planRefusalLine(error, null) : "");
      setFailure(kind);
    });
    setFailure(null);
  }

  return (
    <StaffPage title={t("viewers.add")} onBack={onBack} busy={Boolean(busy)}>
      {reached && <PlanLimitNotice line={planLine} />}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <p data-staff-note="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{t("viewers.addNote")}</p>
        <fieldset data-plan-fields="" disabled={reached} className={`flex min-w-0 flex-col gap-4${reached ? " opacity-50" : ""}`}>
          <AuthTextField label={t("staff.name")} value={name} onChange={setName} fieldType="personName" inputProps={{ maxLength: 100 }} />
          <div className="flex flex-col gap-1.5">
            <AuthPhoneField label={t("staff.phoneNumber")} value={phone} onChange={(value) => { setPhone(value); if (failure === "phoneInUse") setFailure(null); }} check={phoneCheck} errorId={failure === "phoneInUse" ? "staff-phone-in-use" : undefined} />
            {failure === "phoneInUse" && <AuthErrorLine id="staff-phone-in-use">{t("staff.phoneInUse")}</AuthErrorLine>}
          </div>
          <PinField label={t("staff.tempPin")} value={pin} onChange={setPin} />
          <SeesProfit helper={t("viewers.changeLater")} checked={seesProfit} onChange={setSeesProfit} disabled={reached} />
        </fieldset>
        {!online && <StaffLine>{t("staff.addOffline")}</StaffLine>}
        {online && failure === "offline" && <ServerUnreachable />}
        {failure === "busy" && <StaffLine role="alert">{t("auth.busy")}</StaffLine>}
        {failure === "failed" && <AuthErrorLine id="staff-add-failed">{t("staff.addFailed")}</AuthErrorLine>}
        {failure === "plan" && planLine && <StaffLine>{planLine}</StaffLine>}
        {reason && <FieldHint>{reason}</FieldHint>}
        <PosPrimaryButton type="submit" data-viewer-add="" disabled={!ready || !online || Boolean(busy) || reached} aria-describedby={reached ? PLAN_LIMIT_NOTICE_ID : undefined} className={wide ? "max-w-[240px]" : ""}>
          {busy ? t("staff.adding") : t("viewers.add")}
        </PosPrimaryButton>
      </form>
    </StaffPage>
  );
}

// His page: who he is, the switch Sees profit and costs, Reset PIN and Remove. Offline it shows what was last loaded.
export function ViewerMember({ params = {}, onBack, onReturnTo, onUpdateParams }) {
  const online = useOnline();
  const wide = useWide();
  const wideDialog = useWideDialogs();
  const viewer = params.viewer ?? null;
  const [busy, run] = useOneRequest();
  const [seesProfit, setSeesProfit] = useState(viewer?.seesProfit === true);
  const [asking, setAsking] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [tempPin, setTempPin] = useState("");
  // What did not finish: "profit", "pin", "remove" or "unreachable" (remove, without an answer).
  const [failure, setFailure] = useState("");
  useBackHandler(asking, () => setAsking(false));
  useBackHandler(resetting, closeReset);
  if (!viewer) return <StaffPage title={t("staff.title")} onBack={onBack}><StaffLine>{t("staff.loadFailed")}</StaffLine></StaffPage>;
  const fullName = displayName(viewer.name);
  const name = accountFirstName(fullName);

  // The switch goes over when the server has said yes, not before.
  function switchTo(next) {
    if (!online) return;
    setFailure("");
    void run("profit", () => setViewerSeesProfit(viewer.id, next), () => {
      setSeesProfit(next);
      onUpdateParams?.({ viewer: { ...viewer, seesProfit: next } });
    }, () => setFailure("profit"));
  }

  function closeReset() {
    if (busy) return;
    setTempPin("");
    setFailure("");
    setResetting(false);
  }

  function submitReset(event) {
    event.preventDefault();
    if (!isFullPin(tempPin) || !online) return;
    setFailure("");
    void run("pin", () => resetViewerPin(viewer.id, { tempPin }), () => {
      setTempPin("");
      setResetting(false);
    }, () => {
      setTempPin("");
      setFailure("pin");
    });
  }

  function remove() {
    if (!online) return;
    setFailure("");
    void run("remove", () => removeViewer(viewer.id), () => {
      onReturnTo("StaffAndDevices", { staffNotice: t("staff.removed", { name: fullName }), staffAdded: false });
    }, (error) => {
      setAsking(false);
      setFailure(removeStaffFailure(error) === "offline" ? "unreachable" : "remove");
    });
  }

  const details = [
    [t("staff.roleLabel"), t("menu.roleViewer")],
    [t("staff.phoneNumber"), formatPhoneForDisplay(viewer.phone)],
    [t("staff.shop"), t("money.allShops")],
    [t("staff.phone"), lastSeenText(viewer.lastSeenAt)]
  ];
  const removing = busy === "remove";
  const ask = (
    <>
      <CardTitle as="h2" id="viewer-remove-title" className="break-words">{t("viewers.removeAsk", { name })}</CardTitle>
      <p className="text-[17px] font-body text-[#475569]">{t("viewers.removeNote")}</p>
      {wideDialog && !online && <FieldHint>{t("staff.removeOffline", { name })}</FieldHint>}
      <DialogButtons>
        <PosSecondaryButton type="button" tone="danger" data-staff-remove-confirm="" onClick={remove} disabled={removing || !online}>{removing ? t("staff.removing") : t("staff.removeConfirm")}</PosSecondaryButton>
        <PosSecondaryButton type="button" autoFocus onClick={() => setAsking(false)} disabled={removing}>{t("staff.cancel")}</PosSecondaryButton>
      </DialogButtons>
    </>
  );
  const button = wide ? "max-w-[240px] flex-[1_1_160px]" : "w-full";
  return (
    <StaffPage title={fullName} onBack={onBack} busy={Boolean(busy)}>
      {/* The value stays beside its label: on wide in a second column, not at the far edge of the pane. */}
      <dl data-viewer-details="" className={`divide-y divide-edge-soft ${wide ? "" : `px-4 ${SETTINGS_CARD}`}`}>
        {details.map(([label, value]) => (
          <div key={label} className={`min-h-12 gap-x-3 py-2.5 ${wide ? "grid grid-cols-[7.5rem_minmax(0,1fr)] items-baseline" : "flex flex-wrap items-baseline justify-between"}`}>
            <dt className="text-[17px] font-body text-[#475569]">{label}</dt>
            <dd className="min-w-0 break-words text-[17px] font-name text-[#0F172A]">{value}</dd>
          </div>
        ))}
      </dl>
      <SeesProfit helper={t("viewers.whoChanged", { name })} checked={seesProfit} onChange={switchTo} disabled={!online || Boolean(busy)} />
      {failure === "profit" && <AuthNotice>{t("auth.offline")}</AuthNotice>}
      {!online && <StaffLine>{t("staff.removeOffline", { name })}</StaffLine>}
      {online && failure === "unreachable" && <ServerUnreachable onTryAgain={remove} disabled={Boolean(busy)} />}
      {failure === "remove" && <AuthErrorLine id="staff-remove-failed">{t("staff.removeFailed", { name })}</AuthErrorLine>}
      <div className={wide ? "flex flex-wrap gap-3" : "flex flex-col gap-3"}>
        {(!resetting || wideDialog) && <PosSecondaryButton type="button" data-staff-reset="" onClick={() => { setFailure(""); setResetting(true); }} disabled={Boolean(busy)} className={button}>{t("staff.resetPin")}</PosSecondaryButton>}
        {resetting && <ResetPinSheet name={name} online={online} busy={busy === "pin"} failed={failure === "pin"} pin={tempPin} onPin={(value) => { setTempPin(value); setFailure(""); }} onSubmit={submitReset} onClose={closeReset} />}
        {(!asking || wideDialog) && <PosSecondaryButton type="button" tone="danger" data-staff-remove="" onClick={() => { setFailure(""); setAsking(true); }} disabled={!online || Boolean(busy)} className={button}>{t("staff.remove", { name })}</PosSecondaryButton>}
        {asking && (wideDialog
          ? <WideDialog labelledBy="viewer-remove-title" onClose={() => { if (!busy) setAsking(false); }}><div className="flex flex-col gap-3">{ask}</div></WideDialog>
          : <section role="alertdialog" aria-labelledby="viewer-remove-title" className="flex flex-col gap-3 rounded-[18px] border border-edge bg-white p-4">{ask}</section>)}
      </div>
    </StaffPage>
  );
}
