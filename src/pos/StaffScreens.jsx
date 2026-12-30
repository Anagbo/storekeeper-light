import { useEffect, useRef, useState } from "react";
import { Check, ChevronRight } from "lucide-react";
import { getShopState } from "../db/shopState.js";
import { displayName } from "../lib/displayName.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { currentShopName } from "../db/shops.js";
import { addStaff, getAuthState, moveStaff, removeStaff, resetStaffPin } from "../sync/auth.js";
import { useOwnerShops } from "../sync/ownerShops.js";
import { listViewers, MOST_VIEWERS } from "../sync/ownerViewers.js";
import { planRefusalOf } from "../sync/planRefusal.js";
import { limit, useCan } from "../sync/role.js";
import { AuthErrorLine, AuthNotice, AuthPhoneField,AuthTextField, FieldHint, useAuthPhone } from "./AuthForm.jsx";
import { useBackBlock, useBackHandler } from "./browserBack.js";
import { posText as t } from "./ownerViewerTexts.js";
import { LimitedList } from "./LimitedList.jsx";
import { useLayoutContext } from "./layout.js";
import PinField, { isFullPin } from "./PinField.jsx";
import PlanLimitNotice, { PLAN_LIMIT_NOTICE_ID } from "./PlanLimitNotice.jsx";
import { AddButton, PosActionBar, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { SETTINGS_CARD, SettingsPane, useSettingsPane } from "./SettingsPane.jsx";
import { SOFT_TILE } from "./softTile.js";
import { addStaffFailure, countSalespersons, planLimitLine, planRefusalLine, phoneSeenText, latestDevice, loadStaffAndPhones, removeStaffFailure, staffLoadFailure } from "./staff.js";
import { keepStaffNames } from "./staffNames.js";
import { reachProblem } from "./serverReach.js";
import { useOnline } from "./useOnline.js";
import WideDialog, { DialogButtons, useWideDialogs } from "./WideDialog.jsx";

// 82 to 84 (approved 2 Dec 2026, mock). Owner only: ownerRoutes.js sends a salesperson Home. The open shop
// only. Everything comes from the server each time; offline a soft grey line says so, never a kept list.
// Phone: each list is a card with the Settings list card's border and radius, its heading above it.
// Wide: the same lists flat, rows separated by thin #E2E8F0 lines. 82 opened from Settings is a pane of Settings
// (rules_global.wide_v2 F), 84 is a task column, 83 and 89 have the whole page with cards in two columns.

export function useWide() {
  return useLayoutContext().mode !== "phone";
}

// columns: a wide page of its own, not a task column (83, 89).
export function StaffPage({ title, onBack, busy = false, columns = false, children }) {
  const { wide, mode } = useLayoutContext();
  const pane = useSettingsPane();
  if (pane) return <SettingsPane id="staff" grow title={title}>{children}</SettingsPane>;
  const page = columns && Boolean(wide);
  return (
    <PosPage wide={page} rail={mode === "rail"} className="flex flex-col gap-4">
      <ScreenHeader title={title} onBack={onBack} backProps={{ disabled: busy }} wide={page} />
      {children}
    </PosPage>
  );
}

// 83 and 89 on wide: two columns of cards from 1024px, one under 1024px. On the phone nothing of its own.
export function StaffColumns({ children }) {
  const { wide, wideMyMoney } = useLayoutContext();
  return wide ? <div data-staff-columns="" className={`grid min-w-0 items-start gap-4 ${wideMyMoney ? "grid-cols-2" : "grid-cols-1"}`}>{children}</div> : children;
}
export function StaffCard({ children }) {
  return useWide() ? <div data-staff-card="" className={`flex min-w-0 flex-col gap-4 ${SETTINGS_CARD} px-5 py-4`}>{children}</div> : children;
}

export function StaffList({ id, title, children }) {
  const wide = useWide();
  // Inside the pane of Settings, under its title, and inside a card: a card title, not a section heading.
  const Heading = wide ? CardTitle : SectionHeading;
  return (
    <section aria-labelledby={id} data-staff-list={id}>
      <Heading id={id} className={wide ? "pb-2" : ""}>{title}</Heading>
      <div className={wide ? "divide-y divide-edge border-y border-edge" : `divide-y divide-edge-soft overflow-hidden ${SETTINGS_CARD}`}>{children}</div>
    </section>
  );
}

// One compact row: the name (and a tag), the line under it, and at the right a chevron when it opens a page
// (chevron={false}: it still opens, without the chevron).
function Row({ title, line, note, tag, onClick, label, chevron = true }) {
  const wide = useWide();
  const pad = wide ? "px-1 py-3" : "px-4 py-3";
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {title && <span className="min-w-0 break-words text-[17px] font-name text-[#0F172A]">{title}</span>}
          {tag && <span data-staff-tag="" data-status-tag="staff" className="shrink-0 rounded-lg border border-status-green-900 bg-status-green-50 px-2 text-[17px] font-button text-status-green-950">{tag}</span>}
        </span>
        {line && <span className="block min-w-0 break-words text-helper font-body text-[#475569]">{line}</span>}
        {note && <span data-staff-row-note="" className="block min-w-0 break-words text-helper font-body text-[#475569]">{note}</span>}
      </span>
      {onClick && chevron && <ChevronRight size={22} aria-hidden="true" data-staff-chevron="" className="shrink-0 text-[#475569]" />}
    </>
  );
  if (!onClick) return <div data-staff-row="" className={`flex min-h-16 items-center gap-3 ${pad}`}>{body}</div>;
  return (
    <button type="button" data-staff-row="" aria-label={label} onClick={onClick} className={`flex min-h-16 w-full items-center gap-3 ${pad} text-left hover:bg-light-page focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring`}>
      {body}
    </button>
  );
}

