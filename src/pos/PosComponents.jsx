import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { AlertTriangle, Banknote, BarChart3, Check, ChevronDown, Home as HomeIcon, List, Loader2, Lock, LockOpen, Menu as MenuIcon, Package, ReceiptText, Settings, ShoppingCart, PanelLeft, Smartphone, Store, TrendingUp, UserRound, UsersRound, WifiOff } from "lucide-react";
import { CHIP_KINDS, syncChipLabel, syncChipShownLabel } from "./syncStatusView.js";
import { useLayoutContext } from "./layout.js";
import { formatWeekdayDate } from "../lib/formatDate.js";
import { posText as t } from "./startTexts.js";
import { rowsFor } from "./ownerRoutes.js";
import { useIsLocked } from "../sync/ownerLock.js";
import { useCanCheck, useIsOwner } from "../sync/role.js";
import { getAuthState, subscribeAuth } from "../sync/auth.js";
import { displayName } from "../lib/displayName.js";
import MenuAccount, { accountFirstName, accountName } from "./MenuAccount.jsx";
import { useSellerList } from "./sellingAsHooks.js";
import { switchSeller } from "../sync/sellingAs.js";
import { AVATAR_TINT, DISABLED_LOOK, SECONDARY_DISABLED, SECONDARY_FILL, SECONDARY_TINT } from "./softTile.js";
import { useOnline } from "./useOnline.js";
import { LOCK_ROWS } from "./useLockRow.js";
import { useServerUnreachable } from "./useServerUnreachable.js";

// rules_global.connection_status: offline is normal for this app, so it is amber-brown, never red.
const ONLINE_GREEN = "var(--color-status-online)";
const OFFLINE_BROWN = "var(--color-status-brown)";
const AMBER = "var(--color-status-amber)";
const STATUS_MESSAGE_MS = 6000;

function OnlineDot() {
  return <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: ONLINE_GREEN, boxShadow: "0 0 0 3px var(--color-status-online-halo)" }} />;
}

// Browser online but the server did not answer: a triangle, in the amber of the chips (layout_v2 point 3: a
// state that needs attention changes the shape, never the colour alone).
function AmberDot() {
  return <AlertTriangle data-status-dot="unreachable" size={16} aria-hidden="true" className="shrink-0" style={{ color: AMBER }} />;
}

// rules_global.sync_status: no account or never connected, a grey square with "Saved on this device".
const DEVICE_GREY = "#94A3B8";
function DeviceDot() {
  return <span aria-hidden="true" data-status-dot="device" className="inline-block h-2.5 w-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: DEVICE_GREY }} />;
}

