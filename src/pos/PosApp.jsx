import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { recordCashSale } from "../db/sales.js";
import { saveStarterCategories, setPreference, shouldShowPosSetup } from "../db/preferences.js";
import { currentShopId, currentShopName, loadShopName, subscribeShop } from "../db/shops.js";
import { getShopState } from "../db/shopState.js";
import { syncChipRoute, useHeaderSyncStatus } from "./syncStatusView.js";
import { useSubscription } from "../hooks/useSubscription.js";
import { FEATURE_FLAGS } from "../config/features.js";
import { getSaleCreditReason } from "./creditDraft.js";
import { requestSaveModules, withSaveModule } from "./saveModules.js";
import { formatGhs } from "../lib/money.js";
import {
  backGoesHome,
  backRoute,
  amountFromItems,
  createRouteState,
  getReceivedMomoInDraft,
  getReceivedMomoOnScreen,
  isCollectSplit,
  getLeaveOnBackRoute,
  isSaleSplitHub,
  popToRoute,
  POS_ROUTES,
  pushRoute,
  replaceRoute,
  returnFromMomoPickState,
  returnToMomoOrigin,
  showsBottomBar,
  navigateState,
  phoneBackState,
  phoneItemsBackShown,
  isSidebarPageShowing,
  screenBelow,
  sideSection,
  wideBackShown,
  signedState,
  VIA_SIDEBAR,
  VIA_TAB,
  backFromCombinedSale,
  combinedSaleOn20,
  updateCombinedSaleParams,
  AUTH_FLOW_ROUTES,
  START_ROOT,
  startRouteState,
  leaveAuthFlowState,
  signInAgainState,
  backToSignInState,
  recoveryDoneParams,
  afterStockUpload,
  withoutStockDraft
} from "./routes.js";
import { closedWhileLocked, landingState, screenAllowed, startStateFor } from "./ownerRoutes.js";
import { chargeDraft, clearLastSale, closeCharge, patchChargeDraft, repriceSaleDraft, saleCustomerOf, saleDraftProgress, saleLineLevelsOf, SaleMoneyContext, showLastSale, useLastSale, useSaleDraft } from "./saleDraft.js";
import { saleHoldsMoney } from "./paymentAmount.js";
import { useLiveQuery } from "dexie-react-hooks";
import { loadPriceBook, PriceBookContext, saleLevelForSave } from "./priceBook.js";
import { repriceLines } from "../lib/salePricing.js";
import { isViewableSale } from "./saleView.js";
import SaleStrip from "./SaleStrip.jsx";
import { useTypingOnSellShown } from "./typingOnSell.js";
import { absorbSaleDraft, dropSaleDraft, openedSell, pricesSaleOn, repriceRouteState, withSaleDraft, withStoredKept } from "./saleDraftRoutes.js";
import { can, isOwnerSession, useCan, useCanCheck, useViewerStage } from "../sync/role.js";
import { startShopSync } from "../sync/engine.js";
import { pinChangeInterrupted, takeStartRoute } from "../sync/signInFlow.js";
import SignedInLine from "./SignedInLine.jsx";
import ResendProgressLine from "./ResendProgressLine.jsx";
import { switchShop } from "../sync/shopSwitch.js";
import { hasUnsavedInput } from "./unsavedInput.js";
import { useOwnerShops } from "../sync/ownerShops.js";
import { useLocalRecordsQuestion } from "../sync/localRecordsQuestion.js";
import { useAccessLost } from "./useAccessLost.js";
import LocalRecordsNote from "./LocalRecordsNote.jsx";
import { takeOpenHome } from "./openHomeOnce.js";
import { createBrowserBack, isAtHomeRoot, isAtRoot, useBackHandler } from "./browserBack.js";
import LeaveDraftDialog from "./LeaveDraftDialog.jsx";
import { guardAsks, LeaveGuardContext, useLeaveGuards } from "./leaveGuard.js";
import Home from "./Home.jsx";
import AccountSheet from "./AccountSheet.jsx";
import WhatsAppOfflineSheet from "./WhatsAppOfflineSheet.jsx";
import { posText as t } from "./startTexts.js";
import { spentSavedNotice, stockSavedNotice } from "./expenseNotice.js";
import { PosBottomNav, PosHeader, PosPage, PosSideNav, TaskColumnContext } from "./PosComponents.jsx";
import { PageBackContext, ShopChoiceContext } from "./ScreenHeader.jsx";
import LateOverlay from "./LateOverlay.jsx";
import PosErrorBoundary from "./PosErrorBoundary.jsx";
import Sell from "./Sell.jsx";
import { hasLockPin, isLocked, lock, useIsLocked } from "../sync/ownerLock.js";
import { useLockRow } from "./useLockRow.js";
import { useItemsRequired } from "./useRequireItems.js";
import { sellOpensOnItems } from "./sellOpening.js";
import WhoIsSelling from "./WhoIsSelling.jsx";
import { useSellerList, useSellingAs } from "./sellingAsHooks.js";
import { askSellerFirst, backToWhoIsSelling, chooseSeller, closeWhoIsSelling, noteActivity, openSellerPin } from "../sync/sellingAs.js";
import { POS_THEME } from "./theme.js";
import { LayoutContext, useLayout, useSidebarCollapsed, WIDE_CONTENT_MAX_PX } from "./layout.js";
import { dropStockUndo, holdStockUndo } from "./stockArrivedUndo.js";
import { useOtherSellerChosen } from "./otherSeller.js";
import SellWithItems from "./SellWithItems.jsx";
import SellWithItemsWide from "./SellWithItemsWide.jsx";
import WideDialog from "./WideDialog.jsx";
import ReviewAndPay from "./ReviewAndPay.jsx";
import { HowManyItem, HowMuchIsItem, quantityTitleKey } from "./SetupScreens.jsx";
import { PHONE_REQUEST_ENABLED, getMerchantMomoSettings } from "./momoConfig.js";
import { nameWithQuantity } from "../lib/quantity.js";
import { lazyScreen, useLazyPart } from "./lazyScreens.jsx";
import SetupChecklistSlot from "./SetupChecklistSlot.jsx";
import { TimedLoading } from "./TimedLoading.jsx";
import { firstScreenShown } from "../firstScreen.js";
import { useKeepExportFile } from "../export/keepExportFile.js";

// The screens that are not in the first load (lazyScreens.jsx). Those of `sale` are asked for right after it (below).
const MoMoChoice = lazyScreen("sale", "MoMoChoice");
const MoMoDirect = lazyScreen("sale", "MoMoDirect");
const SaleRecorded = lazyScreen("sale", "SaleRecorded");
const SaleRecordedView = lazyScreen("sale", "SaleRecordedView");
const SaleSplitPayment = lazyScreen("sale", "SaleSplitPayment");
const SellerPin = lazyScreen("sale", "SellerPin");
const SetLockPin = lazyScreen("sale", "SetLockPin");
const SignOutDialog = lazyScreen("sale", "SignOutDialog");
const UnlockPhone = lazyScreen("sale", "UnlockPhone");
const MoreDetails = lazyScreen("analysis", "MoreDetails");
const WhatSells = lazyScreen("analysis", "WhatSells");
const HowMyStockFared = lazyScreen("analysis", "HowMyStockFared");
const CustomersAndSellers = lazyScreen("analysis", "CustomersAndSellers");
const ItemDeliveries = lazyScreen("analysis", "ItemDeliveries");
const MyMoney = lazyScreen("money", "default");
const SettingsProfitTools = lazyScreen("settings", "SettingsProfitTools");
const PaymentSettings = lazyScreen("settings", "PaymentSettings");
const MoMoSetup = lazyScreen("settings", "MoMoSetup");
const ConnectShop = lazyScreen("settings", "ConnectShop");
const BackupRestore = lazyScreen("settings", "BackupRestore");
const StaffAndDevices = lazyScreen("settings", "StaffAndDevices");
const AddSalesperson = lazyScreen("settings", "AddSalesperson");
const StaffMember = lazyScreen("settings", "StaffMember");
const StaffPhone = lazyScreen("settings", "StaffPhone");
const AddViewer = lazyScreen("settings", "AddViewer");
const ViewerMember = lazyScreen("settings", "ViewerMember");
const AddShop = lazyScreen("settings", "AddShop");
const PriceLevels = lazyScreen("settings", "PriceLevels");
const PriceLevel = lazyScreen("settings", "PriceLevel");
const MyPlan = lazyScreen("settings", "MyPlan");
const PlanPayMethod = lazyScreen("settings", "PlanPayMethod");
const PlanPayCash = lazyScreen("settings", "PlanPayCash");
const PlanPayMoMo = lazyScreen("settings", "PlanPayMoMo");
const PlanPayPhone = lazyScreen("settings", "PlanPayPhone");
const PlanPaymentResult = lazyScreen("settings", "PlanPaymentResult");
const ItemScreens = lazyScreen("items", "ItemScreens");
const StockArrived = lazyScreen("items", "StockArrived");
const CountStock = lazyScreen("items", "CountStock");
const UploadItems = lazyScreen("upload", "default");
const HowDoYouWantToSell = lazyScreen("items", "HowDoYouWantToSell");
const WhatDoYouSell = lazyScreen("items", "WhatDoYouSell");
const MoreCategories = lazyScreen("items", "MoreCategories");
const PeopleWhoOweYou = lazyScreen("people", "PeopleWhoOweYou");
const Customers = lazyScreen("people", "Customers");
const DebtorDetail = lazyScreen("people", "DebtorDetail");
const CollectPayment = lazyScreen("people", "CollectPayment");
const CollectPayPart = lazyScreen("people", "CollectPayPart");
const CollectSplitPayment = lazyScreen("people", "CollectSplitPayment");
const PaymentReceived = lazyScreen("people", "PaymentReceived");
const ManualDebtAmount = lazyScreen("people", "ManualDebtAmount");
const ManualDebtSaved = lazyScreen("people", "ManualDebtSaved");
const CustomerRecordView = lazyScreen("people", "CustomerRecordView");
const SpentMoney = lazyScreen("people", "SpentMoney");
const StockOnCredit = lazyScreen("people", "StockOnCredit");
const YouOweSuppliers = lazyScreen("people", "YouOweSuppliers");
const CreditScreens = lazyScreen("credit", "CreditScreens");
const CustomerSignature = lazyScreen("credit", "CustomerSignature");
const InstallmentSplitPayment = lazyScreen("credit", "InstallmentSplitPayment");
const TodaysTransactions = lazyScreen("records", "TodaysTransactions");
const NotSent = lazyScreen("records", "NotSent");
const CreditSaleView = lazyScreen("returns", "CreditSaleView");
const ReturnScreens = lazyScreen("returns", "ReturnScreens");
const SignIn = lazyScreen("signIn", "SignIn");
const ForgotPin = lazyScreen("signIn", "ForgotPin");
const ChoosePin = lazyScreen("signIn", "ChoosePin");
const ReconnectShop = lazyScreen("signIn", "ReconnectShop");
const RecoveryCode = lazyScreen("signIn", "RecoveryCode");
const MoMoPayment = lazyScreen("momoRequest", "MoMoPayment");
const MoMoWaiting = lazyScreen("momoRequest", "MoMoWaiting");
const MoMoCode = lazyScreen("momoRequest", "MoMoCode");
const MoMoNotCompleted = lazyScreen("momoRequest", "MoMoNotCompleted");
const AccessLost = lazyScreen("accessLost", "default");
const ShopSwitcher = lazyScreen("shops", "default");
const LocalRecordsQuestion = lazyScreen("recordsQuestion", "default");
const PlannedScreen = lazyScreen("planned", "default");
const ViewerHome = lazyScreen("viewer", "ViewerHome");
const ViewerChanges = lazyScreen("viewer", "ViewerChanges");