// The soft grey line of a screen that needs the internet (and other plain states: loading).
export function StaffLine({ children, role = "status" }) {
  return <p role={role} data-staff-line="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{children}</p>;
}

// The browser is online but StoreKeeper did not answer: the soft grey tile, and Try again when the screen
// can repeat the request.
export function ServerUnreachable({ onTryAgain, disabled = false }) {
  const wide = useWide();
  return (
    <>
      <StaffLine role="alert">{t("server.unreachable")}</StaffLine>
      {onTryAgain && <PosSecondaryButton type="button" data-server-try-again="" onClick={onTryAgain} disabled={disabled} className={wide ? "w-full max-w-[240px]" : "w-full"}>{t("staff.tryAgain")}</PosSecondaryButton>}
    </>
  );
}

// A phone is named after the person it belongs to (the first salesperson on the staff list who uses it);
// one only the owner uses is the owner's other phone. The name the server keeps for it is not shown.
function phoneTitle(phone, people) {
  if (phone.thisOne) return t("staff.thisPhone");
  const person = people.find((entry) => phone.users.some((user) => user.userId === entry.userId));
  const viewer = viewerOn(phone);
  if (viewer) return viewer.name ? t("staff.phoneOf", { name: displayName(viewer.name) }) : t("menu.roleViewer");
  return person ? t("staff.phoneOf", { name: displayName(person.name) }) : t("staff.yourOtherPhone");
}

// The owner who may only look, when this is his phone (nobody who sells uses it), else null.
function viewerOn(phone) {
  return phone.users.some((user) => !user.owner && !user.viewer) ? null : phone.users.find((user) => user.viewer) ?? null;
}

// A phone several people sell on is nobody's: it is the "Shared phone", with who is signed in on it.
// The phone in the owner's hand stays "This phone".
const namedShared = (phone, manages) => manages && phone.shared && !phone.thisOne;

function phoneLine(phone, shared) {
  if (phone.thisOne) return t("staff.youNow");
  // "Signed in as" (a shared phone) names one account; any other phone lists who uses it.
  const users = shared ? [phone.signedIn].filter(Boolean) : phone.users;
  const names = users.map((user) => (user.owner ? t("staff.you") : displayName(user.name))).filter(Boolean).join(", ");
  const seen = phoneSeenText(phone);
  if (!names) return seen;
  return t(shared ? "staff.sharedPhoneUser" : "staff.phoneUser", { name: names, seen });
}