// The amber notice chip (rules_global.sync_status): 40px tall inside a 48px tap target. It shrinks
// (its words cut with an ellipsis) only after the shop name has shrunk to its smallest. The rail shows
// it as a 48px amber square named with the chip's words.
// narrow (layout.narrow, below 400px): the waiting chip draws "Waiting (N)"; its accessible name stays
// the full label. The pill's side padding is 8px instead of 10px, so "Sign in to sync" leaves the shop
// name "My shop" whole at 340px.
// closed: it opens nothing (Not sent on a locked phone, rules_global.owner_lock point 4), said to a screen reader.
export function SyncChip({ sync, onClick, rail = false, narrow = false, closed = false }) {
  const label = syncChipLabel(sync);
  const shown = syncChipShownLabel(sync, narrow);
  if (rail) {
    return (
      <button type="button" data-sync-chip={sync.kind} onClick={onClick} aria-label={label} aria-disabled={closed || undefined} title={label} className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] border-2 border-status-amber bg-status-amber-soft text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
        <AlertTriangle size={24} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" data-sync-chip={sync.kind} onClick={onClick} aria-label={label} aria-disabled={closed || undefined} className="flex min-h-12 min-w-0 shrink items-center rounded-[12px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
      <span className={`flex h-10 min-w-0 items-center rounded-[12px] border-2 border-status-amber bg-status-amber-soft ${narrow ? "px-2" : "px-2.5"} text-[17px] font-button text-status-brown`}>
        <span className="min-w-0 truncate whitespace-nowrap">{shown}</span>
      </span>
    </button>
  );
}

function SyncingLine({ className = "", resend = false, iconOnly = false }) {
  return <p role={resend ? undefined : "status"} data-syncing="" className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap text-[17px] font-button text-slate-700 ${className}`}><Loader2 size={16} aria-hidden="true" className="motion-safe:animate-spin" /><span className={iconOnly ? "sr-only" : undefined}>{t("app.syncing")}</span></p>;
}

function OfflineIcon({ size = 16 }) {
  return <WifiOff data-status-icon="wifi-off" size={size} aria-hidden="true" className="shrink-0" style={{ color: OFFLINE_BROWN }} />;
}

// wide: the page is on a wide layout (layout.js, passed down by PosApp): fixed wide padding instead of
// the responsive classes, no room for a bottom bar. Without it (every screen not yet built wide), as before.
const PAGE_BASE = "mx-auto box-border min-w-0 max-w-full flex-[1_0_auto] w-full overflow-x-hidden overflow-y-auto";

// wide_layout.page_types.task_column: on a wide layout every sale, collect, plan, MoMo, supplier,
// spent-money, manual-debt, backup and plan-payment screen is one white panel, 640px wide, centred on
// the grey page, with the phone screen's own components, wording and order inside it (Back at the top
// left, the main button at the bottom). PosApp says which routes are task columns (the layout mode, or
// null); the screens keep calling PosPage and do not read the width.
export const TaskColumnContext = createContext(null);
export const TASK_COLUMN_WIDTH_PX = 640;
// The first-run lists 36, 51 and 52 (rules_global.wide_v2 D): a wider panel, its rows in two or three columns.
export const WIDE_LIST_PANEL_PX = 960;
export function useTaskColumn() {
  return useContext(TaskColumnContext);
}
// The phone page's own width, margin, padding and overflow classes are the panel's business on wide.
// The one card look (rules_global.visual_system point 4): a 1px #E2E8F0 hairline on white, no 2px outline.
// The task column panel and PosCard both use it.
const CARD_LOOK = "border border-edge bg-white";
const PHONE_PAGE_BOX =/^(?:[a-z]+:)*!?(?:p[xytrbl]?|m[xy]?|max-w|overflow(?:-[xy])?)-\S+$/;
// The white centred panel by itself, for a page that PosPage does not draw (92, over the whole window).
export function TaskPanel({ className = "", style, width = TASK_COLUMN_WIDTH_PX, children }) {
  return (
    <div
      data-task-column=""
      style={{ ...style, maxWidth: width, padding: "26px 28px" }}
      className={`mx-auto box-border flex w-full min-w-0 flex-col rounded-[24px] ${CARD_LOOK} ${className}`}
    >
      {children}
    </div>
  );
}
function TaskColumnPage({ mode, className, style, width, children }) {
  const kept = className.split(/\s+/).filter((token) => token && !PHONE_PAGE_BOX.test(token)).join(" ");
  return (
    // Not a scroll box of its own: the page area scrolls, so the action bar sticks to the bottom of the window.
    <main data-task-column-page="" className={`${PAGE_BASE} overflow-x-clip! overflow-y-visible! ${mode === "rail" ? "px-5" : "px-8"} pb-10 pt-8`}>
      <TaskPanel className={kept} style={style} width={width}>{children}</TaskPanel>
    </main>
  );
}
// rail (with wide): the rail layout (layout.js) takes 20px side padding instead of 32px, so Home's
// five-column table fits at 768px (decided 21 Nov 2026); 1280px and up keep 32px.
// taskWidth: the task column's width on wide (640 unless a screen's wide rule says wider).
export function PosPage({ children, className = "", style, wide = false, rail = false, taskWidth }) {
  const taskColumn = useTaskColumn();
  if (taskColumn && !wide) return <TaskColumnPage mode={taskColumn} className={className} style={style} width={taskWidth}>{children}</TaskColumnPage>;
  // flex 1 0 auto: fills the page area (rules_global.shell_height) and grows past it when longer.
  const spacing = wide ? `${rail ? "px-5" : "px-8"} pb-10 pt-8` : "px-4 pb-28 pt-5 sm:px-6 lg:max-w-6xl lg:px-8 lg:pb-10 lg:pt-8";
  return <main style={style} className={`${PAGE_BASE} ${spacing} ${className}`}>{children}</main>;
}

// Where "Saved ✓" was: the connection status. While a save or sync runs, statusLabel shows instead.
// Wiring 22/23 (14 Nov 2026): the Menu button is at the left (hamburger + Menu, 48px) where the green
// home tile was, then the shop name (cut with an ellipsis), then the connection status. It opens the
// Menu drawer over the page. Phone layout only: on wide screens (layout.js) PosApp shows the sidebar instead.
// sync (rules_global.sync_status, from syncStatusView.js): when given, the status follows the account
// and sync state; a chip that opens a screen calls onSyncChip(kind). Without it, as before.
// layout_v2 point 3 (SLIM HEADER): ONE row of 56px or less, sticky. The shop name on the left (one line,
// ellipsis); on the right the sync indicator and the ACCOUNT BUTTON (point 4). No Menu word, no Home tile.
// SYNC: a dot when all is fine; when something needs attention (offline, not synced for a while, not sent,
// signed out) today's sync words appear on a thin strip under the header, and the header mark is an icon or
// another shape, never colour alone. The calm states (all fine, syncing, On this device) get no strip, only
// the header shape. The status is always in words for a screen reader; a tap opens the full status as before
// (the Not sent chip opens 79).
// The account button: the three-lines icon and the signed-in person's first name (sweep_30b point 7; the full name
// is its accessible name and on the account sheet); with nobody signed in only the icon, named Menu. 48px or more.
// It opens the account sheet (AccountSheet.jsx), which replaces the drawer 23.
// Its side padding is 1px less than 8/12px because the secondary look's 1px hairline (16b a) sits inside the
// width: the button stays exactly as wide as before, so the shop name keeps every pixel.
export function PosHeader({ shopName, statusLabel, onMenu, menuOpen = false, menuButtonRef, hideMenu = false, sync = null, onSyncChip }) {
  const online = useOnline();
  const unreachable = useServerUnreachable();
  const auth = useSyncExternalStore(subscribeAuth, getAuthState);
  const owner = useIsOwner();
  const locked = useIsLocked();
  const accountLabel = accountName(auth, owner, locked);
  // Below 400px (layout.js narrow) the grey and amber waiting chips use their short wording.
  const { narrow } = useLayoutContext();
  const [explained, setExplained] = useState(false);
  useEffect(() => {
    if (!explained) return undefined;
    const timer = setTimeout(() => setExplained(false), STATUS_MESSAGE_MS);
    return () => clearTimeout(timer);
  }, [explained]);
  // layout_v2 point 3: what needs attention (the states that show words on the strip): offline, not synced
  // for a while, not sent, signed out. The calm states get NO strip: all fine (the dot), syncing (the spinner)
  // and On this device (a shop that is not connected, which is normal): they show only the header shape,
  // whose accessible name holds the words. `shape` is the header's mark, `words` the strip's one line.
  const toggleExplained = () => setExplained((open) => !open);
  const attention = statusLabel || sync?.kind === "syncing" ? null
    : sync && CHIP_KINDS.has(sync.kind) ? { key: sync.kind, shape: <AlertTriangle size={20} aria-hidden="true" style={{ color: OFFLINE_BROWN }} />, words: syncChipShownLabel(sync, narrow), label: syncChipLabel(sync), amber: true, chip: sync.kind, onOpen: () => (sync.kind === "waiting" ? toggleExplained() : onSyncChip?.(sync.kind)) }
    : unreachable && online ? { key: "unreachable", shape: <AmberDot />, words: t("status.serverUnreachable"), label: t("status.serverUnreachable"), amber: true, onOpen: toggleExplained }
    : !online ? { key: "offline", shape: <OfflineIcon />, words: t("status.offlineWord"), label: t("status.nameOffline"), amber: true, onOpen: toggleExplained }
    : null;
  const deviceOnly = !attention && !statusLabel && sync?.kind === "device" && online;
  return (
    // rules_global.chrome_rules: a 1px #E2E8F0 line under the header; the 2px the old 3px bar took is
    // padding, so the header keeps its height and nothing moves.
    // The 1px line under it is part of the 56px (box-border): 55px of row. The status message opens under the
    // header (and the strip) in the page column, so the header never grows.
    <>
    <header data-pos-header="" className={`sticky top-0 z-30 box-border h-[calc(56px+env(safe-area-inset-top))] flex-none border-b border-edge bg-white px-4 pt-[env(safe-area-inset-top)] ${attention ? "pointer-events-none" : ""}`}>
      <div className="mx-auto flex h-[55px] min-w-0 max-w-6xl items-center gap-1">
        <p data-header-shop="" className="min-w-12 flex-1 truncate text-lg font-button text-slate-900">{shopName}</p>
        {/* rules_global.owner_lock point 4: a lock on every page of a locked phone; its word is its name. */}
        {locked && <span data-header-lock="" role="img" aria-label={t("ownerLock.locked")} className="grid h-12 w-6 shrink-0 place-items-center text-[#0F172A]"><Lock size={20} strokeWidth={2.4} aria-hidden="true" /></span>}
        {statusLabel ? (
          <p className="flex shrink-0 items-center gap-1 text-[17px] font-button text-status-green-900"><Check size={16} aria-hidden="true" />{statusLabel}</p>
        ) : sync?.kind === "syncing" ? (
          <SyncingLine resend={sync.resend?.phase === "running"} iconOnly />
        ) : attention ? (
          // Something needs attention: the header keeps only the shape (never colour alone); the words are
          // on the strip under the header, which is the control (layout_v2 point 3).
          <span data-sync-shape={attention.key} aria-hidden="true" className="grid h-12 w-6 shrink-0 place-items-center">{attention.shape}</span>
        ) : deviceOnly ? (
          // On this device (calm, no strip): the square grey shape alone; its words are the button's name, for a
          // screen reader (and the full status shows on a tap, as for the dot).
          <button type="button" data-sync-dot="device" onClick={toggleExplained} aria-label={t("status.savedOnDevice")} className="grid h-12 w-12 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
            <DeviceDot />
          </button>
        ) : (
          // All is fine: the dot alone. Its words are the button's name, for a screen reader (and shown on a tap).
          <button type="button" data-sync-dot="saved" onClick={() => setExplained((open) => !open)} aria-label={t("status.nameOnline")} className="grid h-12 w-12 shrink-0 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring">
            <OnlineDot />
          </button>
        )}
        {!hideMenu && (
          <button ref={menuButtonRef} data-account-button="" type="button" onClick={onMenu} aria-label={accountLabel || t("nav.menu")} aria-haspopup="dialog" aria-expanded={menuOpen} className={`pointer-events-auto flex h-12 min-w-12 shrink-0 items-center justify-center gap-1.5 rounded-[14px] ${SECONDARY_TINT} ${narrow ? "px-[7px]" : "px-[11px]"} text-[17px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring`}>
            <MenuIcon size={26} strokeWidth={2.2} aria-hidden="true" />
            {accountLabel && <span data-account-name="" className={`min-w-0 truncate ${narrow ? "max-w-[84px]" : "max-w-[132px]"}`}>{accountFirstName(accountLabel)}</span>}
          </button>
        )}
      </div>
    </header>
    {attention && (
      // layout_v2 point 3: the sync words on a thin strip directly under the header: 28px, one line, ellipsis,
      // full width; a tap opens the full status as the dot did (the Not sent chip opens 79). It sits in the
      // page column between the sticky header and the page area, so it scrolls with nothing and pushes the
      // content down only while it shows. Not colour alone: the header carries the shape, the strip the words.
      // sweep_30b point 45: the tap area is 48px (the ::after: 20px up into the header, nothing below: there the fixed
      // rows of Sell and Items begin); the look stays 28px. The strip lies behind the header, which lets the tap through
      // but for its account button.
      <button
        type="button"
        data-sync-strip={attention.key}
        data-sync-chip={attention.chip}
        onClick={attention.onOpen}
        aria-label={attention.label}
        aria-disabled={(locked && attention.chip === "notSent") || undefined}
        className={`relative z-[29] box-border flex h-7 w-full flex-none items-center border-b px-4 after:absolute after:inset-x-0 after:bottom-0 after:-top-5 after:content-[''] text-left text-[17px] font-button leading-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring ${attention.amber ? "border-status-amber bg-status-amber-soft text-status-brown" : "border-edge bg-white text-slate-700"}`}
      >
        <span className="mx-auto flex w-full min-w-0 max-w-6xl items-center"><span className="min-w-0 truncate whitespace-nowrap">{attention.words}</span></span>
      </button>
    )}
    {explained && !statusLabel && (
      // The full status a tap on the dot or the strip opens. rules_global.home_layout point 8: it is in the page
      // column under the header and the strip (not laid over the page), so it pushes the page down while it shows
      // and never covers Sell or anything else, scrolled or not; the header keeps its height.
      <p role="status" data-sync-message="" className="box-border w-full flex-none border-b border-edge bg-white px-4 py-2 text-[17px] font-body text-slate-800" style={online || sync?.kind === "waiting" ? undefined : { color: OFFLINE_BROWN }}>
        {sync?.kind === "waiting" ? t("status.messageWaiting") : !online ? t("status.messageOffline") : sync?.kind === "saved" ? t("status.messageSynced") : t("status.messageOnline")}
      </p>
    )}
    </>
  );
}

// layout_v2 point 5 (FIVE SLOTS, 18 Dec 2026): Home | Items | Sell | Owed | Money. Sell is the centre slot, a
// round button floating over the bar (SellSlot); the other four are tabs with an icon and the word always. A slot
// opens its root with a fresh stack (PosApp switchTab); the active one has aria-current and, never colour alone,
// the selected fill, the dark-green bold label and a 3px dark-green bar (Sell: a mint ring round the circle).
// A slot shows only if can() allows its root: Items needs view_items, Owed view_owed, Money (My money 33)
// view_reports, Sell sell (every owner and salesperson has it); Home always. `covers` are the screens the slot covers (Home also covers Today's
// transactions 24 and the Collect sheet 25 opened from it). `side`: which side of Sell the tab sits on.
// bottom_bar_today (20 Dec 2026): where Money is not allowed, Today (24) takes the empty place, before Owed.
// `name`: the accessible name where it says more than the word.
export const TABS = Object.freeze([
  { route: "Home", label: "nav.home", icon: HomeIcon, covers: ["Home", "TodaysTransactions", "CollectPayment", "UndoneAndChanged"], side: "left" },
  { route: "MyItems", label: "menu.items", icon: Package, covers: ["MyItems", "UploadItems", "UploadStock"], side: "left" },
  { route: "Sell", label: "nav.sell", icon: ShoppingCart, covers: ["Sell", "SellWithItems", "ReviewAndPay"], side: "centre" },
  { route: "TodaysTransactions", label: "nav.today", name: "transactions.title", icon: ReceiptText, covers: ["TodaysTransactions"], side: "right" },
  { route: "PeopleWhoOweYou", label: "nav.owed", icon: UsersRound, covers: ["PeopleWhoOweYou"], side: "right" },
  { route: "MyMoney", label: "nav.money", icon: Banknote, covers: ["MyMoney"], side: "right" }
]);

// The slots a person sees. allowed: can() from src/sync/role.js.
export function barTabs(allowed) {
  const tabs = rowsFor(TABS, allowed);
  const money = tabs.some((tab) => tab.route === "MyMoney");
  return money ? tabs.filter((tab) => tab.route !== "TodaysTransactions") : tabs;
}

// The Sell circle (layout_v2 point 5): 44px across with its 3px white ring, floating SELL_FLOAT_PX above the top
// edge of the bar. Shared with the float clearance above the bar (TabFloatSpace) and the tests.
export const SELL_CIRCLE_PX = 44;
export const SELL_FLOAT_PX = 8;
const TAB_FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary-ring";

// The sale-in-progress mark: the number of items, or a dot for a keypad amount (no text). On the circle's top
// right; it stays inside the float clearance (its top is the circle's top).
function SellBadge({ badge }) {
  return (
    <span data-sell-badge={badge.kind} aria-hidden="true" className={`absolute right-[-6px] top-0 grid place-items-center rounded-full bg-primary text-[17px] font-button leading-none text-on-primary ring-2 ring-white ${badge.kind === "items" ? "h-5 min-w-5 px-1" : "h-3 w-3"}`}>
      {badge.kind === "items" ? badge.count : ""}
    </span>
  );
}

// The centre slot. The button is the whole slot (68px at 340, the bar's full height); the circle inside it starts
// SELL_FLOAT_PX above the bar's top edge (the bar's 1px line included), so a tap on any part of the circle is a tap
// on Sell. Its word under it inside the bar, 12px, 6px above the bar's bottom edge. Active (never colour alone):
// aria-current, a 3px mint (#D1FAE5) ring outside the white ring, the label bold dark green. It is navigation, not
// an action: it does not count as the screen's primary action (visual_system).
function SellSlot({ label, Icon, active, badge, badgeWords, onOpen }) {
  return (
    <button
      type="button"
      data-tab="Sell"
      data-sell-slot=""
      onClick={() => onOpen("Sell")}
      aria-current={active ? "page" : undefined}
      aria-label={badgeWords ? `${label}, ${badgeWords}` : undefined}
      className={`relative flex min-h-12 min-w-12 basis-1/5 flex-none flex-col items-center justify-end pb-1.5 text-[12px] leading-[12px] ${TAB_FOCUS} ${active ? "font-button text-accent-label" : "font-button text-slate-800"}`}
    >
      <span
        data-sell-circle=""
        className="absolute left-1/2 grid -translate-x-1/2 place-items-center rounded-full border-[3px] border-white bg-primary-ink text-on-primary"
        style={{ top: -(SELL_FLOAT_PX + 1), width: SELL_CIRCLE_PX, height: SELL_CIRCLE_PX, boxShadow: active ? "0 0 0 3px var(--color-light)" : undefined }}
      >
        <Icon size={24} aria-hidden="true" />
        {badge && <SellBadge badge={badge} />}
      </span>
      <span data-sell-label="">{label}</span>
    </button>
  );
}

function TabSlot({ route, label, name, Icon, width = "w-1/2 flex-none", active, onOpen }) {
  return (
    <button
      type="button"
      data-tab={route}
      onClick={() => onOpen(route)}
      aria-current={active ? "page" : undefined}
      aria-label={name}
      className={`relative flex min-h-12 min-w-12 ${width} flex-col items-center justify-start gap-0.5 border-t-[3px] pb-2 pt-2 text-[12px] leading-[14px] ${TAB_FOCUS} ${active ? "border-accent bg-light-tab font-button text-accent-word" :"border-transparent font-button text-slate-800"}`}
    >
      <Icon size={20} aria-hidden="true" />
      <span>{label}</span>
    </button>
  );
}

// THE FLOAT NEVER COVERS ANYTHING (layout_v2 point 5): the one shared clearance in the page column. The page area
// (and with it every pinned row, the Sell bar and 39's Stock arrived row included, and every scrolled card) ends
// SELL_FLOAT_PX above the bar, so the part of the circle above the bar lies over this empty band only. It has no
// colour of its own (the grey page shows) and comes and goes with the bar.
function TabFloatSpace() {
  return <div aria-hidden="true" data-tab-float-space="" className="w-full flex-none" style={{ height: SELL_FLOAT_PX }} />;
}

// badge: the sale in progress (saleDraft.js saleDraftProgress), shown on the Sell circle while the person is on
// another slot: the number of items, or a dot for a keypad amount (no text).
// Sell stays exactly in the centre: it takes a fifth of the row, and every other tab takes a fifth too (half of
// its side's two fifths), so all tabs are the same width even where a side has only one; a side with no tab is
// left empty (no empty tab is shown and Sell never moves).
export function PosBottomNav({ current, onNavigate, badge = null }) {
  const allowed = useCanCheck();
  const tabs = barTabs(allowed);
  // The screen's own tab is the selected one; a screen with no tab is held by the slot that covers it.
  const holder = tabs.find((tab) => tab.route === current) ?? tabs.find((tab) => tab.covers.includes(current));
  const sell = TABS.find((tab) => tab.side === "centre");
  const onSellTab = sell.covers.includes(current);
  const showBadge = badge && !onSellTab ? badge : null;
  const badgeWords = showBadge?.kind === "items" ? t(showBadge.count === 1 ? "sellItems.saleCountOne" : "sellItems.saleCountMany", { count: showBadge.count }) : "";
  const slot = ({ route, label, name, icon }, width) => (
    <TabSlot key={route} route={route} label={t(label)} name={name ? t(name) : undefined} Icon={icon} width={width} active={holder?.route === route} onOpen={onNavigate} />
  );
  const side = (where) => (
    <div data-tab-side={where} className="flex min-w-0 flex-1 items-stretch justify-center">
      {tabs.filter((tab) => tab.side === where).map((tab) => slot(tab))}
    </div>
  );
  // rules_global.view_only_owner: without the right sell no circle, and nothing floats: the tabs share the row equally.
  const sells = tabs.includes(sell);
  return (
    <>
      {sells && <TabFloatSpace />}
      {/* The bar is 56px high plus the safe area (the same on every phone width); a 1px #E2E8F0 line above it.
          A tab inside (layout_v2 point 5): the 3px active bar, 8px, the 20px icon, 2px, the 12px label (14px
          line), 8px; the safe area is added under that. No side padding: five slots of 68px at 340.
          In the page column under the page area (flex-none), not over it. */}
      <nav aria-label={t("nav.main")} data-tab-bar="" className="relative z-30 box-border w-full flex-none h-[calc(56px+env(safe-area-inset-bottom))] border-t border-edge bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex h-[55px] max-w-3xl items-stretch">
          {sells ? (
            <>
              {side("left")}
              <SellSlot label={t(sell.label)} Icon={sell.icon} active={onSellTab} badge={showBadge} badgeWords={badgeWords} onOpen={onNavigate} />
              {side("right")}
            </>
          ) : tabs.map((tab) => slot(tab, "flex-1"))}
        </div>
      </nav>
    </>
  );
}

// wide_layout.shell: the sidebar order. Every Menu drawer row (MENU_ROWS, wiring 23) is here, so on
// wide screens the sidebar replaces the header, the bottom bar and the Menu. Settings sits at the bottom.
export const SIDEBAR_ROWS = Object.freeze([
  { route: "Home", label: "nav.home", icon: HomeIcon },
  { route: "Sell", label: "nav.sell", icon: ShoppingCart },
  { route: "PeopleWhoOweYou", label: "nav.owed", icon: UsersRound },
  { route: "TodaysTransactions", label: "menu.transactions", icon: List },
  { route: "MyMoney", label: "menu.myMoney", icon: BarChart3 },
  // ownerAlone: also hidden while somebody else is chosen on a shared phone (rules_global.analysis_screens).
  { route: "MoreDetails", label: "details.title", icon: TrendingUp, ownerAlone: true },
  { route: "MyItems", label: "menu.items", icon: Package },
  { route: "Customers", label: "customers.title", icon: UserRound },
  { route: "SettingsProfitTools", label: "menu.settings", icon: Settings, bottom: true }
]);

// rules_global.wide_v2 A: labels 17px bold on one line, rows 48px, no second line (the phone's account sheet keeps
// it), so that nothing is below the fold at 1280x720 and on the rail at 1024x768. The rail is icons only, 60px by
// 48px, with the label as the accessible name. The active row has a light green background AND a 2px green outline
// (never colour alone).
const SIDE_ROW_BASE = "flex shrink-0 items-center rounded-[14px] border-2 text-[17px] font-button leading-tight focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#0F172A]";
const SIDE_ROW_MODES = {
  sidebar: "min-h-12 w-full gap-3 whitespace-nowrap px-3.5 text-left",
  rail: "h-12 w-[60px] justify-center"
};
const SIDE_ROW_ACTIVE = "border-primary-alt bg-light text-on-light-alt";
const SIDE_ROW_IDLE = "border-transparent bg-white text-slate-900 hover:border-edge-mid hover:bg-light-press";

// rowProps: more attributes for a row that is not a route (Lock, data-side-lock; Switch, data-side-switch).
function SideRow({ route, label, icon: Icon, mode, active, onNavigate, rowProps }) {
  const name = t(label);
  return (
    <button
      type="button"
      data-side-row={route}
      {...rowProps}
      onClick={() => onNavigate(route)}
      aria-current={active ? "page" : undefined}
      aria-label={mode === "rail" ? name : undefined}
      title={mode === "rail" ? name : undefined}
      className={`${SIDE_ROW_BASE} ${SIDE_ROW_MODES[mode]} ${active ? SIDE_ROW_ACTIVE : SIDE_ROW_IDLE}`}
    >
      <Icon size={mode === "rail" ? 26 : 24} strokeWidth={2.2} aria-hidden="true" className={`shrink-0 ${active ? "text-on-light-alt" : "text-primary"}`} />
      {mode === "sidebar" && <span className="min-w-0 truncate">{name}</span>}
    </button>
  );
}

// wide_layout.shell: the rail or the sidebar. The mode comes from layout.js through PosApp; this
// component never reads the width. Top: the shop name with today's
// date under it (the rail shows the shop tile; the name and date are its accessible text). Bottom:
// Settings, then the connection status. statusLabel ("Syncing…") shows above the status while it runs.
// bare (sign-in and first-run screens, as the phone has no Menu there): the shop block and the status
// only, no navigation rows.
// The shop block's chevron (the Menu drawer and the sidebar) when it opens Your shops (wiring 85).
export function ShopChevron({ size = 22 }) {
  return <ChevronDown size={size} strokeWidth={2.4} aria-hidden="true" className="shrink-0 text-slate-900" />;
}

// onOpenShops (wiring 85, an owner with two or more shops only): the shop block opens Your shops.
// ownerAlone: the person here is the account's own, nobody else is chosen on 87 (its rows show only then).
// lockRow ("lock", "unlock" or null, useLockRow.js): the owner lock's row, under Settings.
export function PosSideNav({ mode = "sidebar", current, onNavigate, ownerAlone = false, shopName = "", onOpenShops = null, statusLabel = "", now = Date.now(), collapsible = false, collapsed = false, onToggleCollapse, sync = null, onSyncChip, bare = false, lockRow = null, onLock, onSignOut }) {
  const rail = mode === "rail";
  const dateText = formatWeekdayDate(now);
  // As the phone Menu (23): a salesperson sees whose menu it is (the name the session brought), no date.
  const owner = useIsOwner();
  const sellerName = owner ? "" : displayName(getAuthState().name ?? "");
  const ownRows = rowsFor(SIDEBAR_ROWS, useCanCheck()).filter((row) => ownerAlone || !row.ownerAlone);
  const rows = bare ? [] : ownRows;
  const top = rows.filter((row) => !row.bottom);
  const bottom = rows.filter((row) => row.bottom);
  // A shared phone: Switch, the word and the action of the phone's account sheet.
  const { shared } = useSellerList();
  // Sidebar mode only (layout.js decides): a 48px button folds the sidebar into the 84px rail (same rail
  // component and styles) and back. Expanded it ends the brand row; folded it sits under the logo.
  const toggle = collapsible && onToggleCollapse ? (
    <button type="button" data-side-toggle="" onClick={onToggleCollapse} aria-expanded={!collapsed} aria-label={collapsed ? t("nav.expandMenu") : t("nav.collapseMenu")} title={collapsed ? t("nav.expandMenu") : t("nav.collapseMenu")} className={`grid h-12 w-12 shrink-0 place-items-center rounded-[14px] ${SECONDARY_FILL} text-slate-900 hover:bg-light-press focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#0F172A]`}>
      <PanelLeft size={26} strokeWidth={2.2} aria-hidden="true" />
    </button>
  ) : null;
  const chip = !statusLabel && sync && CHIP_KINDS.has(sync.kind) ? <SideChip sync={sync} rail={rail} onSyncChip={onSyncChip} /> : null;
  // On a window too short for all of it only the rows scroll (data-side-scroll). The status lines with their chip
  // (data-side-status-lines), Not sent under them and the account block with Sign out always stay in sight at the bottom:
  // a warning is never scrolled away (sweep_30b point 39; the status lines since 25 Dec 2026).
  const pinnedChip = Boolean(chip) && !bare && sync.kind === "notSent";
  // relative: the rail's sr-only words (position absolute) stay inside; without it they make the page
  // longer than a short screen. They never scroll it sideways (overflow-x-hidden). The rail's rows have no side padding:
  // with a scrollbar the 84px strip has 67px left, and a row is 60px wide.
  const bottomPad = "pb-[max(0.5rem,env(safe-area-inset-bottom))]";
  // The shop name is never cut: it takes a second line.
  const shopNameClass = "block text-[17px] font-button leading-tight text-slate-900 [overflow-wrap:anywhere]";
  const shopTile = (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-[14px] bg-primary text-on-primary ${rail ? "h-12 w-12" : "h-10 w-10"}`}>
      <Store size={rail ? 26 : 24} strokeWidth={2.2} />
    </span>
  );
  return (
    <nav aria-label={t("nav.main")} data-side-nav={mode} className={`flex h-full shrink-0 flex-col border-r-2 border-edge-soft bg-white ${rail ? "w-[84px]" : "w-[300px]"}`}>
      <div data-side-scroll="" className={`relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto pt-[max(0.5rem,env(safe-area-inset-top))] ${rail ? "items-center" : "px-3"}`}>
      <div data-side-brand="" className={`flex items-center gap-2 border-b-2 border-edge-soft pb-1 ${rail ? "justify-center" : ""}`}>
        {onOpenShops ? (
          // Wiring 85: an owner with two or more shops opens Your shops (a dialog) from the shop block.
          <button type="button" data-side-shop-block="" onClick={onOpenShops} aria-haspopup="dialog" aria-label={t("shops.open", { name: shopName })} className={`flex min-h-12 min-w-0 items-center gap-2 rounded-[14px] text-left focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#0F172A] ${rail ? "" : "flex-1"}`}>
            {shopTile}
            <span className={rail ? "sr-only" : "min-w-0 flex-1"}>
              <span data-side-shop="" className={shopNameClass}>{shopName}</span>
              {!collapsible && <span data-side-date="" className="block whitespace-nowrap text-helper font-body text-slate-700">{dateText}</span>}
            </span>
            {!rail && <ShopChevron size={20} />}
          </button>
        ) : (
          <>
            {shopTile}
            <span className={rail ? "sr-only" : "min-w-0 flex-1"}>
              <span data-side-shop="" className={shopNameClass}>{shopName}</span>
              {owner
                ? !collapsible && <span data-side-date="" className="block whitespace-nowrap text-helper font-body text-slate-700">{dateText}</span>
                : sellerName && <span data-side-person="" className="block truncate text-helper font-body text-slate-700">{sellerName}</span>}
            </span>
          </>
        )}
        {!rail && toggle}
      </div>
      {rail && toggle && <div className="mt-1 flex justify-center">{toggle}</div>}
      <div className={`${rail && toggle ? "mt-0.5" : "mt-1"} flex flex-col gap-px ${rail ? "items-center" : ""}`}>
        {top.map((row) => <SideRow key={row.route} {...row} mode={mode} active={current === row.route} onNavigate={onNavigate} />)}
      </div>
      <div className={`mt-auto flex flex-col gap-px pt-px ${rail ? "items-center" : ""}`}>
        {bottom.map((row) => <SideRow key={row.route} {...row} mode={mode} active={current === row.route} onNavigate={onNavigate} />)}
        {!bare && lockRow && <SideRow {...LOCK_ROWS[lockRow]} icon={lockRow === "unlock" ? LockOpen : Lock} mode={mode} active={false} onNavigate={() => onLock()} rowProps={{ "data-side-lock": lockRow, "aria-haspopup": "dialog" }} />}
        {!bare && shared && <SideRow label="sell.switchSeller" icon={UsersRound} mode={mode} active={false} onNavigate={() => switchSeller()} rowProps={{ "data-side-switch": "", "aria-haspopup": "dialog" }} />}
      </div>
      </div>
      <div data-side-status-lines="" className={`relative flex shrink-0 flex-col gap-px pt-px ${rail ? "items-center" : "px-3"} ${bare ? bottomPad : ""}`}>
        {statusLabel &&<p role="status" className={`flex items-center gap-1 text-[17px] font-button text-status-green-900 ${rail ? "sr-only" : "px-1"}`}><Check size={16} aria-hidden="true" />{statusLabel}</p>}
        {!pinnedChip && chip}
        {!statusLabel && sync?.kind === "syncing" && (
          <SyncingLine className={rail && !sync.resend ? "sr-only" : "px-1"} resend={sync.resend?.phase === "running"} iconOnly={rail} />
        )}
        <SideConnectionStatus rail={rail} sync={sync} />
      </div>
      {/* Wiring 23: the account block, not on first-run setup or the sign-in screens (no rows there). */}
      {!bare && (
        <div className={`relative flex shrink-0 flex-col px-3 pt-1 ${rail ? "items-center" : ""} ${bottomPad}`}>
          {pinnedChip && <div className="pb-1">{chip}</div>}
          <MenuAccount rail={rail} onSignOut={onSignOut} onSignIn={() => onNavigate("SignIn")} />
        </div>
      )}
    </nav>
  );
}