// What was really saved, or "" when no name was ever saved (Settings then shows My shop as a placeholder).
// 1G-1: the name lives in the open shop's `shop` record (src/db/shops.js), read before the first render.
function getRawSavedShopName() {
  return currentShopName();
}

// A parked shop with no name of its own is "Shop on this phone" (wiring 90).
function getSavedShopName() {
  return currentShopName() || t(getShopState().parked ? "shops.shopOnThisPhone" : "app.defaultShopName");
}


// The screens before anyone has signed in (74, 77, 78): wide shows no navigation rows on them.
const SIGN_IN_ROUTES = new Set([POS_ROUTES.SignIn, POS_ROUTES.ForgotPin, POS_ROUTES.ChoosePin]);

// The pages that open Collect (25): on wide the one it was opened from stays behind it.
const COLLECT_OPENERS = new Set([POS_ROUTES.Home, POS_ROUTES.PeopleWhoOweYou, POS_ROUTES.DebtorDetail]);

// visual_system point 16: every screen, phone and wide, sits on the one page background (theme.css paints
// the token on .pos-app; white since 20 Dec 2026); no screen sets its own.
// wide_layout.page_types.task_column: every sale, collect, plan, MoMo, supplier, spent-money,
// manual-debt, backup and plan-payment screen not given its own wide page type (15 is D2, 20/55 D9,
// 46 D14, the Items and Settings screens D8 and D13, Owed and 29/43 D3). One 640px white panel on the
// grey page (PosPage draws it).
const TASK_COLUMN_ROUTES = new Set([
  POS_ROUTES.SplitPayment, POS_ROUTES.WhoOwesYou, POS_ROUTES.NewPerson, POS_ROUTES.WhenWillTheyPay,
  POS_ROUTES.ALittleAtATime, POS_ROUTES.CreditSaved, POS_ROUTES.SaleRecorded,
  POS_ROUTES.CollectPayPart, POS_ROUTES.PaymentReceived, POS_ROUTES.CustomerSignature, POS_ROUTES.CustomerRecordView,
  POS_ROUTES.ManualDebtAmount, POS_ROUTES.ManualDebtSaved, POS_ROUTES.SpentMoney, POS_ROUTES.StockOnCredit,
  POS_ROUTES.MoMoChoice, POS_ROUTES.MoMoDirect, POS_ROUTES.PaymentSettings, POS_ROUTES.MoMoSetup,
  POS_ROUTES.MoMoPayment, POS_ROUTES.MoMoWaiting, POS_ROUTES.MoMoCode, POS_ROUTES.MoMoNotCompleted,
  POS_ROUTES.BackupRestore, POS_ROUTES.CountStock,
  POS_ROUTES.MyPlan, POS_ROUTES.PlanPayMethod, POS_ROUTES.PlanPayCash, POS_ROUTES.PlanPayMoMo,
  POS_ROUTES.PlanPayPhone, POS_ROUTES.PlanPaymentResult,
  POS_ROUTES.StaffAndDevices, POS_ROUTES.AddSalesperson, POS_ROUTES.AddShop,
  // Price levels: on wide they are a dialog over Settings; these show when the window was widened on them.
  POS_ROUTES.PriceLevels, POS_ROUTES.PriceLevel,
  POS_ROUTES.NotSent,
  // wide_v2 D: the sign-in family is in the same panel.
  POS_ROUTES.SignIn, POS_ROUTES.ForgotPin, POS_ROUTES.ChoosePin, POS_ROUTES.ConnectShop, POS_ROUTES.RecoveryCode, POS_ROUTES.ReconnectShop
]);

// Wide D13: the Settings section each of 63, 64, 71, 82 and 86 is drawn in.
const SETTINGS_PANES = Object.freeze({
  [POS_ROUTES.PaymentSettings]: "momo", [POS_ROUTES.MyPlan]: "plan", [POS_ROUTES.BackupRestore]: "backup",
  [POS_ROUTES.StaffAndDevices]: "staff", [POS_ROUTES.AddShop]: "add-shop"
});
// Settings, the screen right below, with that section in its pane; null when the screen has no pane or was not opened
// from Settings (Add another shop in Your shops: its Back goes to Your shops).
function settingsPaneState(current, route, params) {
  const section = SETTINGS_PANES[route];
  const settings = current.history.at(-1);
  if (!section || params.fromShops || settings?.current !== POS_ROUTES.SettingsProfitTools) return null;
  return { ...settings, history: current.history.slice(0, -1), params: { ...settings.params, settingsSection: section, ...params } };
}

// The latest My items (39) entry in the history, with what came before it; a fresh 39 when there is none.
function itemListState(current) {
  for (let index = current.history.length - 1; index >= 0; index -= 1) {
    if (current.history[index].current === POS_ROUTES.MyItems) {
      return { ...current.history[index], history: current.history.slice(0, index) };
    }
  }
  return createRouteState(POS_ROUTES.MyItems);
}

// Where Received on 62 returns for each confirm step (MOMO16).
const CONFIRM_RETURNS = {
  sale16: { route: POS_ROUTES.SplitPayment, matches: isSaleSplitHub },
  collect27: { route: POS_ROUTES.SplitPayment, matches: isCollectSplit },
  plan19: { route: POS_ROUTES.ALittleAtATime, matches: () => true }
};