// The line 84 and 83 come back with. "{name} was added." has a green tick and fades after about four
// seconds (styles.css pos-notice-fade), then is only for screen readers; with reduced motion it stays.
export function StaffNotice({ text, added }) {
  const [faded, setFaded] = useState(false);
  return (
    <p role="status" data-staff-notice="" onAnimationEnd={() => setFaded(true)} className={faded ? "sr-only" : `flex items-start gap-2 text-[17px] font-button text-status-green-900${added ? " pos-notice-fade" : ""}`}>
      {added && <Check size={22} aria-hidden="true" data-staff-tick="" className="mt-0.5 shrink-0 text-status-green-700" />}
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}

// 82 Staff and devices: STAFF (the owner first as You, then each salesperson, opening 83), + Add a
// salesperson (84), PHONES (each opening 89 for someone who manages staff; "Several people sell here"
// when it is shared).
export function StaffAndDevices({ onBack, onNavigate, params = {}, onUpdateParams }) {
  const online = useOnline();
  const wide = useWide();
  const manages = useCan("manage_staff");
  // The owners who may only look, after the owner, and the button that adds one (rules_global.view_only_owner).
  const managesViewers = useCan("manage_viewers");
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: "loading" });
  const auth = getAuthState();
  const { shopId } = getShopState();

  useEffect(() => {
    if (!online) return undefined;
    let active = true;
    setState({ status: "loading" });
    Promise.all([loadStaffAndPhones(shopId, auth.userId), managesViewers ? listViewers() : null]).then(
      ([{ staff, ...loaded }, viewers]) => {
        if (!active) return;
        setState({ status: "ready", ...loaded, viewers });
        // Home's setup card counts from the kept list, so a salesperson just added or removed counts at once.
        if (Array.isArray(staff)) keepStaffNames(staff).catch((error) => console.warn("The staff list was not kept.", error?.message));
      },
      (error) => {
        console.warn("Could not load the staff.", error?.message);
        if (active) setState({ status: staffLoadFailure(error) });
      }
    );
    return () => { active = false; };
  }, [online, attempt, shopId, auth.userId, managesViewers]);

  // The notice 84 or 83 came back with is shown once: opening another screen drops it.
  function open(route, routeParams) {
    if (params.staffNotice) onUpdateParams?.({ staffNotice: undefined, staffAdded: undefined });
    onNavigate(route, routeParams);
  }

  // The state "offline" is a request with no answer: with the browser online that is an unreachable server.
  const status = reachProblem(online, state.status === "offline") || state.status;
  let content;
  if (status === "offline") content = <StaffLine>{t("staff.offline")}</StaffLine>;
  else if (status === "unreachable") content = <ServerUnreachable onTryAgain={() => setAttempt((count) => count + 1)} />;
  else if (status === "loading") content = <StaffLine>{t("staff.loading")}</StaffLine>;
  else if (status === "signIn") {
    content = (
      <>
        <StaffLine>{t("staff.signIn")}</StaffLine>
        {/* L234b: full width on phone like the other phone buttons; wide screens keep it 240px at most. */}
        <PosSecondaryButton type="button" data-staff-sign-in="" onClick={() => open("SignIn")} className={wide ? "w-full max-w-[240px]" : "w-full"}>{t("auth.signIn")}</PosSecondaryButton>
      </>
    );
  } else if (status === "failed") {
    content = (
      <>
        <StaffLine role="alert">{t("staff.loadFailed")}</StaffLine>
        <PosSecondaryButton type="button" onClick={() => setAttempt((count) => count + 1)} className={wide ? "w-full max-w-[240px]" : "w-full"}>{t("staff.tryAgain")}</PosSecondaryButton>
      </>
    );
  } else {
    const ownerPhone = auth.phone ? formatPhoneForDisplay(auth.phone) : "";
    content = (
      <>
        {/* The owner is the first of the five rows. */}
        <LimitedList rows={[null, ...(state.viewers ?? []).map((viewer) => ({ viewer })), ...state.people]} rowSelector="button">{(shownRows) => (
        <StaffList id="staff-people" title={t("staff.groupStaff")}>
          {shownRows.map((person) => {
            if (person?.viewer) {
              const line = t("staff.roleAndPhone", { role: t("menu.roleViewer"), phone: t("money.allShops") });
              const viewerName = displayName(person.viewer.name);
              return <Row key={person.viewer.id} title={viewerName} line={line} label={`${viewerName}, ${line}`} onClick={() => open("ViewerMember", { viewer: person.viewer })} />;
            }
            if (!person) return <Row key="you" title={t("staff.you")} line={ownerPhone ? t("staff.roleAndPhone", { role: t("staff.owner"), phone: ownerPhone }) : t("staff.owner")} />;
            const line = t("staff.roleAndPhone", { role: t("staff.salesperson"), phone: formatPhoneForDisplay(person.phone) });
            const shownName = displayName(person.name);
            // 83 says "Shared phone" when the phone it shows is shared; only the phone list knows that.
            const shown = latestDevice(person);
            const shared = state.phones.some((phone) => phone.id === shown?.id && namedShared(phone, manages));
            return <Row key={person.userId} title={shownName} line={line} label={`${shownName}, ${line}`} onClick={() => open("StaffMember", { staffMember: person, ...(shared ? { staffPhoneShared: true } : {}) })} />;
          })}
        </StaffList>
        )}</LimitedList>
        {state.people.length === 0 && <p data-empty-hint="" className="text-[17px] font-body">{t("staff.empty")}</p>}
        <div className={wide ? "flex flex-wrap gap-3" : "flex flex-col gap-3"}>
          <AddButton onClick={() => open("AddSalesperson")} className={wide ? "max-w-[240px]" : ""}>{t("staff.add")}</AddButton>
          {state.viewers && state.viewers.length < MOST_VIEWERS && <AddButton data-add-viewer="" onClick={() => open("AddViewer")} className={wide ? "max-w-[240px] px-2!" : ""}>{t("viewers.add")}</AddButton>}
        </div>
        {/* No phone to list (the server leaves old ones out): no PHONES heading and no empty card. */}
        {state.phones.length > 0 && (
          <LimitedList rows={state.phones} rowSelector="button">{(shownRows) => (
          <StaffList id="staff-phones" title={t("staff.groupPhones")}>
            {shownRows.map((phone) => {
              const ownTitle = phoneTitle(phone, state.people);
              const shared = namedShared(phone, manages);
              const title = shared ? t("staff.sharedPhoneName") : ownTitle;
              const line = phoneLine(phone, shared);
              const tag = phone.thisOne ? t("staff.thisOne") : null;
              const viewer = phone.thisOne ? null : viewerOn(phone);
              const note = manages && phone.shared ? t("staff.phoneShared") : viewer?.name ? t("menu.roleViewer") : null;
              // 89 takes the phone's own title and picks the heading itself, as the switch can change there.
              const staffPhone = { id: phone.id, title: ownTitle, lastSeenAt: phone.lastSeenAt, blocked: phone.blocked, shared: phone.shared, thisOne: phone.thisOne, signedInName: phone.signedIn?.name ?? "", signedInOwner: Boolean(phone.signedIn?.owner) };
              // L274: a shared phone shows no chevron until a salesperson has signed in on it. The row still opens
              // 89, the only place to switch sharing off or remove the phone.
              const sellerSignedIn = phone.users.some((user) => !user.owner);
              return <Row key={phone.id} title={title} line={line} note={note} tag={tag} label={[title, tag, line, note].filter(Boolean).join(", ")} onClick={manages ? () => open("StaffPhone", { staffPhone }) : undefined} chevron={!phone.shared || sellerSignedIn} />;
            })}
          </StaffList>
          )}</LimitedList>
        )}
      </>
    );
  }

  return (
    <StaffPage title={t("staff.title")} onBack={onBack}>
      {params.staffNotice && status === "ready" && <StaffNotice key={params.staffNotice} text={params.staffNotice} added={Boolean(params.staffAdded)} />}
      {content}
    </StaffPage>
  );
}