// The bottom of the sidebar on wide screens: the same status, with "Saved on this device" after it.
// The rail shows the dot or the crossed Wi-Fi icon only; the words stay as its accessible name.
// The sidebar's chip, above the connection status; the waiting chip explains in place.
function SideChip({ sync, rail, onSyncChip }) {
  const [explained, setExplained] = useState(false);
  const locked = useIsLocked();
  return (
    <div className={rail ? "flex justify-center" : "flex flex-col gap-1 px-1"}>
      <SyncChip sync={sync} rail={rail} closed={locked && sync.kind === "notSent"} onClick={() => (sync.kind === "waiting" ? setExplained((open) => !open) : onSyncChip?.(sync.kind))} />
      {explained && !rail && <p role="status" className="text-[17px] font-body text-slate-800">{t("status.messageWaiting")}</p>}
    </div>
  );
}

// sync: "Saved ✓" once connected and synced; "Saved on this device" otherwise (as before).
// One line (rules_global.wide_v2 A). "Can’t reach the server" fills it alone, as on the phone's strip; the saved words
// are then for a screen reader.
function SideConnectionStatus({ rail = false, sync = null }) {
  const online = useOnline();
  const unreachable = useServerUnreachable();
  const savedWords = sync?.kind === "saved" ? t("status.savedCheck") : t("status.savedOnDevice");
  const word = !online ? t("status.offlineWord") : unreachable ? t("status.serverUnreachable") : t("status.onlineWord");
  return (
    <div role="status" aria-label={unreachable ? t("status.serverUnreachable") : online ? t("status.nameOnline") : t("status.nameOffline")} data-server-unreachable={unreachable ? "" : undefined} className={`mt-0.5 flex min-h-8 items-center gap-1.5 border-t-2 border-edge-soft pt-1 ${rail ? "w-[60px] justify-center" : "px-1"}`}>
      <span className="grid w-5 shrink-0 place-items-center">{!online ? <OfflineIcon size={rail ? 22 : 16} /> : unreachable ? <AmberDot /> : <OnlineDot />}</span>
      <span data-side-status="" className={rail ? "sr-only" : "whitespace-nowrap text-[17px] leading-tight"}>
        <span className="font-button" style={{ color: !online || unreachable ? OFFLINE_BROWN : "var(--color-status-online-text)" }}>{word}</span>
        <span className={online && unreachable ? "sr-only" : "text-slate-700"}> · {savedWords}</span>
      </span>
    </div>
  );
}

