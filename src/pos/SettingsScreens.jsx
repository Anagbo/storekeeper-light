import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronRight, Cloud, CreditCard, Database, Home, LogIn, Smartphone, Store, Users } from "lucide-react";
import { getPreference, setPreference } from "../db/preferences.js";
import { getShopRecord, saveShopName as saveShopRecordName, SHOP_ADDRESS_MAX, SHOP_PHONE_MAX, updateShopFields } from "../db/shops.js";
import { signatureThresholdOf } from "../config/features.js";
import { useRequireItemsSwitch } from "./useRequireItems.js";
import { versionLine } from "../appVersion.js";
import { displayName } from "../lib/displayName.js";
import { formatDate } from "../lib/formatDate.js";
import { formatPhoneForDisplay } from "../lib/phoneNumber.js";
import { PhoneInput, TextInput } from "./fields.jsx";
import { posText as t } from "./i18n.js";
import { getMerchantMomoSettings } from "./momoConfig.js";
import { SHOW_PROFIT_PREFERENCE } from "./myMoneyReport.js";
import { PosActionBar, PosPage, PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";
import { CardTitle, ScreenHeader, SectionHeading } from "./ScreenHeader.jsx";
import { LockPinSettings } from "./LockPinSettings.jsx";
import SignOutDialog from "./SignOutDialog.jsx";
import { useShopConnection } from "../sync/connection.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useCan, useIsOwner, useIsViewer } from "../sync/role.js";
import { useOwnerShops } from "../sync/ownerShops.js";
import { NewRecoveryCodeAsk } from "./ConnectShop.jsx";
import { fieldErrorProps, useFormErrors } from "./formErrors.js";
import { PaymentSettings } from "./MoMoSettings.jsx";
import { MyPlan } from "./PlanScreens.jsx";
import AddShop from "./AddShop.jsx";
import BackupRestore from "./BackupRestore.jsx";
import { StaffAndDevices } from "./StaffScreens.jsx";
import { AddViewer, ViewerMember } from "./ViewerMember.jsx";
import ColoursRow from "./ColoursRow.jsx";
import ExcelLookRow from "./ExcelLookRow.jsx";
import ReturnsRows from "./ReturnsRows.jsx";
import { useReturnsSettings } from "./returns/useReturnsSettings.js";
import SellChoiceRow from "./SellChoiceRow.jsx";
import SignatureAmountRow from "./SignatureAmountRow.jsx";
import { PricesRow } from "./PriceLevelScreens.jsx";
import { readSellChoice } from "./sellOpening.js";
import { useShopPaletteKey } from "./ShopPalette.jsx";
import { useExportLook } from "./useExportLook.js";
import SwitchRow from "./SwitchRow.jsx";
import { FieldHint } from "./AuthForm.jsx";
import { SETTINGS_CARD, SettingsPane, SettingsPaneContext } from "./SettingsPane.jsx";

// rules_global.receipt_identity: an optional shop detail, trimmed, at most `max` characters; empty is null
// (as the server stores a blank one).
function cleanShopDetail(value, max) {
  const clean = Array.from(String(value ?? "").trim()).slice(0, max).join("").trim();
  return clean || null;
}

function shopDetailsOf(record) {
  const text = (value) => (typeof value === "string" ? value.trim() : "");
  return { address: text(record?.address), phone: text(record?.phone) };
}

function SettingsGroup({ id, title, children }) {
  return (
    <section aria-labelledby={id}>
      <SectionHeading id={id}>{title}</SectionHeading>
      <div className={`divide-y divide-edge-soft overflow-hidden ${SETTINGS_CARD}`}>{children}</div>
    </section>
  );
}

// A row that opens another screen: a small green icon, the title, an optional line under it, and a chevron.
// `action` (Connect my shop, Sign in): the title is an action, so it takes the button weight; other rows
// name what they open and keep the name weight.
function LinkRow({ id, icon: Icon, title, detail, tag, onClick, action = false }) {
  return (
    <button type="button" onClick={onClick} aria-labelledby={`${id}-title`} aria-describedby={detail ? `${id}-detail` : undefined} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring">
      {Icon && <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-light-icon text-on-light-alt"><Icon size={22} aria-hidden="true" /></span>}
      <span className="min-w-0 flex-1">
        <span id={`${id}-title`} className={`block text-lg ${action ? "font-button" : "font-name"}`}>{title}</span>
        {detail && <span id={`${id}-detail`} className="block text-helper text-slate-700">{detail}</span>}
      </span>
      {tag}
      <ChevronRight data-row-arrow="" size={22} aria-hidden="true" className="shrink-0 text-[#475569]" />
    </button>
  );
}

// Wide D13: one section row in the list, a 60px+ button with the phone row's icon, the title, its status
// line (one line) and the Active tag on My plan. The selected one is marked (aria-current).
function SectionRow({ id, icon: Icon, title, detail, tag, current, onClick }) {
  return (
    <button
      type="button"
      data-settings-row={id}
      aria-current={current ? "true" : undefined}
      aria-labelledby={`settings-row-${id}-title`}
      aria-describedby={`settings-row-${id}-detail`}
      onClick={onClick}
      className={`flex min-h-[60px] w-full shrink-0 items-center gap-3 rounded-2xl px-3.5 py-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${current ? "border-2 border-primary bg-light-row" : "border border-edge bg-white hover:bg-light-page"}`}
    >
      <Icon size={24} strokeWidth={2.2} aria-hidden="true" className="shrink-0 text-primary-alt" />
      <span className="min-w-0 flex-1">
        <span id={`settings-row-${id}-title`} className="block truncate text-[18px] font-name text-[#0F172A]">{title}</span>
        <span id={`settings-row-${id}-detail`} data-settings-row-detail="" className="block break-words text-helper text-slate-700">{detail}</span>
      </span>
      {tag}
    </button>
  );
}

// Wiring 47 (sign-in mock, 30 Nov 2026), in the Shop group on the phone and the Shop pane on wide:
// not connected, Connect my shop (75) and Sign in (74); connected and signed in, Signed in as {name} with
// Sign out and (owner) New recovery code, which asks for the PIN, then opens 76; connected but signed
// out, Sign in (74). connection: useShopConnection, read by the page.
function AccountRows({ connection, onNavigate, wide = false }) {
  const { connected, auth } = connection;
  const owner = useIsOwner();
  const viewer = useIsViewer();
  const locked = useIsLocked();
  const [asking, setAsking] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const accountButtonWidth = wide ? "min-w-0 max-w-60 flex-1" : "min-h-12 w-full";
  const accountRef = useRef(null);
  const wasAsking = useRef(false);
  // Cancel and Escape put the focus back on the button that opened the PIN prompt.
  useEffect(() => {
    if (wasAsking.current && !asking) accountRef.current?.querySelector("[data-new-code-opener]")?.focus();
    wasAsking.current = asking;
  }, [asking]);
  if (connected === null) return null;
  function signedOut() {
    setSigningOut(false);
    setAsking(false);
  }
  const pad = wide ? "py-2" : "px-4 py-3";
  // A salesperson reads their name and role, never the phone number (without a name: the role alone).
  // Locked (rules_global.owner_lock point 4): the name only, or the role word Owner; no phone number, no
  // Sign out and no New recovery code.
  // The owner who may only look: the same, with his own role word (rules_global.view_only_owner point 10).
  const viewerLine = [auth.name && t("settings.signedInAs", { name: displayName(auth.name) }), t("menu.roleViewer")].filter(Boolean).join(" · ");
  const signedInAs = owner && locked && !auth.name ? t("menu.roleOwner") : owner
    ? t("settings.signedInAs", { name: auth.name || formatPhoneForDisplay(auth.phone) })
    : auth.name ? t("settings.signedInAsSalesperson", { name: displayName(auth.name) }) : t("settings.signedInSalesperson");
  if (connected && auth.state === "signedIn") {
    return (
      <div ref={accountRef} data-settings-account="" className={`flex flex-col gap-3 ${pad}`}>
        {/* The owner's name is the main text; the phone number sits under it in the helper style
            (text-helper, #475569), in the shop country's local form (formatPhoneForDisplay). Without a kept name (a
            sign-in on a new phone: the sign-in reply has no name) the number is the main text. */}
        <div className="min-w-0">
          <p id="settings-signed-in" className={`min-w-0 break-words font-name text-[#0F172A] ${wide ? "text-[19px]" : "text-lg"}`}>{viewer ? viewerLine : signedInAs}</p>
          {owner && !locked && auth.name && auth.phone && <p data-settings-phone="" className="min-w-0 break-words text-helper font-body text-[#475569]">{formatPhoneForDisplay(auth.phone)}</p>}
        </div>
        {!locked && <div className={wide ? "flex flex-wrap gap-2" : "flex flex-col gap-2"}>
          <PosSecondaryButton type="button" aria-haspopup="dialog" onClick={() => setSigningOut(true)} className={accountButtonWidth}>{t("settings.signOut")}</PosSecondaryButton>
          {owner && !asking && (
            <PosSecondaryButton type="button" data-new-code-opener="" onClick={() => setAsking(true)} className={accountButtonWidth}>{t("auth.newRecoveryCode")}</PosSecondaryButton>
          )}
        </div>}
        {/* rules_global.owner_lock point 3: Change and Remove lock PIN, for an unlocked owner with a lock PIN. */}
        <LockPinSettings auth={auth} wide={wide} buttonClass={accountButtonWidth} />
        {asking && !locked && <NewRecoveryCodeAsk wide={wide} onCancel={() => setAsking(false)} onNavigate={onNavigate} />}
        {signingOut && !locked && <SignOutDialog onStay={() => setSigningOut(false)} onSignedOut={signedOut} />}
      </div>
    );
  }
  return (
    <div data-settings-account="" className={wide ? "" : "divide-y divide-edge-soft"}>
      {!connected && <LinkRow action id="settings-connect" icon={Cloud} title={t("auth.connect")} onClick={() => onNavigate("ConnectShop")} />}
      <LinkRow action id="settings-sign-in" icon={LogIn} title={t("auth.signIn")} onClick={() => onNavigate("SignIn")} />
    </div>
  );
}

// The sections of the wide list; Staff and devices (82) and Add a shop (86) are panes too (rules_global.wide_v2 F).
const SECTIONS = ["shop", "momo", "plan", "backup", "staff", "add-shop"];
// Save (63, 71): green with no outline once something changes; the one disabled grey (#E2E8F0, text #64748B)
// while there is nothing to save (rules_global.visual_system, soft look run 3).
const SAVE_ON = "bg-primary-alt text-on-primary";
const SAVE_OFF = "cursor-not-allowed bg-[#E2E8F0] text-[#64748B]";

export function SettingsProfitTools({
  staffPage,
  onReturnTo,
  shopName,
  savedShopName,
  onShopNameChange,
  onBack,
  onOpenBackup,
  onOpenMomoSettings,
  onOpenPlan,
  onNavigate,
  params = {},
  onUpdateParams,
  layoutMode = "phone",
  subscriptionEnabled = false,
  hasActiveSubscription = false,
  subscriptionExpiry = "",
  trialActive = false,
  trialExpiry = ""
}) {
  const wide = layoutMode !== "phone";
  // Shop name, profit switch, MoMo, plan and backup are change_shop_settings.
  const changesSettings = useCan("change_shop_settings");
  const managesStaff = useCan("manage_staff");
  // The profit switch is also view_profit: a plan without profit (Free) has no Preferences group at all.
  const seesProfit = useCan("view_profit");
  const owner = useIsOwner();
  const managesPriceLevels = useCan("manage_price_levels");
  // What the rows show, read here and not in the rows: the page waits for all of it at once (see `ready`).
  const connection = useShopConnection();
  const requireItems = useRequireItemsSwitch();
  const returnsSettings = useReturnsSettings();
  const sellChoice = useLiveQuery(readSellChoice, []);
  const paletteKey = useShopPaletteKey();
  const exportLook = useExportLook();
  // The amount from which a credit asks for a signature (the last row of Preferences), as the credit save reads it.
  const signatureAmount = useLiveQuery(async () => signatureThresholdOf(await getShopRecord()), []);
  // Wiring 47: every signed-in owner gets Add a shop (86), with one shop or several (manage_shops).
  const { canAdd, read: shopsRead } = useOwnerShops();
  // The name that was really saved. With none saved it is empty and the field shows My shop as a grey
  // placeholder. A caller that only passes shopName (the name in the header) starts with that name.
  const startingName = savedShopName ?? shopName;
  const [savedName, setSavedName] = useState(startingName);
  // draft_survives_trip_away: an unsaved Shop name is also kept in the route params (shopNameDraft), so
  // 63, 64 or 71 and Back show it again with Save still green. Save, Home or a tab drop it.
  const [draft, setDraft] = useState(params.shopNameDraft ?? startingName);
  const shownStartingName = useRef(startingName);
  // rules_global.receipt_identity: Shop address and Shop phone number (optional, owner only), saved with
  // the name by the one Save; their drafts survive a trip away like the name's.
  const [savedDetails, setSavedDetails] = useState({ address: "", phone: "" });
  const [addressDraft, setAddressDraft] = useState(params.shopAddressDraft ?? null);
  const [phoneDraft, setPhoneDraft] = useState(params.shopPhoneDraft ?? null);
  const address = addressDraft ?? savedDetails.address;
  const shopPhone = phoneDraft ?? savedDetails.phone;
  // One switch hides the Estimated profit card on My money (33). It is on by default. null until the saved value is
  // read, or when it could not be: the row is not drawn then, so a switch saved as off is never drawn on.
  const [showProfit, setShowProfit] = useState(null);
  // The profit switch, the MoMo number and the shop details have answered (or could not).
  const [storedRead, setStoredRead] = useState(false);
  const [momoSetUp, setMomoSetUp] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  // rules_global.disabled_control_reason: the helper line keeps saying what the switch does; with no item in
  // the shop the reason “Add items first.” is its own line under the row, tied with aria-describedby.
  const requireItemsRow = owner && requireItems && (
    <div>
      <SwitchRow wide={wide} id="settings-require-items"
        label={t("settings.requireItems")} helper={t("settings.requireItemsHelp")}
        describedBy={requireItems.hasItems ? undefined : "settings-require-items-why"}
        checked={requireItems.on} disabled={!requireItems.hasItems} onChange={(event) => {
          setError("");
          return updateShopFields({ requireItems: event.target.checked }).catch(() => setError(t("settings.saveFailed")));
        }} />
      {!requireItems.hasItems && <div className={wide ? "pb-2" : "px-4 pb-3"}><FieldHint id="settings-require-items-why">{t("settings.addItemsFirst")}</FieldHint></div>}
    </div>
  );
  // rules_global.form_errors: shown after Save with an empty name, gone at the first letter.
  const shopNameErrors = useFormErrors([["shopName", draft.trim() ? "" : t("settings.shopNameRequired")]]);

  // A new saved name (from the header, or Save) resets the field; mounting again does not.
  useEffect(() => {
    if (shownStartingName.current === startingName) return;
    shownStartingName.current = startingName;
    setSavedName(startingName);
    setDraft(startingName);
  }, [startingName]);
  useEffect(() => {
    let active = true;
    Promise.all([
      getPreference(SHOW_PROFIT_PREFERENCE, true)
        .then((value) => { if (active) setShowProfit(value !== false); })
        .catch((loadError) => console.error("Could not load the profit setting.", loadError)),
      loadMomoSetUp(() => active),
      getShopRecord()
        .then((record) => { if (active) setSavedDetails(shopDetailsOf(record)); })
        .catch((loadError) => console.error("Could not load the shop details.", loadError))
    ]).then(() => { if (active) setStoredRead(true); });
    return () => { active = false; };
  }, []);
  // rules_global.receipt_identity SAVED MESSAGE: the line under Save is brought into view when it
  // appears, so the phone keyboard or the screen edge does not hide it.
  const savedLine = useRef(null);
  useEffect(() => {
    if (saved) savedLine.current?.scrollIntoView?.({ block: "nearest" });
  }, [saved]);
  function loadMomoSetUp(stillActive = () => true) {
    return getMerchantMomoSettings()
      .then((settings) => { if (stillActive()) setMomoSetUp(Boolean(settings.number)); })
      .catch((loadError) => console.error("Could not load the MoMo settings.", loadError));
  }

  async function changeShowProfit(checked) {
    setShowProfit(checked);
    setError("");
    try {
      await setPreference(SHOW_PROFIT_PREFERENCE, checked);
    } catch (saveError) {
      console.error("Could not save the profit setting.", saveError);
      setShowProfit(!checked);
      setError(t("settings.saveFailed"));
    }
  }

  async function saveShopName(event) {
    event.preventDefault();
    const cleanName = draft.trim();
    setError("");
    if (!shopNameErrors.check()) return;
    const details = { address: cleanShopDetail(address, SHOP_ADDRESS_MAX), phone: cleanShopDetail(shopPhone, SHOP_PHONE_MAX) };
    try {
      // 1G-1: the shop record (src/db/shops.js), not localStorage. One save, one shop change.
      await saveShopRecordName(cleanName, { details });
      onShopNameChange(cleanName);
      setSavedName(cleanName);
      setDraft(cleanName);
      setSavedDetails(shopDetailsOf(details));
      setAddressDraft(null);
      setPhoneDraft(null);
      onUpdateParams?.({ shopNameDraft: undefined, shopAddressDraft: undefined, shopPhoneDraft: undefined });
      setError("");
      setSaved(true);
    } catch (saveError) {
      console.error("Could not save the shop name.", saveError);
      setError(t("settings.saveFailed"));
    }
  }

  const detailsChanged = address.trim() !== savedDetails.address || shopPhone.trim() !== savedDetails.phone;
  // Save is grey only while nothing changed (as before). A cleared name with a changed detail can be
  // pressed and shows the existing “Enter a shop name before saving.” (rules_global.form_errors).
  const nameChanged = (draft.trim() !== "" && draft.trim() !== savedName.trim()) || detailsChanged;
  // Rule on 47 (field_placeholders exception): while no name was saved, the field's grey placeholder is
  // the default "My shop", never an example that contradicts the header.
  const shopNamePlaceholder = savedName.trim() ? undefined : "settingsShopName";
  const planUntil = formatDate(subscriptionExpiry);
  const planDetail = hasActiveSubscription
    ? (planUntil ? t("settings.planActiveUntil", { date: planUntil }) : t("settings.planActiveTag"))
    : trialActive && formatDate(trialExpiry)
      ? t("settings.planTrialUntil", { date: formatDate(trialExpiry) })
      : t("settings.planNotActive");
  function changeDraft(value) {
    setDraft(value);
    onUpdateParams?.({ shopNameDraft: value });
    setSaved(false);
  }
  function changeAddress(value) {
    setAddressDraft(value);
    onUpdateParams?.({ shopAddressDraft: value });
    setSaved(false);
  }
  function changeShopPhone(value) {
    setPhoneDraft(value);
    onUpdateParams?.({ shopPhoneDraft: value });
    setSaved(false);
  }
  // sweep_30b point 25: one wait for the whole page. Its title is drawn at once and every row in one go when each
  // answer it shows is read, so no row comes late and moves the ones under it.
  const ready = connection.read && (!changesSettings || (storedRead && shopsRead && sellChoice
    && (!owner || (requireItems && returnsSettings && signatureAmount !== undefined && (!connection.shopId || (paletteKey && exportLook))))));

  // The two optional fields and their helper, the same on phone and wide (labels and names kept).
  const labelClass = wide ? "block text-[17px] font-name" : "mb-1 block text-[17px] font-name";
  const fieldClass = wide ? "h-14 w-full rounded-xl border border-slate-500 px-3 text-lg" : "h-12 w-full rounded-xl border border-slate-500 px-3 text-lg placeholder:text-slate-500";
  const shopDetailFields = (
    <>
      <label className="block min-w-0">
        <span className={labelClass}>{t("settings.shopAddress")}</span>
        <TextInput fieldType="freeText" placeholderException="shopAddress" id="settings-shop-address" maxLength={SHOP_ADDRESS_MAX} value={address} onChange={(event) => changeAddress(event.target.value)} aria-describedby="settings-shop-details-helper" className={fieldClass} />
      </label>
      <label className="block min-w-0">
        <span className={labelClass}>{t("settings.shopPhone")}</span>
        <PhoneInput id="settings-shop-phone" maxLength={SHOP_PHONE_MAX} value={shopPhone} onChange={(event) => changeShopPhone(event.target.value)} aria-describedby="settings-shop-details-helper" className={`${fieldClass} placeholder:text-slate-500`} />
      </label>
      <p id="settings-shop-details-helper" data-shop-details-helper="" className="text-helper font-body text-[#475569]">{t("settings.shopDetailsHelper")}</p>
    </>
  );
  // “Shop details saved.” directly under Save, inside the Shop card, after a save of name, address or
  // phone; gone at the next edit of any of the three (rules_global.receipt_identity SAVED MESSAGE).
  const shopSavedLine = saved && (
    <p ref={savedLine} id="settings-shop-saved" role="status" className="self-end text-right text-[17px] font-button text-status-green-900">{t("settings.shopDetailsSaved")}</p>
  );

  // Which build is running, for the merchant, the owner and support, for everyone who sees 47: the last line of
  // the page, or on wide the foot of the section list, where it takes no height from the pane. Text to read or
  // copy, not a control, so no can() asks for it.
  const versionText = (place) => <p data-app-version="" className={`shrink-0 ${place} text-helper font-body text-[#475569]`}>{versionLine()}</p>;
  const appVersionLine = versionText("text-center");

  if (!ready) {
    return (
      <PosPage wide={wide} rail={layoutMode === "rail"} className={`flex flex-col ${wide ? "gap-5" : "gap-3"}`}>
        <ScreenHeader wide={wide} title={t("settings.title")} onBack={onBack} />
      </PosPage>
    );
  }

  // Without change_shop_settings (a salesperson): only sign-in and sign-out; no shop name, profit, MoMo,
  // plan or backup.
  if (!changesSettings) {
    return wide ? (
      <PosPage wide rail={layoutMode === "rail"} className="flex flex-col gap-5">
        <ScreenHeader wide title={t("settings.title")} onBack={onBack} />
        <div className="mx-auto w-full max-w-[640px]">
          <SettingsPaneContext.Provider value={layoutMode}>
            <SettingsPane id="shop" title={t("settings.groupAccount")}><AccountRows connection={connection} wide onNavigate={onNavigate} /></SettingsPane>
          </SettingsPaneContext.Provider>
        </div>
        {appVersionLine}
      </PosPage>
    ) : (
      <PosPage className="flex flex-col gap-3">
        <ScreenHeader title={t("settings.title")} onBack={onBack} />
        <SettingsGroup id="settings-shop" title={t("settings.groupAccount")}><AccountRows connection={connection} onNavigate={onNavigate} /></SettingsGroup>
        {/* rules_global.settings_spacing: 24px above Done (the page's 12px gap and 12px more) and below it. */}
        <PosPrimaryButton type="button" data-settings-done="" onClick={onBack} className="mt-3 mb-3">{t("credit.done")}</PosPrimaryButton>
        {appVersionLine}
      </PosPage>
    );
  }

  if (wide) {
    // Wide D13 (wide_layout.screens["47 Settings"]): list with detail on this route. The selected section
    // is this route's own param (settingsSection), changed by replacing the entry, so the drafts kept in
    // the same params (shopNameDraft, momoSettingsDraft) survive switching sections. No Done.
    const may = { plan: subscriptionEnabled, staff: managesStaff, "add-shop": canAdd };
    const sections = SECTIONS.filter((id) => may[id] !== false);
    // staffPage: adding an owner who may only look, or his page: a route of its own on top of this one, drawn in the pane
    // of Staff and devices. A row of the list goes back to this route, with that section.
    const section = staffPage ? "staff" : sections.includes(params.settingsSection) ? params.settingsSection : "shop";
    // The notice 84, 83 or 89 came back to 82 with is shown once: another section drops it.
    const select = (id) => { if (staffPage) onReturnTo("SettingsProfitTools", { settingsSection: id }); else if (id !== section) onUpdateParams?.({ settingsSection: id, ...(params.staffNotice && { staffNotice: undefined, staffAdded: undefined }) }); };
    const rail = layoutMode === "rail";
    const rows = {
      shop: { icon: Home, title: t("settings.groupShop"), detail: t(seesProfit || owner ? "settings.shopDetail" : "settings.shopDetailNameOnly") },
      momo: { icon: Smartphone, title: t("settings.momoPayments"), detail: momoSetUp ? t("settings.momoSetUp") : t("settings.momoNotSetUp") },
      plan: { icon: CreditCard, title: t("settings.myPlan"), detail: planDetail, tag: hasActiveSubscription && <span data-status-tag="plan-active" className="shrink-0 rounded-lg border border-status-green-900 bg-status-green-100 px-2 text-[17px] font-button text-status-green-950">{t("settings.planActiveTag")}</span> },
      backup: { icon: Database, title: t("settings.backup"), detail: t("settings.backupDetail") },
      staff: { icon: Users, title: t("settings.staff"), detail: t("settings.staffDetail") },
      "add-shop": { icon: Store, title: t("settings.addShop"), detail: t("settings.addShopDetail") }
    };
    const pane = section === "momo" ? (
      <PaymentSettings params={params} onBack={() => {}} onNavigate={onNavigate} onUpdateParams={onUpdateParams} onPaneSaved={() => loadMomoSetUp()} />
    ) : section === "plan" ? (
      <MyPlan expiry={subscriptionExpiry} onNavigate={onNavigate} subscriptionExpiry={subscriptionExpiry} trialActive={trialActive} trialExpiry={trialExpiry} />
    ) : section === "backup" ? (
      <BackupRestore />
    ) : staffPage === "AddViewer" ? (
      <AddViewer onReturnTo={onReturnTo} />
    ) : staffPage ? (
      <ViewerMember key={params.viewer?.id} params={params} onReturnTo={onReturnTo} onUpdateParams={onUpdateParams} />
    ) : section === "staff" ? (
      <StaffAndDevices params={params} onNavigate={onNavigate} onUpdateParams={onUpdateParams} />
    ) : section === "add-shop" ? (
      <AddShop />
    ) : (
      <SettingsPane id="shop" grow title={t("settings.groupShop")}>
        <form onSubmit={saveShopName} className="flex flex-col gap-2">
          <label htmlFor="settings-shop-name" className="block text-[17px] font-name">{t("settings.shopName")}</label>
          <TextInput fieldType="shopName" placeholderException={shopNamePlaceholder} id="settings-shop-name" maxLength={60} value={draft} onChange={(event) => changeDraft(event.target.value)} {...fieldErrorProps(Boolean(shopNameErrors.message), "settings-shop-name-error")} className="h-14 w-full min-w-0 rounded-xl border border-slate-500 px-3 text-lg placeholder:text-slate-500" />
          {shopDetailFields}
          <PosActionBar pane reason={shopSavedLine}>
            <button
              type="submit"
              disabled={!nameChanged}
              data-settings-save=""
              className={`flex min-h-14 shrink-0 items-center justify-center rounded-2xl border-2 border-transparent px-4 text-[18px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${nameChanged ? SAVE_ON : SAVE_OFF}`}
            >
              {t("settings.save")}
            </button>
          </PosActionBar>
        </form>
        {(shopNameErrors.message || error) && <p id={shopNameErrors.message ? "settings-shop-name-error" : undefined} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 text-[17px] font-name text-status-red-950">{shopNameErrors.message || error}</p>}
        <div className="border-t-2 border-edge pt-2">
          <AccountRows connection={connection} wide onNavigate={onNavigate} />
        </div>
        {(seesProfit || owner) && (
          <div className="border-t-2 border-edge pt-4">
            <CardTitle id="settings-preferences">{t("settings.groupPreferences")}</CardTitle>
            {/* The thin row line of the phone's Settings cards between the two switches. */}
            <div data-preferences-rows="" className="divide-y divide-edge-soft">
              <SellChoiceRow choice={sellChoice} wide onError={setError} />
              {seesProfit && showProfit !== null && <SwitchRow wide id="settings-profit" label={t("settings.showEstimatedProfit")} helper={t("settings.showProfitHelper")} checked={showProfit} onChange={(event) => void changeShowProfit(event.target.checked)} />}
              {requireItemsRow}
              {owner && <ReturnsRows wide settings={returnsSettings} onError={setError} />}
              <ColoursRow shown={paletteKey} wide subscriptionEnabled={subscriptionEnabled} onOpenPlan={() => select("plan")} />
              <ExcelLookRow shown={exportLook} wide subscriptionEnabled={subscriptionEnabled} onOpenPlan={() => select("plan")} />
              {owner && <SignatureAmountRow wide amountPesewas={signatureAmount} />}
              {managesPriceLevels && <PricesRow wide onNavigate={onNavigate} />}
            </div>
          </div>
        )}
      </SettingsPane>
    );
    return (
      <PosPage wide rail={rail} style={{ height: "100dvh" }} className="flex flex-col gap-5">
        <ScreenHeader wide title={t("settings.title")} onBack={onBack} />
        <div data-settings-columns="" className="grid min-h-0 min-w-0 flex-1 gap-6" style={{ gridTemplateColumns: rail ? "280px minmax(0, 1fr)" : "clamp(340px, 36%, 400px) minmax(0, 1fr)" }}>
          <nav data-settings-list="" aria-label={t("settings.title")} className="-m-1 flex min-h-0 min-w-0 flex-col gap-2.5 overflow-y-auto p-1">
            {sections.map((id) => <SectionRow key={id} id={id} {...rows[id]} current={id === section} onClick={() => select(id)} />)}
            {versionText("mt-auto text-left")}
          </nav>
          <div data-settings-detail="" className="flex min-h-0 min-w-0 flex-col overflow-y-auto">
            <SettingsPaneContext.Provider value={layoutMode}>{pane}</SettingsPaneContext.Provider>
          </div>
        </div>
      </PosPage>
    );
  }

  return (
    <PosPage className="flex flex-col gap-3">
      <ScreenHeader title={t("settings.title")} onBack={onBack} />

      <SettingsGroup id="settings-shop" title={t("settings.groupShop")}>
        <form onSubmit={saveShopName} className="flex flex-col gap-3 px-4 py-3">
          <label className="block min-w-0">
            <span className="mb-1 block text-[17px] font-name">{t("settings.shopName")}</span>
            <TextInput fieldType="shopName" placeholderException={shopNamePlaceholder} maxLength={60} value={draft} onChange={(event) => changeDraft(event.target.value)} {...fieldErrorProps(Boolean(shopNameErrors.message), "settings-shop-name-error")} className="h-12 w-full rounded-xl border border-slate-500 px-3 text-lg placeholder:text-slate-500" />
          </label>
          {shopDetailFields}
          {/* One Save for name, address and phone: grey while there is nothing to save, green (#03543F)
              with white bold text once something changes. */}
          <button
            type="submit"
            data-settings-save=""
            disabled={!nameChanged}
            className={`flex min-h-14 w-full shrink-0 items-center justify-center rounded-2xl border-2 border-transparent px-4 text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${nameChanged ? SAVE_ON : SAVE_OFF}`}
          >
            {t("settings.save")}
          </button>
          {shopSavedLine}
        </form>
        <AccountRows connection={connection} onNavigate={onNavigate} />
      </SettingsGroup>

      {(seesProfit || owner) && (
        <SettingsGroup id="settings-preferences" title={t("settings.groupPreferences")}>
          <SellChoiceRow choice={sellChoice} onError={setError} />
          {seesProfit && showProfit !== null && <SwitchRow id="settings-profit" label={t("settings.showEstimatedProfit")} helper={t("settings.showProfitHelper")} checked={showProfit} onChange={(event) => void changeShowProfit(event.target.checked)} />}
          {requireItemsRow}
          {owner && <ReturnsRows settings={returnsSettings} onError={setError} />}
          <ColoursRow shown={paletteKey} subscriptionEnabled={subscriptionEnabled} onOpenPlan={onOpenPlan} />
          <ExcelLookRow shown={exportLook} subscriptionEnabled={subscriptionEnabled} onOpenPlan={onOpenPlan} />
          {owner && <SignatureAmountRow amountPesewas={signatureAmount} />}
          {managesPriceLevels && <PricesRow onNavigate={onNavigate} />}
        </SettingsGroup>
      )}

      <SettingsGroup id="settings-payments" title={t("settings.groupPayments")}>
        {/* 63 must be reachable without the subscription flag: it holds the number customers send to. */}
        <LinkRow id="settings-momo" icon={Smartphone} title={t("settings.momoPayments")} detail={momoSetUp ? t("settings.momoSetUp") : t("settings.momoNotSetUp")} onClick={onOpenMomoSettings} />
        {subscriptionEnabled && (
          <LinkRow
            id="settings-plan"
            icon={CreditCard}
            title={t("settings.myPlan")}
            detail={planDetail}
            tag={hasActiveSubscription ? <span data-status-tag="plan-active" className="shrink-0 rounded-lg border border-status-green-900 bg-status-green-100 px-2 text-[17px] font-button text-status-green-950">{t("settings.planActiveTag")}</span> : null}
            onClick={onOpenPlan}
          />
        )}
      </SettingsGroup>

      <SettingsGroup id="settings-records" title={t("settings.groupRecords")}>
        <LinkRow id="settings-backup" icon={Database} title={t("settings.backup")} detail={t("settings.backupDetail")} onClick={onOpenBackup} />
      </SettingsGroup>

      {canAdd && (
        <SettingsGroup id="settings-shops" title={t("settings.groupShops")}>
          <LinkRow id="settings-add-shop-row" icon={Store} title={t("settings.addShop")} detail={t("settings.addShopDetail")} onClick={() => onNavigate?.("AddShop")} />
        </SettingsGroup>
      )}

      {/* 82 Staff and devices: manage_staff. */}
      {managesStaff && (
        <SettingsGroup id="settings-staff" title={t("settings.groupStaff")}>
          <LinkRow id="settings-staff-row" icon={Users} title={t("settings.staff")} detail={t("settings.staffDetail")} onClick={() => onNavigate?.("StaffAndDevices")} />
        </SettingsGroup>
      )}

      {(shopNameErrors.message || error) && <p id={shopNameErrors.message ? "settings-shop-name-error" : undefined} role="alert" className="rounded-xl border-2 border-status-red-900 bg-status-red-100 p-3 font-name text-status-red-950">{shopNameErrors.message || error}</p>}
      {/* rules_global.settings_spacing: 24px above Done (the page's 12px gap and 12px more) and below it. */}
      <PosPrimaryButton type="button" data-settings-done="" onClick={onBack} className="mt-3 mb-3">{t("credit.done")}</PosPrimaryButton>
      {appVersionLine}
    </PosPage>
  );
}