export default function PosApp() {
  // A remount after sign-in opened a joined shop starts on the screen the flow asked for (signInFlow.js).
  // After a reload in the middle of a PIN change (78): Sign in, over Sell.
  const [storedRouteState, setRouteState] = useState(() => {
    // A new app (a reload, another shop, a sign-in) starts with no sale in progress (layout_v2 point 6).
    dropSaleDraft();
    dropStockUndo();
    const start = takeStartRoute();
    const afterUpdate = takeOpenHome();
    if (!start && pinChangeInterrupted()) return signInAgainState(startStateFor(can), { notice: "temporaryPin" });
    // The one reload of Update now opens Home again.
    if (!start && afterUpdate) return landingState(createRouteState(POS_ROUTES.Home), can, isLocked());
    // Add a shop (86) hands over { route, params }: the new shop opens on Sell (no first-run setup).
    // The app opens on Sell (layout_v2 point 2); a start on Home (older callers) is the same. Home for a person who may
    // not sell (startStateFor).
    // A whole state: a report with the page it was opened from under it, when another shop was chosen on it (ShopChoice.jsx).
    if (start?.current) return start;
    if (start && typeof start === "object") return start.route === POS_ROUTES.Home || start.route === POS_ROUTES.Sell ? startStateFor(can, start.params) : createRouteState(start.route, start.params);
    return !start || start === POS_ROUTES.Home || start === POS_ROUTES.Sell ? startStateFor(can) : createRouteState(start);
  });
  // Bumped when a MoMo pick is applied on the asking screen without opening 61: the screen starts again,
  // as it did when it came back from 61, so it shows the new part.
  const [pickRemount, setPickRemount] = useState(0);
  // The in-app stack, read synchronously by the phone's back button (two quick presses in a row).
  const routeRef = useRef(storedRouteState);
  const browserBackRef = useRef(null);
  // layout_v2 point 6: the sale in progress is in the sale-draft store, not in the route params. The
  // screens are drawn with its values as their params; the route functions work on params as before.
  const saleDraft = useSaleDraft();
  const routeState = useMemo(() => withSaleDraft(storedRouteState), [storedRouteState, saleDraft]);

  // Every route change goes through here so the browser history stays in step (browserBack.js).
  function commit(update) {
    let next = typeof update === "function" ? update(withStoredKept(routeRef.current)) : update;
    // A screen the person may not open: their start (Sell; Home without the right sell).
    next = landingState(next, can, isLocked());
    next = absorbSaleDraft(next);
    if (next === routeRef.current) return;
    routeRef.current = next;
    setRouteState(next);
    browserBackRef.current?.sync();
  }

  // A screen whose capability the person no longer has when it is already showing (a sign-in on it, the
  // start route, a plan change) closes too; nothing of it is drawn meanwhile.
  const blocked = !screenAllowed(routeState, useCanCheck(), useIsLocked());
  useEffect(() => { if (blocked) commit(startStateFor(can)); }, [blocked]);
  // The owner who may only look (rules_global.view_only_owner point 8): his shops load by themselves (ShopChoice.jsx).
  const viewerStage = useViewerStage();
  const viewerParts = useLazyPart("viewer", "viewerParts", viewerStage);
  // Price levels: when the level of the sale moves (a customer or a level chosen, a level archived), every cart line
  // not priced by hand is priced at it at once, in the draft and on the screens that hold the cart. Lines that are
  // already at the level are left alone, so this asks nothing of any other change.
  const priceBook = useLiveQuery(loadPriceBook, []);
  useEffect(() => {
    if (!priceBook || !pricesSaleOn(routeRef.current)) return;
    const { priceLevelId } = saleCustomerOf();
    const ownLevels = saleLineLevelsOf();
    const reprice = (lines) => repriceLines(lines, priceLevelId, priceBook, ownLevels);
    repriceSaleDraft(reprice);
    const next = repriceRouteState(routeRef.current, reprice);
    if (next !== routeRef.current) commit(next);
  }, [priceBook, saleDraft, storedRouteState]);
  // rules_global.wide_layout: the one layout decision (layout.js), read here once and passed down.
  const layout = useLayout();
  // layout_v2 point 2: a start on Sell (startRoot) becomes 20 when the shop has a sellable item, else 15.
  // 'Who is selling' stays where it is: entering Sell with items asks first on a shared phone.
  // 20 opens and 87 asks over it, on the phone and on wide (wide_v2 I: the page is behind 87 and 88, never the
  // loading line). Closed with nobody chosen, every save on 20 asks again.
  useEffect(() => {
    if (storedRouteState.current !== POS_ROUTES.Sell || storedRouteState.params[START_ROOT] !== true) return undefined;
    let active = true;
    const origin = storedRouteState;
    const { [START_ROOT]: _start, ...params } = origin.params;
    void sellOpensOnItems().then((onItems) => {
      if (!active || routeRef.current !== origin) return;
      commit(openedSell({ ...origin, params }, onItems));
      setNotice("");
      if (onItems) askSellerFirst(null);
    });
    return () => { active = false; };
  }, [storedRouteState]);
  // Every module a save loads on demand is requested once the shop opens, so no save, sale or
  // payment starts the first network request for its writer.
  useEffect(() => {
    requestSaveModules(["debts", "debtLedger", "suppliers", "customerContact"]);
  }, []);

  // The phone's back button and the browser / swipe back: the same as the on-screen Back.
  const wideRef = useRef(false);
  useEffect(() => {
    if (typeof window === "undefined" || !window.history) return undefined;
    const controller = createBrowserBack({
      history: window.history,
      getState: () => routeRef.current,
      goBack: () => backFromScreen((state) => phoneBackState(state, { wide: wideRef.current })),
      // As commit does with it: a Back to a screen the person may not open ends on their start.
      previousState: (state) => landingState(phoneBackState(state, { wide: wideRef.current }), can, isLocked()),
      atRoot: (state) => (can("sell") ? isAtRoot(state) : isAtHomeRoot(state))
    });
    browserBackRef.current = controller;
    controller.sync();
    const onPopState = (event) => controller.onPopState(event);
    window.addEventListener("popstate", onPopState);
    // A history entry is only added after a tap (browserBack.js); capture, so it is known before React acts.
    const taps = ["click", "pointerup", "keydown"];
    for (const type of taps) window.addEventListener(type, controller.noteTap, true);
    return () => {
      window.removeEventListener("popstate", onPopState);
      for (const type of taps) window.removeEventListener(type, controller.noteTap, true);
      controller.dispose();
      browserBackRef.current = null;
    };
  }, []);
  const [shopName, setShopName] = useState(getSavedShopName);
  const [savedShopName, setSavedShopName] = useState(getRawSavedShopName);
  const [setupCategories, setSetupCategories] = useState([]);
  const [setupReady, setSetupReady] = useState(false);
  useEffect(() => { if (setupReady) firstScreenShown(); }, [setupReady]);
  // What comes after Sell is asked for now, so it is here before anyone taps their way to it: nothing flashes.
  useLazyPart("sale", "SaleRecorded", setupReady);
  useKeepExportFile(useCan("view_reports"));
  const [notice, setNotice] = useState("");
  // The header follows the shop record: read again on mount, and after a save or a restore.
  useEffect(() => {
    const follow = () => {
      setShopName(getSavedShopName());
      setSavedShopName(getRawSavedShopName());
    };
    const stop = subscribeShop(follow);
    loadShopName().catch((error) => console.warn("The saved shop name could not be read.", error));
    return stop;
  }, []);
  // rules_global.sync_status: the header status (it also starts the open shop's sync engine).
  const headerSync = useHeaderSyncStatus();
  // On a locked phone the Not sent words stay, and a tap on them does nothing (rules_global.owner_lock point 4).
  const openSyncChip = (kind) => {
    const target = syncChipRoute(kind);
    if (!target || target === routeRef.current.current || (isLocked() && closedWhileLocked(target))) return;
    // On wide too the page it opens has Back: Not sent has no row in the sidebar (sweep_30b point 50).
    navigate(target);
  };
  const {
    subscriptionExpiry,
    hasActiveSubscription,
    trialActive,
    trialExpiry
  } = useSubscription();

  useEffect(() => {
    let active = true;
    // Started on a sign-in screen (76 after a PIN recovery on a new phone): no first-run setup check.
    // Setting up the shop is the owner's: a salesperson starts on Sell.
    // A shop just added (86) opens empty on Sell, without the first-run setup.
    if (routeRef.current.current !== POS_ROUTES.Sell || !can("edit_items") || routeRef.current.params?.newShop) {
      setSetupReady(true);
      return () => { active = false; };
    }
    shouldShowPosSetup()
      .then((showSetup) => {
        if (active && showSetup) commit(createRouteState(POS_ROUTES.HowDoYouWantToSell));
      })
      .catch((error) => console.error("Could not check first-run setup.", error))
      .finally(() => { if (active) setSetupReady(true); });
    return () => { active = false; };
  }, []);

  // Wiring 16 (11 Nov 2026): leaving a sale draft that holds MoMo money already received (a locked
  // MoMo row on 16) asks first. Stay keeps everything; only Leave runs `proceed`, which must drop
  // the whole draft. With no received MoMo, `proceed` runs straight away, as before.
  // rules_global.leave_question: the same dialog asks for a screen with unsaved values of its own
  // (useLeaveGuard, leaveGuard.js) with that screen's question; Leave clears its flag, then proceeds.
  const [leaveAsk, setLeaveAsk] = useState(null);
  const leaveGuards = useLeaveGuards();
  function askLeaveGuard(proceed) {
    const entry = leaveGuards.entry;
    if (!guardAsks(entry)) {
      proceed();
      return;
    }
    setLeaveAsk({ question: entry.question, proceed: () => { entry.dirty = false; proceed(); } });
  }
  // A save that leaves the screen: nothing is lost, so the exit after it never asks.
  function releaseLeaveGuard() {
    if (leaveGuards.entry) leaveGuards.entry.dirty = false;
  }
  leaveGuards.ask = askLeaveGuard;
  const leaveGuardContext = useMemo(() => ({ guards: leaveGuards, asking: leaveAsk !== null }), [leaveGuards, leaveAsk !== null]);
  function leaveDraft(proceed) {
    const amountPesewas = getReceivedMomoInDraft(routeRef.current);
    if (amountPesewas > 0) {
      setLeaveAsk({ amountPesewas, proceed });
      return;
    }
    askLeaveGuard(proceed);
  }
  // A back press with the question open is Stay.
  useBackHandler(leaveAsk !== null, () => setLeaveAsk(null));

  // Wiring 85: switching shop drops the open screens (the app remounts on Home in the other shop).
  // With input not saved here it asks first (Stay / Switch); Stay keeps everything.
  function switchToShop(shopId) {
    const go = () => {
      releaseLeaveGuard();
      switchShop(shopId).catch((error) => {
        console.error("The shop could not be opened.", error);
        setNotice(t("shops.switchFailed"));
      });
    };
    if (!hasUnsavedInput(routeRef.current, leaveGuards.entry)) {
      go();
      return;
    }
    setLeaveAsk({ question: t("shops.switchQuestion"), leaveLabel: t("shops.switch"), proceed: go });
  }

  // Wiring 85 Your shops: a sheet over the Menu on phone, a dialog from the shop block on wide. Only
  // an owner with two or more shops gets it (ownerShops.js); everyone else has a plain shop block.
  const ownerShops = useOwnerShops();
  const [shopsOpen, setShopsOpen] = useState(false);
  const openShops = ownerShops.canSwitch ? () => setShopsOpen(true) : null;
  useBackHandler(shopsOpen, () => setShopsOpen(false));
  function chooseShop(shopId) {
    setShopsOpen(false);
    setMenuOpen(false);
    if (shopId !== currentShopId()) switchToShop(shopId);
  }
  function addAnotherShop() {
    setShopsOpen(false);
    setMenuOpen(false);
    askLeaveGuard(() => navigate(POS_ROUTES.AddShop, { fromShops: true }));
  }
  // Back from 86 opened here returns to Your shops (reopened below, once the layout is known).
  const [reopenShops, setReopenShops] = useState(false);

  // Wiring 23: Sign out in the Menu block asks over the drawer, sidebar or rail (SignOutDialog).
  const [signOutAsk, setSignOutAsk] = useState(false);
  const askSignOut = () => setSignOutAsk(true);

  // The owner lock (rules_global.owner_lock): the Lock or Unlock row of the Menu, and its sheets (OwnerLock.jsx) over
  // the Menu. Locking remounts this app on Sell (src/sync/ownerLock.js), so what an open screen holds and has not
  // saved is dropped: that is asked first, before the PIN.
  const lockRow = useLockRow();
  const [lockSheet, setLockSheet] = useState(null);
  const [lockFailed, setLockFailed] = useState(false);
  const LockFailedLine = useLazyPart("sale", "LockFailedLine", lockFailed);
  useBackHandler(lockSheet !== null, () => setLockSheet(null));
  // Unlocked in another tab: nothing to type here.
  useEffect(() => { if (lockSheet === "unlock" && lockRow !== "unlock") setLockSheet(null); }, [lockSheet, lockRow]);
  async function lockNow() {
    try {
      if (await hasLockPin()) await lock();
      else setLockSheet("set");
    } catch (error) {
      // Said over the page (below), where the owner sees it before the phone is handed over.
      console.warn("The phone could not be locked.", error?.name);
      setMenuOpen(false);
      setLockFailed(true);
    }
  }
  useEffect(() => { setLockFailed(false); }, [storedRouteState]);
  function tapLockRow() {
    setLockFailed(false);
    if (lockRow === "unlock") {
      setLockSheet("unlock");
      return;
    }
    // Nothing is dropped until the phone locks: Cancel on the PIN sheet comes back to the screen as it was.
    const amountPesewas = getReceivedMomoInDraft(routeRef.current);
    if (amountPesewas > 0) setLeaveAsk({ amountPesewas, proceed: lockNow });
    else if (guardAsks(leaveGuards.entry)) setLeaveAsk({ question: leaveGuards.entry.question, proceed: lockNow });
    else if (hasUnsavedInput(routeRef.current)) setLeaveAsk({ question: t("ownerLock.question"), leaveLabel: t("ownerLock.lock"), proceed: lockNow });
    else void lockNow();
  }
  function unlocked() {
    setLockSheet(null);
    setMenuOpen(false);
  }
  // Forgot your PIN?: Sign in (74) over the screen that shows. The session stays; signing in as the same owner
  // unlocks (src/sync/auth.js).
  function forgotLockPin() {
    setLockSheet(null);
    setMenuOpen(false);
    askLeaveGuard(() => navigate(POS_ROUTES.SignIn));
  }

  // The Menu drawer (wiring 23). The phone's Back closes it, like any open sheet; focus goes back
  // to the header Menu button when it closes.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const menuWasOpen = useRef(false);
  wideRef.current = layout.wide;
  const typingOnSell = useTypingOnSellShown();
  // layout_v2 point 9 (V2-4): the strip after a sale, kept in the sale-draft store.
  const lastSale = useLastSale();
  // It goes when the person leaves the Sell tab (Details, 30 in view mode opened from the strip, is still the
  // Sell tab: its Done comes back to the strip; so are How much (37) and How many (38), opened by a tile, whose
  // Back returns to Sell with nothing added). Leaving and coming back to Sell: gone.
  useEffect(() => {
    const onSell = [POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.HowMuchIsItem, POS_ROUTES.HowManyItem].includes(routeState.current) ||
      (routeState.current === POS_ROUTES.SaleRecorded && routeState.params?.viewFrom === "strip");
    if (!onSell) clearLastSale();
  }, [routeState]);
  // rules_global.sell_items_first 4: a salesperson must add items (no Amount, Next needs an item).
  const itemsRequired = useItemsRequired();
  // Wiring 92: while access is lost the full-screen state covers the app, which stays as it was below
  // (inert) so that access coming back returns the person to where they were.
  const accessLost = useAccessLost();
  const recordsQuestion = useLocalRecordsQuestion();
  const [sidebarCollapsed, toggleSidebar] = useSidebarCollapsed();
  // The Menu exists only in the phone layout: growing the window past 768px closes an open drawer.
  useEffect(() => { if (layout.wide) setMenuOpen(false); }, [layout.wide]);
  // Wide D9 is one screen on the 20 route: 55 opened on a wide window becomes 20 (no identical entry to go Back to).
  // The sheet is the phone's only (layout_v2 point 8): on wide it is not open.
  useEffect(() => {
    if (layout.wide && chargeDraft().chargeOpen) patchChargeDraft({ chargeOpen: undefined });
    if (layout.wide && routeState.current === POS_ROUTES.ReviewAndPay) commit(combinedSaleOn20);
  }, [layout.wide, routeState.current]);
  useBackHandler(menuOpen, () => setMenuOpen(false));
  useEffect(() => {
    if (menuWasOpen.current && !menuOpen) menuButtonRef.current?.focus?.();
    menuWasOpen.current = menuOpen;
  }, [menuOpen]);
  // On the phone the Menu opens first and the sheet after it, so the phone's Back closes the sheet first.
  useEffect(() => {
    if (!reopenShops) return;
    if (!layout.wide && !menuOpen) {
      setMenuOpen(true);
      return;
    }
    setShopsOpen(true);
    setReopenShops(false);
  }, [reopenShops, menuOpen, layout.wide]);

  // Back (on-screen or the phone's) from 16, 27 or 19 holding received MoMo leaves the draft: only
  // after Leave, and then to a fresh stack, so no received money stays in a hidden draft.
  function backFromScreen(backState) {
    const leaveTo = getLeaveOnBackRoute(routeRef.current);
    if (leaveTo) {
      leaveDraft(() => {
        // Leave drops the whole draft (wiring 16), the sale-draft store with it.
        dropSaleDraft();
        if (leaveTo === POS_ROUTES.Sell) return openSell();
        commit(createRouteState(leaveTo));
        setNotice("");
      });
      return;
    }
    // A screen with unsaved values of its own asks first; Back happens only after Leave.
    // Leave is the ordinary Back: a draft that Back keeps (45, 53: draft_survives_trip_away) stays kept.
    askLeaveGuard(() => {
      const left = routeRef.current;
      // layout_v2 point 8 step b: Back on the Review and pay sheet (its Back, the phone's back, the dim area)
      // closes it; Sell shows with the cart and the choice kept, and focus goes back to Next.
      if (left.current === POS_ROUTES.ReviewAndPay && !layout.wide) closeCharge();
      commit(backState);
      setNotice("");
      if (left.current === POS_ROUTES.AddShop && left.params?.fromShops) setReopenShops(true);
    });
  }

  // Sell opened from anywhere, on Items or the keypad as sellOpening.js says. push: over the page it was opened on
  // (Home's Sell button, the wide sidebar on every page); otherwise a fresh stack (the bottom bar, New sale).
  async function openSell({ push = false, viaSidebar = false } = {}) {
    // Without the right to sell nobody is asked who is selling: their start, Home.
    if (!can("sell")) return goToStart();
    const origin = routeRef.current;
    const onItems = await sellOpensOnItems();
    const enter = () => {
      if (routeRef.current !== origin) return;
      commit((current) => openedSell(push ? pushRoute(current, POS_ROUTES.Sell, viaSidebar ? { [VIA_SIDEBAR]: true } : {}) : createRouteState(POS_ROUTES.Sell), onItems));
      setNotice("");
    };
    if (onItems && askSellerFirst(enter)) return;
    enter();
  }

  function navigate(route, params = {}) {
    if (route === POS_ROUTES.Sell) return openSell({ push: true, viaSidebar: params[VIA_SIDEBAR] === true });
    if (!Object.values(POS_ROUTES).includes(route)) {
      throw new Error(`Unknown POS route: ${route}`);
    }
    // Cancel sale on 59 leaves the draft and goes to the start, Sell (layout_v2 point 12).
    if (route === POS_ROUTES.Home && params.toStart) {
      leaveDraft(() => { dropSaleDraft(); goToStart(); });
      return;
    }
    // Home (the Home slot's root) leaves the draft as before.
    if (route === POS_ROUTES.Home) {
      leaveDraft(() => { dropSaleDraft(); commit((current) => navigateState(current, route, params)); setNotice(""); });
      return;
    }
    // A MoMo pick from 16, 27 or 19 that needs no question (saved "Always: customer sends", or Phone
    // request is not on) never opens 61: Direct is applied on the screen that asked, so nothing flashes
    // and no history entry is added.
    if (route === POS_ROUTES.MoMoChoice && params.pickOnly && params.confirmAtDone && params.returnRoute) {
      const asker = routeRef.current;
      void getMerchantMomoSettings().then((settings) => settings, () => null).then((settings) => {
        const skipsAsking = settings && (settings.defaultMethod === "direct" || !PHONE_REQUEST_ENABLED);
        if (routeRef.current.current !== asker.current) return;
        if (skipsAsking) {
          commit((current) => returnFromMomoPickState(current, { ...params, momoMethod: "direct" }));
          setPickRemount((count) => count + 1);
        } else {
          commit((current) => navigateState(current, route, params));
        }
        setNotice("");
      });
      return;
    }
    // Home resets, a result screen (sale saved…) starts a fresh stack, anything else is pushed.
    commit((current) => navigateState(current, route, params));
    setNotice("");
  }

  function switchTab(route) {
    if (!Object.values(POS_ROUTES).includes(route)) {
      throw new Error(`Unknown POS route: ${route}`);
    }
    // Wiring 15: the Sell tab pressed on 15 itself is not a different tab; the draft stays.
    if (route === POS_ROUTES.Sell) {
      if ([POS_ROUTES.Sell, POS_ROUTES.SellWithItems, POS_ROUTES.ReviewAndPay].includes(routeRef.current.current)) return;
      void openSell();
      return;
    }
    const openRoot = () => {
      commit(createRouteState(route, route === POS_ROUTES.TodaysTransactions ? { [VIA_TAB]: true } : {}));
      setNotice("");
    };
    // layout_v2 point 6 (the 25 case): on 25 a kept received MoMo part (collectSplitDraft, in the route
    // params) asks the same Leave question as Back from 25; Leave drops the parts with the route state.
    const here = routeRef.current;
    if (here.current === POS_ROUTES.CollectPayment && getReceivedMomoOnScreen(here) > 0) {
      leaveDraft(openRoot);
      return;
    }
    // layout_v2 points 5 and 6: every other tab opens its root with a fresh stack and NEVER asks: the sale
    // in progress is in the sale-draft store, so it is not lost.
    openRoot();
  }

  // Back to the start, Sell (layout_v2 point 12): Done on 30, 31 and 28, the end of setup.
  function goToStart() {
    commit(startRouteState());
    setNotice("");
  }

  function navigateBack() {
    backFromScreen(backRoute);
  }

  // Return items on the sale that is showing (30 in view mode, or its credit view).
  function openReturn() {
    navigate(POS_ROUTES.SaleRecorded, { viewSaleId: routeRef.current.params.viewSaleId, returning: true });
  }
  // Only while a return is on screen: a save that ends after the person left writes on no other page.
  function keepReturnDraft(returnDraft) {
    if (routeRef.current.params.returning) updateCurrentParams({ returnDraft });
  }
  // Undo this return?: the return it is asked for, kept with the page of its sale in the same way.
  const undoAsk = {
    id: routeState.params.undoAsked ?? null,
    keep: (undoAsked) => { if (routeRef.current.params.viewSaleId) updateCurrentParams({ undoAsked }); }
  };

  // Signed in (74, 78) or Done on 76: back to the screen that opened the sign-in screens, or Home.
  function leaveAuthFlow() {
    commit(leaveAuthFlowState);
    setNotice("");
  }

  function returnToItemList() {
    commit(itemListState);
  }

  // saved: what recordStockArrived returned; the item list shows Undo for it (StockUndoStrip).
  function finishStock(saved) {
    releaseLeaveGuard();
    holdStockUndo(saved);
    commit((current) => withoutStockDraft(itemListState(current)));
  }

  // Done on Upload stock (96).
  function finishStockUpload() {
    commit((current) => afterStockUpload(current, itemListState));
  }

  // Wide D8 is one page on the 39 route: 40 or 42 open when the window grows past the phone layout
  // become 39 with that item selected in the pane (no identical entry to go Back to).
  useEffect(() => {
    if (!layout.wide) return;
    if (routeState.current !== POS_ROUTES.EditItem && routeState.current !== POS_ROUTES.DeleteItem) return;
    const itemId = routeState.params.itemId;
    commit((current) => {
      const list = itemListState(current);
      return { ...list, params: { ...list.params, itemsSelected: itemId } };
    });
  }, [layout.wide, routeState.current]);

  // Wide D13 is one page on the Settings route: 63, 64, 71, 82 or 86 opened from Settings when the window grows
  // past the phone layout become Settings with that section in the pane (an unsaved MoMo draft and 82's notice go along).
  useEffect(() => {
    if (!layout.wide || !settingsPaneState(routeState, routeState.current, routeState.params)) return;
    commit((current) => {
      const { momoSettingsDraft, staffNotice, staffAdded } = current.params;
      return settingsPaneState(current, current.current, { ...(momoSettingsDraft && { momoSettingsDraft }), ...(staffNotice && { staffNotice, staffAdded }) }) ?? current;
    });
  }, [layout.wide, routeState.current]);

  function updateCurrentParams(params) {
    commit((current) => replaceRoute(current, current.current, { ...current.params, ...params }));
  }

  function replaceCurrentRoute(route, params = {}) {
    commit((current) => replaceRoute(current, route, params));
    setNotice("");
  }

  function returnFromMomoPick(details) {
    if (!details.returnRoute) return;
    commit((current) => returnFromMomoPickState(current, details));
  }

  // Go back to an existing hub screen (16, 19) instead of stacking a copy (K4, E3).
  // If it is not in history, open it as before. On wide 82 is a pane of Settings: 84, 83 and 89 go back to it there.
  function returnTo(route, params = {}, predicate) {
    commit((current) => popToRoute(current, route, params, predicate) ?? (layout.wide ? settingsPaneState(current, route, params) : null) ?? pushRoute(current, route, params));
    setNotice("");
  }

  // 57 Cancel request and 59 Pay another way: back to the screen that opened MoMo (K9, K10).
  function returnToOrigin() {
    commit((current) => returnToMomoOrigin(current) ?? backRoute(current));
    setNotice("");
  }

  // From 36/52 the categories that reached the starter list come along, so 36 opened again from My
  // items 39 can show them as chips. Saved first: if it fails, setup is not marked complete.
  async function completePosSetup({ starterCategories } = {}) {
    if (Array.isArray(starterCategories) && starterCategories.length) await saveStarterCategories(starterCategories);
    await setPreference("posSetupCompleted", true);
    goToStart();
  }

  // layout_v2 point 4: the account sheet (AccountSheet.jsx, it replaces the Menu drawer 23) opens over the
  // current page. It is not navigation: the route state (history) and the sale draft are not touched, so
  // closing it shows the page exactly as it was.
  function openMenu() {
    setMenuOpen(true);
  }

  // Close (X), a tap on the dimmed page, Escape, or the phone's Back (useBackHandler below).
  function closeMenu() {
    setMenuOpen(false);
  }

  // A row (Settings, Sign in) closes the sheet and goes to that screen, pushed on the page the sheet was
  // opened from, so Back from it returns there with the sale draft in the store. The row for the page
  // already showing only closes the sheet.
  // A screen with unsaved values in its own state (Edit item, New item) asks first, as the sidebar does.
  function chooseFromMenu(target) {
    setMenuOpen(false);
    if (target === routeRef.current.current) return;
    askLeaveGuard(() => navigate(target));
  }

  // wide_layout (decided 21 Nov 2026): a sidebar or rail tap is a Menu choice, not a bottom-bar tab. It
  // pushes the destination, so the draft stays in history and Back returns to it (marked VIA_SIDEBAR so
  // Owed's Back does too, routes.js); Home follows the header Home rule (leaves the draft, asking first
  // when MoMo was received); the page already showing does nothing.
  // A screen with unsaved values (useLeaveGuard) asks first when the push would drop them; Home goes
  // through leaveDraft, which asks once.
  function chooseFromSidebar(target) {
    if (isSidebarPageShowing(routeRef.current, target)) return;
    const go = () => navigate(target, { [VIA_SIDEBAR]: true });
    if (target === POS_ROUTES.Home) go();
    else askLeaveGuard(go);
  }

  // D11: attemptId comes from the screen (useSaveAttempt) and is passed to every writer.
  async function saveDebtCollection(debtId, parts, attemptId) {
    const result = await withSaveModule("debts", ({ recordDebtCollection }) => recordDebtCollection({ debtId, parts, attemptId }));
    navigate(POS_ROUTES.PaymentReceived, result);
  }

  async function saveCustomerContact(details) {
    return withSaveModule("customerContact", ({ saveCustomerContact: persistCustomerContact }) => persistCustomerContact(details));
  }

  // SAVECREDIT / SAVE19 signature step (16 Nov 2026): the credit is already saved. When THAT credit
  // event needed a signature when it was saved (signatureRequired, decided by its own amount and the
  // threshold), 72 opens first (a fresh stack), then SIGNED goes on
  // to `route`. Below the threshold, straight to `route`.
  function continueAfterCredit(event, route, params) {
    if (event?.id && event.signatureRequired === true) {
      navigate(POS_ROUTES.CustomerSignature, { transactionId: event.id, next: { route, params } });
      return;
    }
    navigate(route, params);
  }

  // SIGNED: Done, Skip for now, Back or the phone back on 72.
  function finishSignature() {
    commit((current) => signedState(current));
    setNotice("");
  }

  async function saveCreditSale(details) {
    if (details.manualDebt) {
      const manualDebtResult = await withSaveModule("debtLedger", ({ recordManualDebt }) => recordManualDebt({
        customerId: details.customer?.id ?? details.customerId,
        debtId: details.debtId,
        name: details.customer?.name ?? details.customerName ?? "",
        phone: details.customer?.phone ?? "",
        ghanaCardNumber: details.customer?.ghanaCardNumber ?? "",
        amountPesewas: details.amountPesewas,
        initialPaymentPesewas: details.initialPaymentPesewas ?? 0,
        initialPaymentParts: details.initialPaymentParts ?? null,
        paymentMethod: details.paymentMethod ?? "cash",
        note: details.note ?? "",
        dueDate: details.dueDate ?? "",
        installmentPlan: details.installmentPlan ?? null,
        takenOn: details.takenOn ?? "",
        customerPriceLevelId: details.customer?.priceLevelId,
        customerAllowedPriceLevelIds: details.customer?.allowedPriceLevelIds,
        attemptId: details.attemptId,
        now: Date.now()
      }));
      continueAfterCredit(manualDebtResult.event, POS_ROUTES.ManualDebtSaved, { ...details, manualDebtResult });
      return;
    }
    const priceLevelId = await saleLevelForSave();
    const creditResult = await withSaveModule("debts", ({ recordCreditSale }) => recordCreditSale({
      amountPesewas: details.amountPesewas,
      customerId: details.customer?.id || undefined,
      name: details.customer?.name ?? "",
      phone: details.customer?.phone ?? "",
      ghanaCardNumber: details.customer?.ghanaCardNumber ?? "",
      dueDate: details.dueDate ?? "",
      installmentPlan: details.installmentPlan ?? null,
      initialPaymentPesewas: details.initialPaymentPesewas ?? 0,
      initialPaymentParts: details.initialPaymentParts ?? null,
      paymentMethod: details.paymentMethod ?? "cash",
      note: details.itemDescription ?? details.saleItems?.map((item) =>
        nameWithQuantity(item.name, item.quantityMilli, item.unit)
      ).join(", ") ?? "Sale",
      saleItems: details.saleItems,
      creditReason: getSaleCreditReason(details),
      customerPriceLevelId: details.customer?.priceLevelId,
      customerAllowedPriceLevelIds: details.customer?.allowedPriceLevelIds,
      priceLevelId,
      attemptId: details.attemptId
    }));
    continueAfterCredit(creditResult.saleTransaction, POS_ROUTES.CreditSaved, { ...details, creditResult });
  }

  async function saveSplitSale(details) {
    const owePart = details.parts?.find((part) => part.paymentMethod === "owe");
    const priceLevelId = await saleLevelForSave();
    if (owePart) {
      const paidParts = details.parts.filter((part) => part.paymentMethod !== "owe");
      const creditResult = await withSaveModule("debts", ({ recordCreditSale }) => recordCreditSale({
        amountPesewas: details.amountPesewas,
        customerId: details.customer?.id || undefined,
        name: details.customer?.name ?? "",
        phone: details.customer?.phone ?? "",
        ghanaCardNumber: details.customer?.ghanaCardNumber ?? "",
        dueDate: details.dueDate ?? "",
        installmentPlan: details.installmentPlan ?? null,
        initialPaymentPesewas: paidParts.reduce((sum, part) => sum + part.amountPesewas, 0),
        initialPaymentParts: paidParts,
        paymentMethod: paidParts.some((part) => part.paymentMethod === "momo") ? "momo" : "cash",
        // The same note as the plain credit path: each item with its quantity ("Sugar × 2.5 kg").
        note: details.saleItems?.map((item) => nameWithQuantity(item.name, item.quantityMilli, item.unit)).join(", ") || "Sale",
        saleItems: details.saleItems ?? [],
        // Wiring 18 split: the reason held in the draft is saved with the credit on Done on 16.
        creditReason: getSaleCreditReason(details),
        customerPriceLevelId: details.customer?.priceLevelId,
        customerAllowedPriceLevelIds: details.customer?.allowedPriceLevelIds,
        priceLevelId,
        attemptId: details.attemptId
      }));
      // Wiring 16 (11 Nov 2026): money received today (a Cash or MoMo part above zero) ends on 30;
      // a split owed in full ends on 31 Saved as credit, as a plain credit sale from 15 does.
      // Both are result screens: the stack starts fresh, so the phone back goes Home.
      const receivedTodayPesewas = paidParts.reduce((sum, part) => sum + (part.amountPesewas > 0 ? part.amountPesewas : 0), 0);
      // flow=split (16 Nov 2026): the credit is saved here, on Done on 16; 72 opens now when the Owe part
      // is at or above the threshold, then 30 or 31 as before.
      if (receivedTodayPesewas === 0) {
        continueAfterCredit(creditResult.saleTransaction, POS_ROUTES.CreditSaved, { ...details, creditResult });
        return;
      }
      continueAfterCredit(creditResult.saleTransaction, POS_ROUTES.SaleRecorded, { transaction: creditResult.saleTransaction, creditResult });
      return;
    }
    const transaction = await recordCashSale({ ...details, priceLevelId });
    afterRecordedSale(transaction);
  }

  // layout_v2 point 9 (V2-4) THE STRIP: on the phone a cash sale, a merchant-confirmed MoMo sale or a Cash + MoMo
  // split with no Owe part is saved as today, then 30 is NOT shown: Sell opens with the cart empty (the draft ends
  // here, as on 30) and the strip above its bar. A phone-request (verified) MoMo part keeps 30 (isViewableSale);
  // every credit sale keeps 30 or 31 (saveCreditSale, the Owe path of saveSplitSale). Wide keeps 30 (point 13).
  function afterRecordedSale(transaction) {
    if (layout.wide || !isViewableSale(transaction)) {
      navigate(POS_ROUTES.SaleRecorded, { transaction });
      return;
    }
    showLastSale(transaction);
    goToStart();
  }

  async function saveDirectMomoSale(details) {
    const transaction = await recordCashSale({
      amountPesewas: details.amountPesewas,
      cashReceivedPesewas: 0,
      momoReceivedPesewas: details.amountPesewas,
      saleItems: details.saleItems ?? [],
      parts: [{ paymentMethod: "momo", amountPesewas: details.amountPesewas, verification: details.verification }],
      priceLevelId: await saleLevelForSave(),
      attemptId: details.attemptId
    });
    afterRecordedSale(transaction);
  }

  async function saveDirectMomoCollection(details) {
    await saveDebtCollection(details.debtId, [{ paymentMethod: "momo", amountPesewas: details.amountPesewas, verification: details.verification }], details.attemptId);
  }

  async function saveExpense(details) {
    const result = await withSaveModule("suppliers", ({ recordExpense }) => recordExpense(details));
    switchTab(POS_ROUTES.Home);
    setNotice(spentSavedNotice(result));
  }

  async function saveStockExpense(details) {
    const result = await withSaveModule("suppliers", ({ recordExpense }) => recordExpense({
      ...details
    }));
    releaseLeaveGuard();
    switchTab(POS_ROUTES.Home);
    setNotice(stockSavedNotice(result));
  }

  async function paySupplier(supplierId, amountPesewas, paidWith) {
    await withSaveModule("suppliers", ({ recordSupplierPayment }) => recordSupplierPayment({ supplierId, amountPesewas, paidWith }));
  }

  async function saveSupplier(details) {
    await withSaveModule("suppliers", ({ updateSupplier }) => updateSupplier(details));
  }

  // The page that is drawn: the screen showing, except on wide while Collect (25) is open. There 25 is a dialog
  // (collectDialog below) and the page behind it is the page it was opened from (rules_global.wide_v2 I): Home, Owed or
  // 29, the same element in the same place, so it keeps its scroll and what was typed in it.
  const collectOnWide = layout.wide && routeState.current === POS_ROUTES.CollectPayment;
  const collectOpener = collectOnWide ? screenBelow(routeState) : null;
  const pageState = !collectOnWide ? routeState
    : COLLECT_OPENERS.has(collectOpener?.current) ? collectOpener : createRouteState(POS_ROUTES.Home);
  const route = pageState.current;
  // No page of the shop that is open while his first own one is loading; the sign-in screens stay.
  const loadingFirstShop = viewerStage === "waiting" && !AUTH_FLOW_ROUTES.has(route);
  const [topName, setTopName] = useState(null);
  const shownName = topName ?? shopName;
  const reconnecting = route === POS_ROUTES.ReconnectShop;
  const hidePhoneHeader = route === POS_ROUTES.SignIn || reconnecting;
  const showResend = !accessLost && !hidePhoneHeader && route !== POS_ROUTES.ChoosePin;
  // 82 as the pane of Settings on wide.
  const staffPane = layout.wide && route === POS_ROUTES.SettingsProfitTools && pageState.params?.settingsSection === "staff";
  useEffect(() => {
    // The owner who may only look (viewer) gets the newest figures there too; his run only pulls (engine.js).
    if (!blocked && ((viewerStage && route === POS_ROUTES.MyMoney) || (isOwnerSession() && (route === POS_ROUTES.MyMoney || route === POS_ROUTES.StaffAndDevices || staffPane)))) {
      const shopId = currentShopId();
      if (shopId) void startShopSync(shopId).run("ownerView");
    }
  }, [route, blocked, staffPane]);
  // Shared phone (87, 88): who is selling. A touch, a key or a navigation is activity for the 5-minute
  // idle lock (src/sync/sellingAs.js).
  const sellerList = useSellerList();
  const sellingAs = useSellingAs();
  // The Menu and sidebar rows that are the owner's alone (More details).
  const ownerAlone = useOtherSellerChosen() === false;
  const pinSeller = sellingAs.pinFor ? sellerList.sellers.find((seller) => seller.userId === sellingAs.pinFor && seller.pinSet) ?? null : null;
  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    window.addEventListener("pointerdown", noteActivity, true);
    window.addEventListener("keydown", noteActivity, true);
    return () => {
      window.removeEventListener("pointerdown", noteActivity, true);
      window.removeEventListener("keydown", noteActivity, true);
    };
  }, []);
  useEffect(() => { noteActivity(); }, [routeState]);
  // The phone's Back on 88 is its Back, on 87 its Close: the screen that is waiting to save is never
  // left behind the question.
  useBackHandler(sellerList.shared && sellingAs.asking, () => (pinSeller ? backToWhoIsSelling() : closeWhoIsSelling()));
  const isSetupFlow = route === POS_ROUTES.HowDoYouWantToSell ||
    route === POS_ROUTES.WhatDoYouSell ||
    route === POS_ROUTES.MoreCategories ||
    (route === POS_ROUTES.YourStarterListGrouped) ||
    (route === POS_ROUTES.YourStarterList && routeState.params.setupFlow === true) ||
    (route === POS_ROUTES.NewItem && routeState.params.setupFlow === true);
  const isCollectSheet = route === POS_ROUTES.CollectPayment;
  // wide_v2 D: the first-run screens are in the panel too.
  const taskColumn = layout.wide && (TASK_COLUMN_ROUTES.has(route) || isSetupFlow);
  // 72 and 73: the phone is in the customer's hand. No Menu button; the header keeps its Home tile,
  // as on 29 and in the prototype. The side menu stays on wide screens.
  const isCustomerScreen = route === POS_ROUTES.CustomerSignature || route === POS_ROUTES.CustomerRecordView;
  const isFocusedCollectionScreen = (route === POS_ROUTES.SplitPayment && Boolean(routeState.params.debtId)) || [
    POS_ROUTES.CollectPayPart,
    POS_ROUTES.PaymentReceived,
    POS_ROUTES.DebtorDetail
  ].includes(route);
  // Wide D9 (wide_layout.screens["20 and 55 Sell with items"]): 20 and 55 drawn as one screen. On the 55
  // route its Back is 20's Back with the current cart, and cart changes reach the 20 below too.
  const combinedBelow = routeState.history.at(-1);
  // Phone 55 (the Review and pay sheet): the Sell screen right below it, drawn with its draft as it showed.
  const sellBelowCharge = !layout.wide && route === POS_ROUTES.ReviewAndPay &&
    (combinedBelow?.current === POS_ROUTES.Sell || combinedBelow?.current === POS_ROUTES.SellWithItems)
    ? withSaleDraft({ current: combinedBelow.current, params: combinedBelow.params ?? {} })
    : null;
  const itemDialogOverD9 = layout.wide && (route === POS_ROUTES.HowMuchIsItem || route === POS_ROUTES.HowManyItem) &&
    (combinedBelow?.current === POS_ROUTES.SellWithItems || combinedBelow?.current === POS_ROUTES.ReviewAndPay);
  function combinedSale(params, { background = false } = {}) {
    const on55 = route === POS_ROUTES.ReviewAndPay;
    const back = on55 ? () => backFromScreen(backFromCombinedSale) : navigateBack;
    return (
      <SellWithItemsWide
        params={params}
        layout={layout}
        itemsRequired={itemsRequired}
        background={background}
        topNote={background ? null : <LocalRecordsNote wide />}
        onBack={back}
        onOtherAmount={() => commit(amountFromItems)}
        onNavigate={navigate}
        onUpdateParams={on55 ? (patch) => commit((current) => updateCombinedSaleParams(current, patch)) : updateCurrentParams}
        onSaveSale={saveSplitSale}
      />
    );
  }
  // layout_v2 point 9: the strip, phone only (no strip on wide, point 13). Details opens 30 in view mode on top of
  // Sell (pushed, so its Done and Back return here with the strip).
  const saleStrip = !layout.wide && lastSale ? (
    <SaleStrip
      lastSale={lastSale}
      shopName={shopName}
      onDetails={() => navigate(POS_ROUTES.SaleRecorded, { viewSaleId: lastSale.transactionId, viewFrom: "strip" })}
    />
  ) : null;
  // rules_global.new_version_message: on Home only. Its file also looks for a new version, on every page.
  const NewVersionMessage = useLazyPart("newVersion", "NewVersionMessage", setupReady);
  const newVersion = NewVersionMessage && <NewVersionMessage state={routeState} wide={layout.wide} />;
  // Point 5: its row once the card has scrolled away, over the top of the page area.
  const NewVersionRow = useLazyPart("newVersion", "NewVersionRow", setupReady);
  const content = route === POS_ROUTES.Sell && routeState.params[START_ROOT] ? (
    // The start is being read (20 or 15): nothing of Sell is drawn until the shop is known.
    <PosPage><p role="status">{t("app.loadingScreen")}</p></PosPage>
  ) : route === POS_ROUTES.Home && viewerStage ? (
    <ViewerHome layout={layout} onTopName={setTopName} onNavigate={navigate} newVersion={newVersion} />
  ) : viewerStage && route === POS_ROUTES.UndoneAndChanged ? (
    <ViewerChanges layout={layout} onTopName={setTopName} onBack={navigateBack} />
  ) : route === POS_ROUTES.Home ? (
    <Home
      onNavigate={navigate}
      notice={notice}
      shopName={shopName}
      layout={layout}
      newVersion={newVersion}
      topNote={<LocalRecordsNote wide={layout.wide} />}
      setupCard={<SetupChecklistSlot onNavigate={navigate} wide={layout.wide} />}
    />
  ) : route === POS_ROUTES.HowDoYouWantToSell ? (
    <HowDoYouWantToSell onNavigate={navigate} onCompleteSetup={completePosSetup} />
  ) : route === POS_ROUTES.WhatDoYouSell ? (
    <WhatDoYouSell selected={setupCategories} onSelectedChange={setSetupCategories} onBack={navigateBack} onNavigate={navigate} onCompleteSetup={completePosSetup} />
  ) : route === POS_ROUTES.MoreCategories ? (
    <MoreCategories selected={setupCategories} onSelectedChange={setSetupCategories} onBack={navigateBack} onDone={navigateBack} />
  ) : itemDialogOverD9 ? (
    // Wiring 20 "Wide keyboard": 37 and 38 are dialogs over D9 (the routes stay); Escape or a click on
    // the dark background is Back. D9 behind is the screen below, drawn inert.
    <>
      <div inert aria-hidden="true" className="contents">
        {/* With its draft: with an empty cart it would read the order of the tiles again during a sale
            (rules_global.sell_tiles_four point 10). */}
        <PageBackContext.Provider value={wideBackShown(screenBelow(routeState))}>
          {combinedSale(withSaleDraft({ current: combinedBelow.current, params: combinedBelow.params ?? {} }).params, { background: true })}
        </PageBackContext.Provider>
      </div>
      <WideDialog
        label={t(route === POS_ROUTES.HowMuchIsItem ? "setup.priceTitle" : quantityTitleKey(routeState.params.product), { name: routeState.params.product?.name ?? "" })}
        onClose={navigateBack}
      >
        {route === POS_ROUTES.HowMuchIsItem
          ? <HowMuchIsItem dialog params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} />
          : <HowManyItem dialog params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} />}
      </WideDialog>
    </>
  ) : route === POS_ROUTES.HowMuchIsItem ? (
    <HowMuchIsItem params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.HowManyItem ? (
    <HowManyItem params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.SplitPayment && routeState.params.installmentSplit ? (
    <InstallmentSplitPayment params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} onNavigate={navigate} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.SplitPayment && routeState.params.debtId ? (
    <CollectSplitPayment params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} onRecordCollection={saveDebtCollection} />
  ) : route === POS_ROUTES.SplitPayment ? (
    <SaleSplitPayment params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} onSaveSale={saveSplitSale} />
  ) : route === POS_ROUTES.SettingsProfitTools || (layout.wide && (route === POS_ROUTES.AddViewer || route === POS_ROUTES.ViewerMember)) ? (
    <SettingsProfitTools
      staffPage={route === POS_ROUTES.SettingsProfitTools ? undefined : route}
      onReturnTo={returnTo}
      shopName={shopName}
      savedShopName={savedShopName}
      onShopNameChange={(name) => { setShopName(name); setSavedShopName(name); }}
      onBack={navigateBack}
      onOpenBackup={() => navigate(POS_ROUTES.BackupRestore)}
      onOpenMomoSettings={() => navigate(POS_ROUTES.PaymentSettings)}
      onOpenPlan={() => navigate(POS_ROUTES.MyPlan)}
      onNavigate={navigate}
      params={routeState.params}
      onUpdateParams={updateCurrentParams}
      layoutMode={layout.mode}
      subscriptionEnabled={FEATURE_FLAGS.SHOW_SUBSCRIPTION_FEATURE}
      hasActiveSubscription={hasActiveSubscription}
      subscriptionExpiry={subscriptionExpiry}
      trialActive={trialActive}
      trialExpiry={trialExpiry}
    />
  ) : route === POS_ROUTES.MoMoChoice ? (
    <MoMoChoice params={routeState.params} onBack={navigateBack} onNavigate={navigate} onReplace={replaceCurrentRoute} onPick={(details) => returnFromMomoPick(details)} />
  ) : route === POS_ROUTES.MoMoDirect ? (
    <MoMoDirect
    params={routeState.params}
    onBack={navigateBack}
    onSetUpNumber={() => navigate(POS_ROUTES.PaymentSettings, { setUpNumber: true })}
    onConfirm={(details) => {
      if (details.pickOnly) {
        returnFromMomoPick({ ...details, momoMethod: "direct", verification: "merchant_confirmed" });
        return;
      }
      const save = details.debtId ? saveDirectMomoCollection(details) : saveDirectMomoSale(details);
      return save.catch((error) => {
        console.error("Could not save direct MoMo payment.", error);
        throw error;
      });
    }}
    onPick={(details) => {
      // MOMO16: Received on 62 after Done on 16, Received on 27 or Save plan on 19. The screen gets
      // its draft back with the Direct part received (locked) and commits once; a failed commit
      // leaves the draft there with the part still locked.
      const target = details.confirmFor && CONFIRM_RETURNS[details.confirmFor];
      if (target) {
        returnTo(target.route, { ...details.confirmedParams, commitNow: true }, target.matches);
        return;
      }
      returnFromMomoPick(details);
    }}
    />
  ) : route === POS_ROUTES.PaymentSettings ? (
    <PaymentSettings params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.MoMoSetup ? (
    <MoMoSetup params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} shopName={shopName} />
  ) : route === POS_ROUTES.MoMoPayment ? (
    <MoMoPayment params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.MoMoWaiting ? (
    <MoMoWaiting
      params={routeState.params}
      onCancel={() => {
        returnToOrigin();
      }}
    />
  ) : route === POS_ROUTES.MoMoCode ? (
    <MoMoCode params={routeState.params} onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.MoMoNotCompleted ? (
    <MoMoNotCompleted params={routeState.params} onPayAnotherWay={returnToOrigin} onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.BackupRestore ? (
    <BackupRestore onBack={navigateBack} />
  ) : route === POS_ROUTES.MyPlan ? (
    <MyPlan
      expiry={subscriptionExpiry}
      onBack={navigateBack}
      onNavigate={navigate}
      subscriptionExpiry={subscriptionExpiry}
      trialActive={trialActive}
      trialExpiry={trialExpiry}
    />
  ) : route === POS_ROUTES.PlanPayMethod ? (
    <PlanPayMethod onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.PlanPayCash ? (
    <PlanPayCash onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.PlanPayMoMo ? (
    <PlanPayMoMo onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.PlanPayPhone ? (
    <PlanPayPhone onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.PlanPaymentResult ? (
    <PlanPaymentResult params={routeState.params} onNavigate={navigate} />
  ) : route === POS_ROUTES.SignIn ? (
    <SignIn params={routeState.params} onBack={routeState.history.length ? navigateBack : undefined} onNavigate={navigate} onSignedIn={leaveAuthFlow} />
  ) : route === POS_ROUTES.ReconnectShop ? (
    <ReconnectShop
      owner={routeState.params.owner}
      onBack={() => { commit((current) => backToSignInState(current, { phone: routeState.params.owner.ownerPhone })); setNotice(""); }}
      onReconnected={goToStart}
    />
  ) : route === POS_ROUTES.ForgotPin ? (
    <ForgotPin params={routeState.params} onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.ChoosePin ? (
    <ChoosePin params={routeState.params} onBack={routeState.history.length ? navigateBack : undefined} onNavigate={navigate} onSignedIn={leaveAuthFlow} onSignInAgain={(params) => { commit((current) => signInAgainState(current, params)); setNotice(""); }} />
  ) : route === POS_ROUTES.ConnectShop ? (
    <ConnectShop onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.RecoveryCode ? (
    // thenSignIn: the PIN is saved but the shop could not be opened; Sign in then says why (failure).
    routeState.params?.notSignedIn === true || routeState.params?.thenSignIn === true
      ? <RecoveryCode notSignedIn={routeState.params.notSignedIn === true} onDone={() => { commit((current) => backToSignInState(current, recoveryDoneParams(routeState.params))); setNotice(""); }} />
      : <RecoveryCode onDone={leaveAuthFlow} />
  ) : route === POS_ROUTES.NotSent ? (
    <NotSent onBack={navigateBack} onHome={goToStart} />
  ) : route === POS_ROUTES.StaffAndDevices ? (
    <StaffAndDevices params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.AddSalesperson ? (
    <AddSalesperson onBack={navigateBack} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.StaffMember ? (
    <StaffMember params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.AddViewer ? (
    <AddViewer onBack={navigateBack} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.ViewerMember ? (
    <ViewerMember params={routeState.params} onBack={navigateBack} onReturnTo={returnTo} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.StaffPhone ? (
    <StaffPhone params={routeState.params} onBack={navigateBack} onNavigate={navigate} onReturnTo={returnTo} />
  ) : route === POS_ROUTES.AddShop ? (
    <AddShop onBack={navigateBack} />
  ) : route === POS_ROUTES.PriceLevels ? (
    <PriceLevels onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.PriceLevel ? (
    <PriceLevel key={routeState.params.levelId ?? "new"} levelId={routeState.params.levelId} onBack={navigateBack} />
  ) : route === POS_ROUTES.Sell ? (
    <Sell
      params={routeState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      onUpdateParams={updateCurrentParams}
      layout={layout}
      strip={saleStrip}
      topNote={<LocalRecordsNote wide={layout.wide} />}
    />
  ) : layout.wide && (route === POS_ROUTES.SellWithItems || route === POS_ROUTES.ReviewAndPay) ? (
    // Wide D9: 20 and 55 are one screen, on either route (55 when the window was widened on it).
    combinedSale(routeState.params)
  ) : route === POS_ROUTES.SellWithItems ? (
    <SellWithItems
      itemsRequired={itemsRequired}
      onAmount={() => commit(amountFromItems)}
      params={routeState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      onUpdateParams={updateCurrentParams}
      strip={saleStrip}
      topNote={<LocalRecordsNote />}
    />
  ) : route === POS_ROUTES.ReviewAndPay ? (
    // layout_v2 point 8 step b: on the phone 55 is a sheet over Sell. Sell (the 20 or 15 that opened it, with its
    // draft) is drawn below, inert and hidden from screen readers; it takes no keys and writes nothing.
    <>
      {sellBelowCharge && (
        <div inert aria-hidden="true" data-charge-behind="" className="contents">
          {sellBelowCharge.current === POS_ROUTES.Sell
            ? <Sell background params={sellBelowCharge.params} onNavigate={() => {}} layout={layout} />
            : <SellWithItems background itemsRequired={itemsRequired} params={sellBelowCharge.params} onAmount={() => {}} onNavigate={() => {}} onUpdateParams={() => {}} />}
        </div>
      )}
      <ReviewAndPay
        sheet
        params={routeState.params}
        onBack={navigateBack}
        onNavigate={navigate}
        onUpdateParams={updateCurrentParams}
        onSaveSale={saveSplitSale}
      />
    </>
  ) : route === POS_ROUTES.SaleRecorded && routeState.params.returning ? (
    // Return items (2.5.0), pushed on the sale it returns: Back and Done go back to that sale.
    <ReturnScreens key={routeState.params.viewSaleId} saleId={routeState.params.viewSaleId} draft={routeState.params.returnDraft} onDraft={keepReturnDraft} undoAsk={undoAsk} onBack={navigateBack} />
  ) : route === POS_ROUTES.SaleRecorded && routeState.params.viewSaleId ? (
    // layout_v2 points 9 and 11: 30 in view mode, pushed on Sell (the strip's Details) or 24 (a row); Done is Back.
    // viewCredit: a credit sale, pushed on the customer's page (29/43).
    routeState.params.viewCredit
      ? <CreditSaleView key={routeState.params.viewSaleId} saleId={routeState.params.viewSaleId} shopName={shopName} undoAsk={undoAsk} onBack={navigateBack} onReturn={openReturn} />
      : <SaleRecordedView key={routeState.params.viewSaleId} saleId={routeState.params.viewSaleId} shopName={shopName} undoAsk={undoAsk} onDone={navigateBack} onReturn={openReturn} />
  ) : route === POS_ROUTES.SaleRecorded ? (
    <SaleRecorded
      creditResult={routeState.params.creditResult}
      transaction={routeState.params.transaction}
      shopName={shopName}
      onDone={goToStart}
      onNewSale={() => switchTab(POS_ROUTES.Sell)}
    />
  ) : route === POS_ROUTES.MyMoney ? (
    <MyMoney onNavigate={navigate} onTopName={setTopName} layout={layout} params={routeState.params} />
  ) : route === POS_ROUTES.TodaysTransactions ? (
    // layout_v2 point 11: a tappable row opens 30 in view mode, pushed on 24; 24 keeps its scroll. On wide a row
    // of the table does the same (returns 2.5.0: a laptop reaches the sale to return).
    <TodaysTransactions
      onBack={navigateBack}
      layout={layout}
      restoreScroll={routeState.params.scrollTop}
      restoreShown={routeState.params.shownRows}
      fromTab={routeState.params[VIA_TAB] === true}
      onOpenSale={(saleId, shownRows) => {
        const scrollTop = globalThis.document?.querySelector?.("[data-page-area]")?.scrollTop ?? 0;
        updateCurrentParams({ scrollTop, shownRows });
        navigate(POS_ROUTES.SaleRecorded, { viewSaleId: saleId, viewFrom: "24" });
      }}
    />
  ) : isCollectSheet ? (
    <>
      <Home onNavigate={navigate} notice={notice} shopName={shopName} layout={layout} topNote={<LocalRecordsNote wide={layout.wide} />} setupCard={<SetupChecklistSlot onNavigate={navigate} wide={layout.wide} />} />
      <CollectPayment
        params={routeState.params}
        onClose={navigateBack}
        onNavigate={navigate}
        onUpdateParams={updateCurrentParams}
        onRecordCollection={saveDebtCollection}
      />
    </>
  ) : route === POS_ROUTES.CollectPayPart ? (
    <CollectPayPart
      params={routeState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      onUpdateParams={updateCurrentParams}
      onRecordCollection={saveDebtCollection}
    />
  ) : route === POS_ROUTES.PaymentReceived ? (
    <PaymentReceived
      params={routeState.params}
      onHome={goToStart}
      onNavigate={navigate}
      onSaveCustomerContact={saveCustomerContact}
      shopName={shopName}
    />
  ) : route === POS_ROUTES.DebtorDetail ? (
    <DebtorDetail
      params={pageState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      shopName={shopName}
      onSaveCustomerContact={saveCustomerContact}
      onCollect={(debt) => navigate(POS_ROUTES.CollectPayment, { debtId: debt.id, customerName: debt.customerName ?? debt.customer_name })}
    />
  ) : route === POS_ROUTES.PeopleWhoOweYou ? (
    <PeopleWhoOweYou
      onBack={!layout.wide && backGoesHome(routeState) ? goToStart : navigateBack}
      onNavigate={navigate}
      shopName={shopName}
      onCollect={(debt) => navigate(POS_ROUTES.CollectPayment, { debtId: debt.id, customerName: debt.customerName })}
      layout={layout}
      params={pageState.params}
      // Behind Collect the params on screen are the sheet's, not Owed's.
      onUpdateParams={pageState === routeState ? updateCurrentParams : undefined}
      // D3: the selected person, the 29/43 screen itself in a pane (no Back, no Done); every action
      // goes where the phone screen sends it.
      renderDetail={(person) => (
        <DebtorDetail
          key={person.customerId || person.customerName}
          embedded
          params={person}
          onBack={() => {}}
          onNavigate={navigate}
          shopName={shopName}
          onSaveCustomerContact={saveCustomerContact}
          onCollect={(debt) => navigate(POS_ROUTES.CollectPayment, { debtId: debt.id, customerName: debt.customerName ?? debt.customer_name })}
        />
      )}
    />
  ) : route === POS_ROUTES.Customers ? (
    <Customers params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} onSaveCustomerContact={saveCustomerContact} layout={layout} />
  ) : route === POS_ROUTES.ManualDebtAmount ? (
    <ManualDebtAmount
      params={routeState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      onUpdateParams={updateCurrentParams}
      onSaveManualDebt={saveCreditSale}
    />
  ) : route === POS_ROUTES.ManualDebtSaved ? (
    <ManualDebtSaved
      params={routeState.params}
      onDone={() => switchTab(POS_ROUTES.PeopleWhoOweYou)}
      onNavigate={navigate}
      onSaveCustomerContact={saveCustomerContact}
      shopName={shopName}
    />
  ) : route === POS_ROUTES.CustomerSignature ? (
    <CustomerSignature params={routeState.params} onFinish={finishSignature} shopName={shopName} />
  ) : route === POS_ROUTES.CustomerRecordView ? (
    <CustomerRecordView params={routeState.params} onBack={navigateBack} onBackToShop={goToStart} />
  ) : route === POS_ROUTES.SpentMoney ? (
    <SpentMoney params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} onSave={saveExpense} />
  ) : route === POS_ROUTES.StockOnCredit ? (
    <StockOnCredit params={routeState.params} onBack={navigateBack} onUpdateParams={updateCurrentParams} onSaveExpense={saveStockExpense} />
  ) : route === POS_ROUTES.YouOweSuppliers ? (
    <YouOweSuppliers onBack={navigateBack} onNavigate={navigate} onPay={paySupplier} onSaveSupplier={can("record_expenses") ? saveSupplier : null} />
  ) : route === POS_ROUTES.StockArrived ? (
    <StockArrived params={routeState.params} onBack={navigateBack} onSaved={finishStock} onUpload={() => navigate(POS_ROUTES.UploadStock)} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.CountStock ? (
    <CountStock onBack={navigateBack} onSaved={returnToItemList} />
  ) : route === POS_ROUTES.UploadItems ? (
    <UploadItems params={routeState.params} shopName={shopName} onBack={navigateBack} onDone={() => returnToItemList()} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.UploadStock ? (
    <UploadItems key="stock" kind="stock" params={routeState.params} shopName={shopName} onBack={navigateBack} onDone={finishStockUpload} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.ItemDeliveries ? (
    <ItemDeliveries key={routeState.params.itemId} itemId={routeState.params.itemId} onBack={navigateBack} />
  ) : route === POS_ROUTES.MoreDetails ? (
    <MoreDetails onBack={navigateBack} onNavigate={navigate} />
  ) : route === POS_ROUTES.WhatSells ? (
    <WhatSells params={routeState.params} onBack={navigateBack} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.CustomersAndSellers ? (
    <CustomersAndSellers params={routeState.params} onBack={navigateBack} onUpdateParams={updateCurrentParams} />
  ) : route === POS_ROUTES.HowMyStockFared ? (
    <HowMyStockFared params={routeState.params} onBack={navigateBack} onNavigate={navigate} onUpdateParams={updateCurrentParams} />
  ) : [
    POS_ROUTES.MyItems,
    POS_ROUTES.NewItem,
    POS_ROUTES.EditItem,
    POS_ROUTES.DeleteItem,
    POS_ROUTES.YourStarterList,
    POS_ROUTES.YourStarterListGrouped
  ].includes(route) ? (
    <ItemScreens
      route={route}
      params={routeState.params}
      onBack={navigateBack}
      phoneListBack={phoneItemsBackShown(routeState)}
      onNavigate={navigate}
      onReturnToItems={returnToItemList}
      onCompleteSetup={completePosSetup}
      onUpdateParams={updateCurrentParams}
      wide={layout.wide}
      layoutMode={layout.mode}
    />
  ) : [
    POS_ROUTES.WhoOwesYou,
    POS_ROUTES.NewPerson,
    POS_ROUTES.WhenWillTheyPay,
    POS_ROUTES.ALittleAtATime,
    POS_ROUTES.CreditSaved
  ].includes(route) ? (
    <CreditScreens
      route={route}
      params={routeState.params}
      onBack={navigateBack}
      onNavigate={navigate}
      onUpdateParams={updateCurrentParams}
      onReturnToSplit={(details) => returnTo(POS_ROUTES.SplitPayment, details, isSaleSplitHub)}
      onSaveCredit={saveCreditSale}
      onSaveCustomerContact={saveCustomerContact}
      onHome={goToStart}
      shopName={shopName}
    />
  ) : (
    <PlannedScreen route={route} params={routeState.params} onBack={navigateBack} onOpenBackup={() => navigate(POS_ROUTES.BackupRestore)} />
  );

  // 25 on wide, over the page it was opened from: Close, Escape and the scrim go back to that page.
  const collectDialog = collectOnWide && setupReady && !blocked ? (
    <PosErrorBoundary key={`collect:${pickRemount}`} onBack={navigateBack}>
      <Suspense fallback={null}>
        <CollectPayment
          params={routeState.params}
          onClose={navigateBack}
          onNavigate={navigate}
          onUpdateParams={updateCurrentParams}
          onRecordCollection={saveDebtCollection}
        />
      </Suspense>
    </PosErrorBoundary>
  ) : null;

  const page = (
    <PosErrorBoundary key={`${route}:${pickRemount}`} onBack={navigateBack}>
      <Suspense fallback={<PosPage><p role="status">{t("app.loadingScreen")}</p></PosPage>}>
        {setupReady && !blocked && !loadingFirstShop ? <ShopChoiceContext.Provider value={viewerParts?.choiceOn(route, layout)}>{content}</ShopChoiceContext.Provider> : <PosPage><TimedLoading text={t("app.loadingScreen")} onTryAgain={() => window.location.reload()} /></PosPage>}
      </Suspense>
    </PosErrorBoundary>
  );

  return (
    // rules_global.shell_height: a column exactly the visible screen high (100dvh, in theme.css). The
    // header takes what it needs; the page area takes the rest (min-height 0) and scrolls by itself, so
    // no screen depends on a header height and a screen that fits never scrolls the document.
    // Wide screens (layout.wide): the rail or sidebar replaces the header, the bottom bar and the Menu;
    // on first-run setup and the sign-in screens it has no navigation rows. The page is centred, 1160px at most.
    // The layout also reaches the sheets drawn inside a screen (WideDialog.jsx useWideDialogs).
    <LayoutContext.Provider value={layout}>
    <PriceBookContext.Provider value={priceBook ?? null}>
    <LeaveGuardContext.Provider value={leaveGuardContext}>
    {/* The customer sheet of Sell never moves prices once money is received or entered. */}
    <SaleMoneyContext.Provider value={getReceivedMomoInDraft(routeState) > 0 || saleHoldsMoney([...routeState.history, routeState], saleDraft)}>
    <>
    <div className="pos-app flex max-w-full flex-col overflow-x-clip text-slate-950" style={POS_THEME.cssVariables} data-layout={layout.mode} inert={Boolean(accessLost)}>
      {!layout.wide && !hidePhoneHeader && (
        <PosHeader
          shopName={shownName}
          sync={headerSync}
          onSyncChip={openSyncChip}
          onMenu={openMenu}
          menuOpen={menuOpen}
          menuButtonRef={menuButtonRef}
          hideMenu={isFocusedCollectionScreen || isSetupFlow || isCustomerScreen || AUTH_FLOW_ROUTES.has(route)}
        />
      )}
      <div className="flex min-h-0 flex-1">
        {layout.wide && !reconnecting && (
          <PosSideNav
            bare={isSetupFlow || SIGN_IN_ROUTES.has(route)}
            mode={layout.mode === "sidebar" && sidebarCollapsed ? "rail" : layout.mode}
            collapsible={layout.mode === "sidebar"}
            collapsed={sidebarCollapsed}
            onToggleCollapse={toggleSidebar}
            current={sideSection(routeState)}
            onNavigate={chooseFromSidebar}
            ownerAlone={ownerAlone}
            shopName={shownName}
            onOpenShops={isSetupFlow || SIGN_IN_ROUTES.has(route) ? null : openShops}
            sync={headerSync}
            onSyncChip={openSyncChip}
            lockRow={lockRow}
            onLock={tapLockRow}
            onSignOut={askSignOut}
          />
        )}
        <div data-page-area="" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto" style={layout.wide ? { scrollbarGutter: "stable" } : undefined}>
          <ResendProgressLine progress={headerSync.resend} visible={showResend} />
          {/* Wiring 22: the one place of the signed-in line. No height of its own and stuck to the top, so
              it lies over any screen, scrolled or not, and nothing moves. */}
          <div className="sticky top-0 z-20 h-0 w-full shrink-0">
            <div className="relative mx-auto w-full" style={layout.wide ? { maxWidth: WIDE_CONTENT_MAX_PX } : undefined}>
              {NewVersionRow && <NewVersionRow wide={layout.wide} />}
              <SignedInLine wide={layout.wide} ready={setupReady} onSignInScreen={AUTH_FLOW_ROUTES.has(route)} />
              {LockFailedLine && <LockFailedLine wide={layout.wide} />}
            </div>
          </div>
          {layout.wide ? (
            <div data-wide-content="" className="mx-auto flex w-full min-w-0 flex-[1_0_auto] flex-col" style={{ maxWidth: WIDE_CONTENT_MAX_PX }}>
              <PageBackContext.Provider value={wideBackShown(pageState)}>
                <TaskColumnContext.Provider value={taskColumn ? layout.mode : null}>{page}</TaskColumnContext.Provider>
              </PageBackContext.Provider>
              {collectDialog}
            </div>
          ) : page}
        </div>
      </div>
      {/* layout_v2 point 7 KEYBOARD: hidden while a text field on Sell has focus (typingOnSell.js). */}
      {!layout.wide && showsBottomBar(route, routeState.params) && !typingOnSell && <PosBottomNav current={route} onNavigate={switchTab} badge={saleDraftProgress(saleDraft)} />}
      {!layout.wide && menuOpen && <AccountSheet current={route} shopName={shownName} rows={viewerParts?.menuRows} ownerAlone={ownerAlone} onOpenShops={openShops} covered={shopsOpen || signOutAsk || lockSheet !== null || leaveAsk !== null} lockRow={lockRow} onLock={tapLockRow} onSignOut={askSignOut} onClose={closeMenu} onChoose={chooseFromMenu} />}
      {signOutAsk && lockRow !== "unlock" && <LateOverlay onBack={() => setSignOutAsk(false)}><SignOutDialog onStay={() => setSignOutAsk(false)} onSignedOut={() => { setSignOutAsk(false); setMenuOpen(false); }} /></LateOverlay>}
      {lockSheet === "set" && <LateOverlay onBack={() => setLockSheet(null)}><SetLockPin onCancel={() => setLockSheet(null)} /></LateOverlay>}
      {lockSheet === "unlock" && <LateOverlay onBack={() => setLockSheet(null)}><UnlockPhone onCancel={() => setLockSheet(null)} onUnlocked={unlocked} onForgot={forgotLockPin} /></LateOverlay>}
      {shopsOpen && ownerShops.canSwitch && (
        <LateOverlay onBack={() => setShopsOpen(false)}>
          <ShopSwitcher shops={ownerShops.shops} currentId={currentShopId()} onChoose={chooseShop} onAdd={addAnotherShop} onClose={() => setShopsOpen(false)} />
        </LateOverlay>
      )}
      <WhatsAppOfflineSheet />
      {/* Wiring 90: the owner's records question after a sign-in, over any screen. */}
      {recordsQuestion && <LateOverlay><LocalRecordsQuestion /></LateOverlay>}
      {/* Wiring 87: who is selling, on a shared phone only. */}
      {sellerList.shared && sellingAs.asking && !pinSeller && (
        <WhoIsSelling sellers={sellerList.sellers} onChoose={(seller) => openSellerPin(seller.userId)} onClose={closeWhoIsSelling} />
      )}
      {/* Wiring 88 USE and CHANGE, over 87 for the person chosen there. */}
      {sellerList.shared && sellingAs.asking && pinSeller && (
        <LateOverlay key={pinSeller.userId} onBack={backToWhoIsSelling}><SellerPin seller={pinSeller} list={sellerList} onBack={backToWhoIsSelling} onChosen={(seller) => chooseSeller(seller)} /></LateOverlay>
      )}
      {leaveAsk && (
        <LeaveDraftDialog
          amountPesewas={leaveAsk.amountPesewas}
          question={leaveAsk.question}
          leaveLabel={leaveAsk.leaveLabel}
          onStay={() => setLeaveAsk(null)}
          onLeave={() => { const { proceed } = leaveAsk; setLeaveAsk(null); proceed(); }}
        />
      )}
    </div>
    {/* Wiring 92: full-screen, no menu; Sign out (and Try again when signed out) opens Sign in (74). */}
    {accessLost && (
      <LateOverlay covers>
        <AccessLost onSignIn={(phone) => { if (route !== POS_ROUTES.SignIn) navigate(POS_ROUTES.SignIn, { phone }); }} />
      </LateOverlay>
    )}
    </>
    </SaleMoneyContext.Provider>
    </LeaveGuardContext.Provider>
    </PriceBookContext.Provider>
    </LayoutContext.Provider>
  );
}