// Primary actions fill their container by default, including bounded form columns on wide screens.
// Disabled (point 15b, run 3): the one disabled grey (#E2E8F0, text #64748B), never a faded green.
export function PosPrimaryButton({ children, className = "", ...props }) {
  return <button data-look="main" {...props} className={`flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-lg font-button text-on-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${className}`}>{children}</button>;
}

// The "other" look (rules_global.button_system.other and .secondary_component): 2px #0F172A border,
// dark bold 18px text, white fill, 52px or taller. A long label wraps (at most two lines; padding, never
// a shorter label, keeps it there).
// Soft look (rules_global.visual_system, 17 Dec 2026): the "other" button is the secondary tint with
// dark-green bold text and no outline. Disabled is the disabled grey (never the tint), its reason line beside it.
// The danger tone keeps its red outline (red means danger).
const OTHER_SHAPE = "flex min-h-[52px] items-center justify-center gap-2 rounded-control px-4 py-1.5 text-center text-[18px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";
export const OTHER_BUTTON_CLASS = `${OTHER_SHAPE} ${SECONDARY_TINT} ${SECONDARY_DISABLED}`;
const DANGER_BUTTON_CLASS = `${OTHER_SHAPE} border-2 border-status-red-900 bg-white text-status-red-900 ${SECONDARY_DISABLED}`;
// tone="danger" (rules_global.button_system.danger, 17 Nov 2026): the same shape with a red border and
// red bold text, only for actions that remove or reverse something (Delete on 40, Undo on 28).
const SECONDARY_TONES = { other: OTHER_BUTTON_CLASS, danger: DANGER_BUTTON_CLASS };