// Why the button of 84 (and of Add owner (view only)) cannot be pressed, where nothing else says it. The plan limit
// notice, offline, sending and a bad number already have their own words; an empty PIN box shows itself.
export function missingInForm({ name, phoneCheck, pin }) {
  if (isFullPin(pin) && name.trim() === "") return t("staff.needName");
  if (isFullPin(pin) && !phoneCheck.ready && !phoneCheck.showError) return t("staff.needPhone");
  return name.trim() !== "" && phoneCheck.ready && pin !== "" && !isFullPin(pin) ? t("staff.needTempPin") : "";
}

// Reset PIN of 83 and of the page of an owner who may only look: the same field and check as 84, a dialog on wide.
// Offline it still opens and says why nothing can be sent.
export function ResetPinSheet({ name, online, busy, failed, pin, onPin, onSubmit, onClose }) {
  const wideDialog = useWideDialogs();
  const sheet = (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" autoComplete="off" noValidate>
      <CardTitle as="h2" id="staff-reset-title" className="break-words">{t("staff.resetPinAsk", { name })}</CardTitle>
      <PinField label={t("staff.tempPin")} value={pin} onChange={onPin} autoFocus disabled={busy} />
      {pin !== "" && !isFullPin(pin) && <FieldHint>{t("staff.needTempPin")}</FieldHint>}
      <p data-staff-reset-note="" className="text-[17px] font-body text-[#475569]">{t("staff.resetPinNote", { name })}</p>
      {(failed || !online) && <AuthNotice>{t("auth.offline")}</AuthNotice>}
      <DialogButtons>
        <PosPrimaryButton type="submit" data-staff-reset-confirm="" disabled={busy || !isFullPin(pin)} aria-busy={busy || undefined}>{busy ? t("staff.resettingPin") : t("staff.resetPin")}</PosPrimaryButton>
        <PosSecondaryButton type="button" onClick={onClose} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
      </DialogButtons>
    </form>
  );
  return wideDialog
    ? <WideDialog labelledBy="staff-reset-title" onClose={onClose}>{sheet}</WideDialog>
    : <section role="dialog" aria-labelledby="staff-reset-title" data-staff-reset-sheet="" className="flex flex-col gap-3 rounded-[18px] border border-edge bg-white p-4">{sheet}</section>;
}