// Outlined actions stretch in a column and can keep their intrinsic width beside other row content.
export function PosSecondaryButton({ children, tone = "other", className = "", ...props }) {
  return <button data-look={tone === "danger" ? "danger" : "other"} {...props} className={`${SECONDARY_TONES[tone] ?? OTHER_BUTTON_CLASS} ${className}`}>{children}</button>;
}

// The "add" look (rules_global.button_system.add): dashed 2px dark-green border, 14px corners, bold
// dark-green "+ Label", no fill. The "+" is shown but hidden from screen readers, so the accessible name
// is the word ("Add items"); plus={false} leaves it out ("Get signature"). Sizes (button_system.sizes):
// "standard" full width and 52px or taller; "compact" 44px, on 15 only; "tile" the 72px grid tile on 20;
// "title" the 48px white button at the right of 39's title row.
// role="radio" (button_system.add_variants) is a choice inside a list (45 "+ New supplier"): same border,
// corners, height and text, left aligned like the rows beside it; when chosen the border turns solid on
// a light green fill, like the other chosen rows.
const ADD_SIZES = {
  standard: "min-h-[52px] w-full justify-center px-4 py-1.5 text-center",
  compact: "h-[44px] w-full justify-center px-4 text-center",
  tile: "min-h-[72px] justify-center px-2 text-center"
};

// pressed (split_payment_look, 21 Nov 2026): a choice tile with a selected state (Split payment on 19)
// stays dashed and gets the green fill of the tiles beside it; aria-pressed is set either way.
// dashed: only the two buttons that end the list of Items (rules_global.items_page point 4, 29 Dec 2026).
export function AddButton({ children, plus = true, size = "standard", role, checked = false, pressed, dashed = false, className = "", ...props }) {
  const radio = role === "radio";
  const layout = radio ? "min-h-[60px] w-full justify-start px-3.5 py-2 text-left" : ADD_SIZES[size];
  // rules_global.visual_system point 13 (17 Dec 2026): no dashed buttons. An add button is a secondary
  // button (the tint, no outline); chosen (the Split tile pressed, a chosen "+ New supplier" row) it is the
  // selected look of every tile: mint, 2px #03543F border and the tick. Disabled is the disabled grey.
  const selected = (radio && checked) || Boolean(pressed);
  const look = selected ? "border-primary-alt bg-light text-on-light" : `border-transparent ${SECONDARY_TINT} ${dashed ? "border-dashed" : ""}`;
  return (
    <button
      type="button"
      data-look="add"
      {...(radio ? { role: "radio", "aria-checked": checked } : {})}
      {...(pressed !== undefined ? { "aria-pressed": Boolean(pressed) } : {})}
      {...props}
      className={`relative flex min-w-0 items-center gap-1.5 rounded-control border-2 ${look} ${layout} text-[18px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${className}`}
    >
      {selected && !props.disabled && <TickBadge data-add-tick="" data-tile-tick="" className="absolute right-1 top-1" />}
      {plus && <span aria-hidden="true" className="shrink-0">+</span>}
      {plus && " "}
      {children}
    </button>
  );
}