// 84 Add a salesperson: Name, Phone number (the shop country's prefix, national digits), Temporary PIN
// (six digits; only in this screen's state, never in params, drafts or logs). Add salesperson is disabled
// until all three are valid and while offline. Done: back to 82, which asks the server again.
export function AddSalesperson({ onBack, onReturnTo }) {
  const online = useOnline();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [failure, setFailure] = useState(null);
  // The plan refusal's own line (not_in_plan, limit_reached with the plan's max_salespersons).
  const [planLine, setPlanLine] = useState("");
  useBackBlock(busy);
  const phoneCheck = useAuthPhone(phone);
  const ready = name.trim() !== "" && phoneCheck.ready && isFullPin(pin);
  // The plan limit notice: the plan is known to be full, or the server just said so (limit_reached).
  const max = limit("max_salespersons");
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (max === null || !online) return undefined;
    let active = true;
    countSalespersons().then((next) => { if (active) setCount(next); }, (error) => console.warn("The salespersons could not be counted.", error?.message));
    return () => { active = false; };
  }, [max, online]);
  const reached = failure === "limit" || (max !== null && count >= max);

  async function submit(event) {
    event.preventDefault();
    if (!ready || !online || reached || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    const cleanName = name.trim();
    try {
      await addStaff(getShopState().shopId, { name: cleanName, phone, tempPin: pin });
      setPin("");
      onReturnTo("StaffAndDevices", { staffNotice: t("staff.added", { name: displayName(cleanName) }), staffAdded: true });
    } catch (error) {
      console.warn("Could not add the salesperson.", error?.message);
      const kind = addStaffFailure(error);
      setPlanLine(kind === "plan" ? await planRefusalLine(error, "max_salespersons") : "");
      setFailure(planRefusalOf(error) === "limitReached" ? "limit" : kind);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const offline = !online;
  const unreachable = online && failure === "offline";
  const reason = online && !busy && !reached ? missingInForm({ name, phoneCheck, pin }) : "";
  return (
    <StaffPage title={t("staff.addTitle")} onBack={onBack} busy={busy}>
      {reached && <PlanLimitNotice line={failure === "limit" ? planLine : planLimitLine("max_salespersons", max)} />}
      <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-4" noValidate>
        <fieldset data-plan-fields="" disabled={reached} className={`flex min-w-0 flex-col gap-4${reached ? " opacity-50" : ""}`}>
          <AuthTextField label={t("staff.name")} value={name} onChange={setName} fieldType="personName" inputProps={{ maxLength: 100 }} />
          <div className="flex flex-col gap-1.5">
            <AuthPhoneField label={t("staff.phoneNumber")} value={phone} onChange={(value) => { setPhone(value); if (failure === "phoneInUse") setFailure(null); }} check={phoneCheck} errorId={failure === "phoneInUse" ? "staff-phone-in-use" : undefined} />
            {failure === "phoneInUse" && <AuthErrorLine id="staff-phone-in-use">{t("staff.phoneInUse")}</AuthErrorLine>}
          </div>
          <PinField label={t("staff.tempPin")} value={pin} onChange={setPin} />
        </fieldset>
        <p data-staff-note="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{t("staff.addNote")}</p>
        {offline && <StaffLine>{t("staff.addOffline")}</StaffLine>}
        {unreachable && <ServerUnreachable />}
        {failure === "busy" && <StaffLine role="alert">{t("auth.busy")}</StaffLine>}
        {failure === "failed" && <AuthErrorLine id="staff-add-failed">{t("staff.addFailed")}</AuthErrorLine>}
        {failure === "plan" && planLine && <StaffLine>{planLine}</StaffLine>}
        {reason && <FieldHint>{reason}</FieldHint>}
        <PosActionBar>
          <PosPrimaryButton type="submit" disabled={!ready || !online || busy || reached} aria-describedby={reached ? PLAN_LIMIT_NOTICE_ID : undefined}>
            {busy ? t("staff.adding") : t("staff.addButton")}
          </PosPrimaryButton>
        </PosActionBar>
      </form>
    </StaffPage>
  );
}

// 83 Salesperson: Role, Phone number, Shop, Phone (last seen), the grey note, Move to another shop (only
// for an owner with two or more shops: a list of the owner's other shops, then a question), Reset PIN (a
// sheet with a temporary PIN) and Remove {name} (red outlined: the one allowed red, for a destructive
// action), which asks first. Moved or removed: back to 82, which asks the server again.
export function StaffMember({ params = {}, onBack, onReturnTo, move = moveStaff, resetPin = resetStaffPin }) {
  const online = useOnline();
  const wide = useWide();
  const wideDialog = useWideDialogs();
  const { canSwitch, shops } = useOwnerShops();
  const person = params.staffMember ?? null;
  const [asking, setAsking] = useState(false);
  // Move to another shop: null, "pick" (the other shops) or the shop chosen (the question).
  const [moving, setMoving] = useState(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [failure, setFailure] = useState(null);
  const [moveFailure, setMoveFailure] = useState(null);
  // Reset PIN: the temporary PIN is only in this screen's state, never in params, drafts or logs, and is
  // emptied when the sheet closes and after a refusal (it is typed again). Nobody but someone who manages staff sees the button.
  const managesStaff = useCan("manage_staff");
  const [resetting, setResetting] = useState(false);
  const [tempPin, setTempPin] = useState("");
  const [resetFailed, setResetFailed] = useState(false);
  // What Try again repeats after a request got no answer.
  const retryRef = useRef(null);
  useBackBlock(busy);
  // The phone's Back closes the question that is open (its Cancel), and the salesperson stays.
  useBackHandler(Boolean(moving), () => setMoving(null));
  useBackHandler(resetting, () => closeReset());
  useBackHandler(asking, () => setAsking(false));
  if (!person) return <StaffPage title={t("staff.memberTitle")} onBack={onBack} columns><StaffLine>{t("staff.loadFailed")}</StaffLine></StaffPage>;
  const name = displayName(person.name);
  const device = latestDevice(person);
  const openShopId = getShopState().shopId;
  const otherShops = shops.filter((shop) => shop.id !== openShopId);
  const shopLabel = (shop) => shop.name || t("app.defaultShopName");

  async function moveTo(shop) {
    if (!online || busyRef.current) return;
    retryRef.current = () => void moveTo(shop);
    busyRef.current = true;
    setBusy(true);
    setMoveFailure(null);
    try {
      await move(openShopId, person.userId, shop.id);
      onReturnTo("StaffAndDevices", { staffNotice: t("staff.moved", { name, shop: shopLabel(shop) }), staffAdded: false });
    } catch (error) {
      console.warn("Could not move the salesperson.", error?.message);
      setMoving(null);
      setMoveFailure(removeStaffFailure(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function remove() {
    if (!online || busyRef.current) return;
    retryRef.current = () => void remove();
    busyRef.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await removeStaff(getShopState().shopId, person.userId);
      onReturnTo("StaffAndDevices", { staffNotice: t("staff.removed", { name }), staffAdded: false });
    } catch (error) {
      console.warn("Could not remove the salesperson.", error?.message);
      setAsking(false);
      setFailure(removeStaffFailure(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function closeReset() {
    if (busyRef.current) return;
    setTempPin("");
    setResetFailed(false);
    setResetting(false);
  }

  async function submitReset(event) {
    event.preventDefault();
    if (!isFullPin(tempPin) || !online || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setResetFailed(false);
    try {
      await resetPin(openShopId, person.userId, { tempPin });
      setTempPin("");
      setResetting(false);
    } catch (error) {
      console.warn("Could not reset the salesperson's PIN.", error?.message);
      setTempPin("");
      setResetFailed(true);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const details = [
    [t("staff.roleLabel"), t("staff.salesperson")],
    [t("staff.phoneNumber"), formatPhoneForDisplay(person.phone)],
    [t("staff.shop"), currentShopName() || t("app.defaultShopName")],
    [t("staff.phone"), device ? t("staff.sharedPhoneSeen", { title: params.staffPhoneShared ? t("staff.sharedPhoneName") : t("staff.phoneOf", { name }), seen: phoneSeenText(device) }) : t("staff.neverSeen")]
  ];
  const ask = (
    <>
      <CardTitle as="h2" id="staff-remove-title" className="break-words">{t("staff.removeAsk", { name })}</CardTitle>
      {/* The wide dialog covers the page's offline line, so it says why Remove is disabled itself. */}
      {wideDialog && !online && <FieldHint>{t("staff.removeOffline", { name })}</FieldHint>}
      <DialogButtons>
        <PosSecondaryButton type="button" tone="danger" data-staff-remove-confirm="" onClick={() => void remove()} disabled={busy || !online}>{busy ? t("staff.removing") : t("staff.removeConfirm")}</PosSecondaryButton>
        <PosSecondaryButton type="button" autoFocus onClick={() => setAsking(false)} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
      </DialogButtons>
    </>
  );
  // The move sheet: first the owner's other shops, then the question for the one chosen.
  const moveSheet = moving === "pick" ? (
    <>
      <CardTitle as="h2" id="staff-move-title" className="break-words">{t("staff.moveTitle", { name })}</CardTitle>
      <div className="flex flex-col gap-2">
        {otherShops.map((shop) => (
          <button key={shop.id} type="button" data-staff-move-shop={shop.id} onClick={() => setMoving(shop)} className="flex min-h-16 w-full items-center gap-3 rounded-2xl border border-edge bg-white px-[17px] py-[9px] text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
            <span className="min-w-0 flex-1">
              <span className="block break-words text-[17px] font-name text-[#0F172A]">{shopLabel(shop)}</span>            </span>
            <ChevronRight size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
          </button>
        ))}
      </div>
      <PosSecondaryButton type="button" autoFocus onClick={() => setMoving(null)}>{t("staff.cancel")}</PosSecondaryButton>
    </>
  ) : moving ? (
    <>
      <CardTitle as="h2" id="staff-move-title" className="break-words">{t("staff.moveAsk", { name, shop: shopLabel(moving) })}</CardTitle>
      {wideDialog && !online && <FieldHint>{t("staff.moveOffline", { name })}</FieldHint>}
      <DialogButtons>
        <PosPrimaryButton type="button" data-staff-move-confirm="" onClick={() => void moveTo(moving)} disabled={busy || !online}>{busy ? t("staff.moving") : t("staff.moveConfirm")}</PosPrimaryButton>
        <PosSecondaryButton type="button" autoFocus onClick={() => setMoving(null)} disabled={busy}>{t("staff.cancel")}</PosSecondaryButton>
      </DialogButtons>
    </>
  ) : null;
  const offline = !online;
  const moveOffline =!online && canSwitch && otherShops.length > 0;
  const unreachable = online && (failure === "offline" || moveFailure === "offline");
  const tryAgain = () => retryRef.current?.();
  return (
    <StaffPage title={name} onBack={onBack} busy={busy} columns>
      <StaffColumns>
      <dl data-staff-details="" className={`divide-y divide-edge-soft overflow-hidden ${SETTINGS_CARD}`}>
        {details.map(([label, value]) => (
          <div key={label} className={`flex min-h-16 flex-col justify-center ${wide ? "px-5 py-3" : "px-4 py-3"}`}>
            <dt className="text-[17px] font-body text-[#475569]">{label}</dt>
            <dd className="min-w-0 break-words text-[17px] font-name text-[#0F172A]">{value}</dd>
          </div>
        ))}
      </dl>
      <StaffCard>
      <p data-staff-note="" className={`${SOFT_TILE} px-5 py-4 text-[17px] font-body text-[#475569]`}>{t("staff.memberNote", { name })}</p>
      {moveOffline && <StaffLine>{t("staff.moveOffline", { name })}</StaffLine>}
      {unreachable && <ServerUnreachable onTryAgain={tryAgain} disabled={busy} />}
      {moveFailure === "failed" && <AuthErrorLine id="staff-move-failed">{t("staff.moveFailed", { name })}</AuthErrorLine>}
      {canSwitch && otherShops.length > 0 && (!moving || wideDialog) && (
        <PosSecondaryButton type="button" data-staff-move="" onClick={() => { setMoveFailure(null); setMoving("pick"); }} disabled={!online || busy} className={wide ? "w-full max-w-[240px]" : "w-full"}>
          {t("staff.move")}
        </PosSecondaryButton>
      )}
      {moveSheet && (wideDialog ? (
        <WideDialog labelledBy="staff-move-title" onClose={() => { if (!busy) setMoving(null); }}>
          <div className="flex flex-col gap-3">{moveSheet}</div>
        </WideDialog>
      ) : (
        <section role="dialog" aria-labelledby="staff-move-title" data-staff-move-sheet="" className="flex flex-col gap-3 rounded-[18px] border border-edge bg-white p-4">{moveSheet}</section>
      ))}
      {managesStaff && (!resetting || wideDialog) && (
        <PosSecondaryButton type="button" data-staff-reset="" onClick={() => setResetting(true)} disabled={busy} className={wide ? "w-full max-w-[240px]" : "w-full"}>
          {t("staff.resetPin")}
        </PosSecondaryButton>
      )}
      {managesStaff && resetting && (
        <ResetPinSheet name={name} online={online} busy={busy} failed={resetFailed} pin={tempPin} onPin={(value) => { setTempPin(value); setResetFailed(false); }} onSubmit={(event) => void submitReset(event)} onClose={closeReset} />
      )}
      {offline && <StaffLine>{t("staff.removeOffline", { name })}</StaffLine>}
      {failure === "failed" && <AuthErrorLine id="staff-remove-failed">{t("staff.removeFailed", { name })}</AuthErrorLine>}
      {(!asking || wideDialog) && (
        <PosSecondaryButton type="button" tone="danger" data-staff-remove="" onClick={() => setAsking(true)} disabled={!online} className={wide ? "w-full max-w-[240px]" : "w-full"}>
          {t("staff.remove", { name })}
        </PosSecondaryButton>
      )}
      {asking && (wideDialog ? (
        <WideDialog labelledBy="staff-remove-title" onClose={() => { if (!busy) setAsking(false); }}>
          <div className="flex flex-col gap-3">{ask}</div>
        </WideDialog>
      ) : (
        <section role="alertdialog" aria-labelledby="staff-remove-title" className="flex flex-col gap-3 rounded-[18px] border border-edge bg-white p-4">{ask}</section>
      ))}
      </StaffCard>
      </StaffColumns>
    </StaffPage>
  );
}