// The shared payment tile (Sell keypad and Review and pay; rules_global.selected_states, payment tiles).
// Selected: mint #D1FAE5, 2px #03543F border, icon and label #03543F and a 16px tick badge top-right
// (never dropped). Not selected: white, 2px #64748B border, #0F172A label. Disabled: the one disabled grey (DISABLED_LOOK).
// The one selected tick (rules_global.selected_states, ONE TICK MARK): a 16px #03543F filled circle with a
// white tick. Used by the tiles and the chips, in the top-right corner of both.
export function TickBadge({ className = "", ...props }) {
  return <span aria-hidden="true" className={`grid h-4 w-4 shrink-0 place-items-center rounded-full bg-primary-alt text-on-primary ${className}`} {...props}><Check size={11} strokeWidth={3.5} /></span>;
}

export function PaymentTile({ icon: Icon, label, selected = false, disabled = false, iconSize = 24, className = "", children, ...props }) {
  const look = disabled
    ? DISABLED_LOOK
    : selected
      ? "border-primary-alt bg-light text-on-light-alt"
      : `border-transparent ${SECONDARY_TINT}`;
  return (
    <button
      type="button"
      data-payment-tile=""
      aria-pressed={selected}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      {...props}
      className={`relative flex min-w-0 flex-col items-center justify-center gap-1 overflow-hidden rounded-[14px] border-2 px-1 text-[17px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary-ring disabled:cursor-not-allowed ${look} ${className}`}
    >
      {selected && !disabled && (
        <TickBadge data-tile-tick="" className="absolute right-1 top-1" />
      )}
      {Icon && <Icon size={iconSize} className="shrink-0" aria-hidden="true" />}
      {children ?? <span className="w-full min-w-0 truncate text-center">{label}</span>}
    </button>
  );
}

// rules_global.owed_redesign (Collect sheet, 20 Dec 2026): a choice as a full-width option card, 56px or taller.
// The same looks as PaymentTile (one selected look for every chooser): selected = 2px #03543F border, mint fill
// and the one tick, here at the right; unselected = the white secondary with its hairline; disabled = the
// disabled grey. `media` is the icon (or the joined Split icons) before the label.
// Choosing a card moves nothing: as on the chips (VIEW_SELECTED_LOOK), every state has a 1px border and the selected
// 2px line is that border plus 1px drawn inside it (owner, 25 Dec 2026).
export function OptionCard({ media = null, label, selected = false, disabled = false, className = "", ...props }) {
  const look = disabled
    ? `border! ${DISABLED_LOOK}`
    : selected
      ? "border! border-primary-alt bg-light text-on-light-alt inset-ring-1 inset-ring-primary-alt"
      : `border-transparent ${SECONDARY_TINT}`;
  return (
    <button
      type="button"
      data-option-card=""
      aria-pressed={selected}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      {...props}
      className={`flex min-h-14 w-full min-w-0 items-center gap-3 rounded-[14px] border-2 px-4 py-2 text-left text-[17px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring disabled:cursor-not-allowed ${look} ${className}`}
    >
      {media}
      <span data-option-label="" className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label}</span>
      {selected && !disabled && <TickBadge data-tile-tick="" data-option-tick="" />}
    </button>
  );
}

// The "leave" look (rules_global.button_system.leave): grey outline (2px #64748B border), #334155 bold
// text, white fill, full width and 52px. Skip for now, Not now: lower priority than the main action but a
// real button.
export function LeaveButton({ children, className = "", ...props }) {
  return <button type="button" data-look="leave" {...props} className={`flex min-h-[52px] w-full items-center justify-center rounded-[14px] ${SECONDARY_TINT} px-4 py-1.5 text-center text-[18px] font-button leading-tight focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${className}`}>{children}</button>;
}

// Back stays compact in screen headers to leave room for the title (wiring rules_global.back_button).
// iconOnly: the arrow alone in a 48px box, for the shared ScreenHeader (rules_global.screen_hierarchy), and a
// 56px square in PosBottomRow (rules_global.back_button.icon_only_everywhere); the accessible name stays Back.
export function PosBackButton({ iconOnly = false, className = "", ...props }) {
  return <button type="button" data-look="other" aria-label={t("items.back")} {...props} className={`flex ${iconOnly ? "h-12 w-12" : "h-[52px] px-4"} shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-control ${SECONDARY_TINT} text-[18px] font-button focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED} ${className}`}><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d="M19 12H5M11 5l-7 7 7 7" /></svg>{iconOnly ? null : t("items.back")}</button>;
}

// rules_global.back_button.bottom_rule (14 Dec 2026): the ONE bottom row with Back (56px square) to the left of
// the screen's main button (children), grid [auto_minmax(0,1fr)] gap-2, focus order Back then the main
// button. Phone: pinned above the bottom edge (sticky, with the safe-area padding of the pinned bars), so
// both stay in view while the page scrolls. inBar: the row sits inside a bar that is already pinned (20's
// Next bar), so it adds no pinning of its own. Wide layouts (and the task column) are not pinned here.
export const BOTTOM_ROW_GRID = "grid grid-cols-[auto_minmax(0,1fr)] gap-2";
// The page (PosPage) of a phone screen with the pinned row: not a scroll box of its own (the page area
// scrolls), so the sticky row sticks to the bottom of the screen; sideways it still clips (as 20's page).
export const BOTTOM_ROW_PAGE = "overflow-x-clip! overflow-y-visible! pb-0! lg:pb-0!";
// THE PAGE COLUMN (V2-2 H): every phone row pinned to the bottom of a screen sticks to the bottom of the page
// area (PosApp data-page-area), never position fixed. The tab bar is the next item of the page column, so a
// pinned row always sits directly above it, nothing overlaps, and the page's content ends above the row.
// aboveTabBar: the tab bar shows under the row and already carries the safe area, so the row adds none.
const PINNED_BAR = "sticky bottom-0 z-10 -mx-4 border-t border-edge bg-white px-4 sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8";
const pinnedBottom = (aboveTabBar) => aboveTabBar ? "pb-3" : "pb-[calc(env(safe-area-inset-bottom)+12px)]";
export function PosPinnedBar({ aboveTabBar = false, className = "", children, ...props }) {
  return <div data-pinned-bar="" {...props} className={`${PINNED_BAR} mt-auto ${pinnedBottom(aboveTabBar)} ${className}`}>{children}</div>;
}
const BOTTOM_ROW_PINNED = `${PINNED_BAR} pt-2 ${pinnedBottom(false)}`;

// PINNED PRIMARY BUTTON ON PHONES: the bar of a result screen (Done on 28 and 31, New sale on 30). It sticks to the
// bottom of the page area, the page scrolls above it, and it takes its own place at the end, so nothing stays hidden
// behind it. The page takes RESULT_BAR_PAGE: not a scroll box of its own, no padding under the bar.
export const RESULT_BAR_PAGE = "overflow-visible! pb-0!";
export function PosResultBar({ children }) {
  return <div data-bottom-row="" className="sticky bottom-0 z-10 -mx-4 mt-auto flex flex-col items-stretch border-t border-edge bg-white px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">{children}</div>;
}
// noBack (rules_global.sheet_no_back, 27 Dec 2026): a sheet with an X in its title row has no Back; the main
// button alone takes the full width of the row.
export function PosBottomRow({ onBack, backRef, backProps = {}, children, reason = null, className = "", inBar = false, noBack = false }) {
  const { wide } = useLayoutContext();
  const taskColumn = useTaskColumn();
  const pinned = !inBar && !wide && !taskColumn;
  return (
    <div data-pos-bottom-row="" className={`${noBack ? "grid grid-cols-[minmax(0,1fr)]" : BOTTOM_ROW_GRID} ${inBar ? "" : "mt-auto"} ${pinned ? BOTTOM_ROW_PINNED : ""} ${className}`}>
      {!noBack && <PosBackButton iconOnly ref={backRef} onClick={onBack} {...backProps} className="h-14! w-14!" />}
      {children}
      {/* REASON LINE UNDER THE MAIN BUTTON (14 Dec 2026): in the main button’s column (the second), inside the pinned
          row, never under Back; it wraps inside the button’s width. A screen passes its disabled reason here. */}
      {reason && <div data-bottom-reason="" className={`${noBack ? "" : "col-start-2"} min-w-0 text-center`}>{reason}</div>}
    </div>
  );
}

// rules_global.wide_v2 B and C: the ONE action bar of every wide form. In a task column it is the strip at the bottom of
// the panel (always in view: it sticks inside the panel); pane: the same row at the end of a section of a pane, not
// sticky. The main button (children) is at the right, the secondary actions to its left, first in the DOM so that Tab
// follows the eye; the reason line is under them. Every size is in styles.css ([data-action-bar]), never on a screen.
// On the phone it draws nothing of its own: the main button, the secondary, then the line, as the screen had them.
// secondaryNote: a line about the secondary button only (56), so it is under that button and not under the main one.
// grid: the WIDE BUTTON GRID of the result screens: the footer's buttons are one centred row of the panel's columns.
export function PosActionBar({ children, secondary = null, secondaryNote = null, reason = null, pane = false, grid = false }) {
  const taskColumn = useTaskColumn();
  if (!taskColumn && !pane) return <>{children}{secondary}{secondaryNote}{reason}</>;
  return (
    <div data-action-bar={pane ? "pane" : "panel"}>
      <div data-action-buttons="" data-button-row={grid ? "" : undefined}>{secondaryNote ? <div data-action-secondary="">{secondary}{secondaryNote}</div> : secondary}{children}</div>
      {reason && <div data-action-reason="">{reason}</div>}
    </div>
  );
}

// The one selected-state component (rules_global.selected_states). kind="view" switches a view: navy
// #0F172A with white text when selected. kind="choice" sets a value in a form: mint #D1FAE5, 2px #03543F
// border, dark text and a 16px tick in the corner (so it is never colour only). Unselected is white with a
// 2px #64748B border. Solid green stays only on the one action of a screen.
// Disabled: the one disabled grey (DISABLED_LOOK, sweep_30b point 6), as every button.
// dimmed (39, 2 Dec 2026): a filter with nothing in it; it stays tappable (data-dimmed marks it). Since run 3
// (17 Dec 2026) it is the secondary tint like any unselected chip, and once selected it looks like any selected chip.
// The selected look of a view chip and the chip frame, shared with the My money range chip (wiring 33
// CUSTOM DATE RANGE: shown as selected exactly like a selected period button).
// rules_global.visual_system point 14 (17 Dec 2026): the dark filled selected chip is removed; a selected view
// chip is the same selected look as every chip (mint, 2px #03543F border, the tick).
// sweep_30b points 3 and U30(2) (23 Dec 2026): choosing a chip moves nothing. The tick sits in the chip's corner
// (CHIP_TICK; PILL_TICK inside the curve of a round chip), not before the words, and the 2px line is the 1px border
// plus 1px drawn inside it (inset ring), so a chosen chip has exactly the inside of the chip beside it.
export const VIEW_SELECTED_LOOK = "border! border-primary-alt bg-light text-[#0F172A] inset-ring-1 inset-ring-primary-alt";
// The tick never covers the words (rules_global.items_page point 13). Words on one line are under it. Words that wrap do so
// in even lines (text-balance), chosen or not, so the first line leaves the corner free: “Next cycle / (Every week)”, not
// “Next cycle (Every / week)”.
export const CHIP_FRAME = "rounded-control border-2 font-button leading-tight text-balance";
// 4px over the top line: lower it would touch the last letters of “This month” at 340px. Never over the right
// line, where it would count as overflow of the chip.
export const CHIP_TICK = "absolute right-0 -top-1";
const PILL_TICK = "absolute right-2 -top-1";

// pill: a round chip (the categories, the reasons of a balance correction).
export function ChoiceChip({ kind = "choice", selected = false, disabled = false, dimmed = false, pill = false, children, className = "", ...props }) {
  const look = disabled
    ? `border! ${DISABLED_LOOK}`
    : selected
      ? VIEW_SELECTED_LOOK
      : `border-transparent ${SECONDARY_TINT}`; // dimmed too (run 3): the tint like any unselected chip; data-dimmed stays
  return (
    <button
      type="button"
      data-chip={kind}
      data-selected={selected ? "true" : "false"}
      data-dimmed={dimmed && !selected && !disabled ? "" : undefined}
      aria-pressed={selected}
      aria-disabled={disabled || undefined}
      disabled={disabled}
      {...props}
      className={`relative flex min-h-12 min-w-12 items-center justify-center gap-1 ${CHIP_FRAME} ${pill ? "rounded-full!" : ""} px-1.5 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring disabled:cursor-not-allowed ${look} ${className}`}
    >
      {selected && !disabled && <TickBadge data-chip-tick="" className={pill ? PILL_TICK : CHIP_TICK} />}
      {children}
    </button>
  );
}

// readOnly: a card that only shows lines (the sale lines on 55 and Sale recorded, the plan summary
// and its key-value rows, an amber confirm panel). Owner decision, 17 Dec 2026: the read-only detail and
// summary lines look exactly as before. Point 15c (run 3): only their outline changes, to the 1px #E2E8F0
// hairline; 1px more padding (17px) keeps every line inside exactly where it was with the old 2px border.
export function PosCard({ children, className = "", readOnly = false, ...rest }) {
  return <section {...rest} className={`rounded-2xl ${readOnly ? `${CARD_LOOK} p-[17px]` : `${CARD_LOOK} p-4`} ${className}`}>{children}</section>;
}

export function SplitIcons({ withOwe = false, size = 20, className = "" }) {
  const isCompact = size <= 14;
  const isMedium = size <= 18;
  const plusSize = isCompact
    ? "text-[9px] font-button leading-none text-slate-800"
    : isMedium
      ? "text-xs font-button leading-none text-slate-800"
      : "text-base font-button leading-none text-slate-950";
  const gapSize = isCompact ? "gap-0.5" : isMedium ? "gap-1" : "gap-1.5";

  return (
    <span className={`inline-flex max-w-full shrink-0 items-center justify-center ${gapSize} ${className}`} aria-hidden="true">
      <Banknote size={size} className="shrink-0" />
      <span className={plusSize}>+</span>
      <Smartphone size={size} className="shrink-0" />
      {withOwe && (
        <>
          <span className={plusSize}>+</span>
          <UserRound size={size} className="shrink-0" />
        </>
      )}
    </span>
  );
}

export function PosStatusTag({ children, tone = "neutral", compact = false, large = false }) {
  const styles = {
    neutral: "border-slate-700 bg-light-press text-slate-950",
    green: "border-status-green-900 bg-status-green-100 text-status-green-950",
    amber: "border-status-amber-800 bg-status-amber-100 text-status-amber-950",
    red: "border-status-red-900 bg-status-red-100 text-status-red-950"
  };
  return <span data-status-tag={tone} className={`inline-flex min-h-8 max-w-full items-center rounded-lg border py-0.5 text-[17px] font-button ${compact ? "px-2" : "px-2.5"} ${styles[tone]}`}>{children}</span>;
}
