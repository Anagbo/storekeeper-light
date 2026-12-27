// Drives the real PosApp (src/pos/PosApp.jsx) in a test: the real screens, the real route state
// and save handlers, the real writers on fake-indexeddb, the phone back controller on a fake
// window.history. Screens mount and unmount as in the app (render with { unmount: true }) and
// effects run only when their deps change (flushEffects tracked), as React runs them.
import assert from "node:assert/strict";
import { after } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./renderJsx.js";

// Every app still mounted when the test file ends is unmounted, as closing the page would: its
// effect cleanups run, so a long timer (the midnight timer in useTodayRange.js) does not keep node
// from exiting.
const openApps = new Set();
after(() => {
  for (const app of openApps) app.unmount();
});

function fakeHistory() {
  return {
    entries: [{ state: null }],
    index: 0,
    get state() { return this.entries[this.index].state; },
    pushState(state) { this.entries.splice(this.index + 1); this.entries.push({ state }); this.index += 1; },
    replaceState(state) { this.entries[this.index] = { state }; },
    go(steps) {
      const to = this.index + steps;
      if (to < 0 || to >= this.entries.length) return;
      this.index = to;
      for (const listener of window.__listeners.popstate ?? []) listener({ state: this.state });
    },
    back() { this.go(-1); }
  };
}

// width: the window width layout.js reads (no width = the phone, as before).
function installWindow(width) {
  const listeners = {};
  globalThis.window = {
    __listeners: listeners,
    ...(width === undefined ? {} : { innerWidth: width }),
    history: fakeHistory(),
    location: { href: "http://localhost/" },
    addEventListener(type, listener) { (listeners[type] ??= []).push(listener); },
    removeEventListener(type, listener) { listeners[type] = (listeners[type] ?? []).filter((item) => item !== listener); },
    setInterval() { return 0; },
    clearInterval() {},
    // layout.js listens to these to see a breakpoint crossed; app.resize(width) fires them.
    matchMedia(query) {
      const px = Number(/(\d+)px/.exec(query)?.[1]);
      return {
        get matches() { return (globalThis.window.innerWidth ?? 0) >= px; },
        addEventListener(type, listener) { (listeners.mediaChange ??= []).push(listener); },
        removeEventListener(type, listener) { listeners.mediaChange = (listeners.mediaChange ?? []).filter((item) => item !== listener); }
      };
    }
  };
  globalThis.document ??= { visibilityState: "visible", addEventListener() {}, removeEventListener() {} };
}

// settle() rounds. A real 2 ms timer costs about 16 ms on Windows (timer granularity), so a round
// is one event-loop turn (setImmediate) instead, unless a short timer is pending: then the round
// waits a real 2 ms timer so that timer can fire, as it would have before. SK_SETTLE=legacy puts
// back the old settle exactly (every round a real 2 ms timer, no timer tracking).
const LEGACY_SETTLE = process.env.SK_SETTLE === "legacy";
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const timerTick = () => new Promise((resolve) => realSetTimeout(resolve, 2));
const turnTick = () => new Promise((resolve) => setImmediate(resolve));
// Timers of 1 second or less that have been started and have not run or been cleared yet (the
// 0 ms focus moves in WideDialog.jsx, the 300 ms note debounce in ManualDebtScreens.jsx). Longer
// ones (the 15 s save timeout, the 2 s and 6 s messages) were never waited for by the old settle.
const SHORT_TIMER_MS = 1000;
const shortTimers = new Set();
if (!LEGACY_SETTLE) {
  const trackedSetTimeout = function setTimeout(callback, ms, ...args) {
    const delay = ms === undefined ? 0 : Number(ms);
    if (typeof callback !== "function" || !(delay <= SHORT_TIMER_MS)) return realSetTimeout(callback, ms, ...args);
    const handle = realSetTimeout((...callArgs) => { shortTimers.delete(handle); return callback(...callArgs); }, ms, ...args);
    shortTimers.add(handle);
    return handle;
  };
  for (const key of Object.getOwnPropertySymbols(realSetTimeout)) trackedSetTimeout[key] = realSetTimeout[key];
  globalThis.setTimeout = trackedSetTimeout;
  globalThis.clearTimeout = function clearTimeout(handle) {
    for (const timer of shortTimers) if (timer === handle || (typeof handle === "number" && Number(timer) === handle)) shortTimers.delete(timer);
    return realClearTimeout(handle);
  };
}
// The payment controls 15 had before ITEM 27, mapped to the choice on 55 (null for anything else).
const OLD_SELL_TILES = [["Done", "Cash"], ["Owe", "Owe"], ["MoMo", "MoMo"], ["Split payment", "Split payment"], ["Split", "Split payment"]];
function oldSellTile(label) {
  for (const [name, choice] of OLD_SELL_TILES) {
    if (label instanceof RegExp ? label.test(name) : label === name) return choice;
  }
  return null;
}

// Work still queued for the next turn (fake-indexeddb schedules each step with setImmediate).
const turnQueued = () => process.getActiveResourcesInfo().includes("Immediate");

// Phone request is on by default here so 61 still asks when the owner has to choose; pass { env: {} } for it off.
// generation: shopGeneration of the same bundle; the app then remounts when it changes, as App.jsx does it (a shop
// switch, the owner lock). Without it the one PosApp stays.
export async function openPosApp({ env = { VITE_ENABLE_MOMO_PHONE_REQUEST: "true" }, width, entry = "src/pos/PosApp.jsx", generation } = {}) {
  installWindow(width);
  const errors = [];
  const warnings = [];
  const originalError = console.error;
  const originalWarn = console.warn;
  console.error = (...args) => { errors.push(args); };
  console.warn = (...args) => { warnings.push(args); };
  const { default: PosApp } = await loadJsx(entry, env);
  const root = { type: PosApp, props: {}, get key() { return generation?.(); } };
  const view = render(root, { unmount: true });

  const app = {
    view,
    errors,
    warnings,
    restoreConsole() { console.error = originalError; console.warn = originalWarn; },
    // Takes the whole app out of the tree: every effect cleanup runs (timers cleared, listeners removed).
    unmount() {
      openApps.delete(app);
      for (const instance of view.instances.values()) {
        for (const hook of instance.hooks) if (typeof hook?.cleanup === "function") hook.cleanup();
      }
      view.instances.clear();
    },
    // Render, run the effects, let the database and the lazy screens finish. A save in progress
    // holds the phone's back button (browserBack.js), so wait until nothing holds it and the
    // screen has stopped changing; give up after about 20 seconds. Not legacy: a round also is not
    // stable while a short timer is pending or other work is queued for the next turn, or while the
    // screen says a PIN is being checked: the key calculation (WebCrypto) runs off the event loop, so
    // nothing is queued for it and the screen stands still until it is done.
    async settle(rounds = 20, { tap = true } = {}) {
      // What is waited for here followed something the person did: browserBack.js adds entries only after a tap.
      if (tap) for (const listener of window.__listeners.click ?? []) listener({ type: "click" });
      let stable = 0;
      let last = "";
      const deadline = Date.now() + 20_000;
      for (let index = 0; LEGACY_SETTLE ? index < 10_000 : Date.now() < deadline; index += 1) {
        if (stable >= rounds) break;
        view.rerender();
        flushEffects(view, { tracked: true });
        await (LEGACY_SETTLE || shortTimers.size > 0 ? timerTick() : turnTick());
        const now = `${app.route}|${app.text()}`;
        const saving = (globalThis.__posBrowserBack?.blockers ?? 0) > 0;
        const busy = !LEGACY_SETTLE && (shortTimers.size > 0 || turnQueued() || now.includes("Checking…"));
        stable = !saving && !busy && now === last ? stable + 1 : 0;
        last = now;
      }
      view.rerender();
      return app;
    },
    get state() { return [...view.instances].find(([path]) => /^root>PosApp(#[^>]*)?$/.test(path))[1].hooks[0].value; },
    get route() { return app.state.current; },
    // The current screen's params as it is drawn: its route params and, on 15, 20 and 55, its values in the
    // sale-draft store (layout_v2 point 6: the sale in progress is no longer in the route params).
    get params() {
      const { current, params } = app.state;
      return { ...params, ...(globalThis.__posSaleDraft?.get()[current] ?? {}) };
    },
    // The sale-draft store as it is now (keypad, cart, payment choice, kept drafts).
    get saleDraft() { return globalThis.__posSaleDraft?.get() ?? {}; },
    text() { return textOf(view.tree); },
    // The innermost button whose visible text (or accessible name) matches.
    button(label) {
      let found = null;
      for (const node of walk(view.tree)) {
        const isButton = node.type === "button" || (typeof node.type === "function" && /Button$/.test(node.type.name));
        if (!isButton) continue;
        const text = textOf(node).trim();
        const name = node.props?.["aria-label"];
        const matches = label instanceof RegExp ? label.test(text) || (name && label.test(name)) : text === label || name === label;
        if (matches) found = node;
      }
      if (!found) throw new Error(`No button "${label}" on ${app.route}: ${app.text().slice(0, 400)}`);
      return found;
    },
    async tap(label) {
      // rules_global.one_path_select_first (ITEM 27, 14 Dec 2026): 15 has no payment row and no Done. A test
      // that taps Done, Owe, MoMo or Split on 15 walks the one path a person now takes: Next · {total} on 15,
      // the method chosen on Review and pay (55, or D9 on wide), then Done for Cash or Next for the others.
      const method = app.route === "Sell" ? oldSellTile(label) : null;
      if (method) return app.payThroughReview(method);
      const button = app.button(label);
      if (button.props.disabled) throw new Error(`Button "${label}" is disabled on ${app.route}`);
      await button.props.onClick?.({ preventDefault() {}, stopPropagation() {} });
      return app.settle();
    },
    // From 15: Next, then the method on 55 (D9 on wide), then its bottom button. Stops early where the app
    // does (87 on a shared phone with nobody chosen, or a large-amount question).
    async payThroughReview(method) {
      await app.tap(/^Next · /);
      if (app.route !== "ReviewAndPay" && app.route !== "SellWithItems") return app;
      await app.tap(method);
      return app.tap(method === "Cash" ? /^Done$/ : "Next");
    },
    // rules_global.sell_items_first: Sell opens on Items when the shop has an active item. A test written
    // for the keypad (15) opens Sell and then the Amount segment, as a person would; with no item in the
    // shop Sell already opens the keypad and nothing more is tapped.
    async sellByAmount() {
      await app.toSell();
      if (app.route === "SellWithItems") await app.tap("Sell by amount");
      if (app.route !== "Sell") throw new Error(`Sell by amount ended on ${app.route}, not the keypad`);
    },
    input(name) {
      for (const node of walk(view.tree)) {
        // A money field (MoneyField) is named "{label}, {currency name}": its label finds it too.
        const label = node.props?.["aria-label"];
        if (node.type === "input" && (label === name || (typeof label === "string" && node.props?.["data-field-type"] === "money" && label.startsWith(`${name}, `)) || node.props?.id === name)) return node;
      }
      throw new Error(`No input "${name}" on ${app.route}`);
    },
    // The amount a keypad screen shows, by the output's accessible name (26 since 15 Nov 2026).
    amountShown(name) {
      for (const node of walk(view.tree)) {
        if (node.type === "output" && node.props?.["aria-label"] === name) return textOf(node);
      }
      throw new Error(`No amount "${name}" on ${app.route}`);
    },
    async type(name, value) {
      app.input(name).props.onChange({ target: { value } });
      return app.settle();
    },
    async keys(digits) {
      for (const digit of digits) await app.tap(digit);
      return app;
    },
    // The Menu drawer (wiring 23): the dialog named Menu, or null when it is closed.
    drawer() {
      return [...walk(view.tree)].find((node) => node.type === "aside" && node.props?.role === "dialog" && node.props?.["aria-label"] === "Menu") ?? null;
    },
    // The account button in the header (layout_v2 point 4), or null where the header has none (wide screens,
    // 74, 93 and the screens that hide it).
    accountButton() {
      return [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["data-account-button"] !== undefined) ?? null;
    },
    // The account button, then a row of the sheet (Settings, Switch, Sign out, Sign in). The rows the old Menu
    // drawer had besides these are slots now, or live in one: Home the Home slot, Items the Items slot, My money
    // the Money slot, Today’s transactions a button on Home (menuRow below maps them).
    async menu(row) {
      if (!app.accountButton()) throw new Error(`No account button on ${app.route}`);
      await app.openMenu();
      const sheet = app.drawer();
      if (!sheet) throw new Error(`The account sheet did not open on ${app.route}`);
      const button = [...walk(sheet)].find((node) => node.type === "button" && textOf(node).startsWith(row));
      if (!button) throw new Error(`No row "${row}" in the account sheet`);
      await button.props.onClick();
      return app.settle();
    },
    // The wide rail or sidebar (layout.js), or null in the phone layout.
    sideNav() {
      return [...walk(view.tree)].find((node) => node.type === "nav" && node.props?.["data-side-nav"]) ?? null;
    },
    // A sidebar or rail row by its route (Home, Sell, PeopleWhoOweYou, TodaysTransactions, MyMoney, MyItems,
    // SettingsProfitTools).
    async side(route) {
      const nav = app.sideNav();
      const row = nav && [...walk(nav)].find((node) => node.type === "button" && node.props?.["data-side-row"] === route);
      if (!row) throw new Error(`No sidebar row "${route}" on ${app.route}`);
      await row.props.onClick();
      return app.settle();
    },
    // Navigation helpers (tests reach screens through these, so a change of shell changes only them).
    // The Sell screen from wherever the app is. The app opens on Sell (layout_v2 point 2), so at the start it is
    // a no-op; on Sell (15 or 20) or on a screen reached from it nothing is tapped; elsewhere the Sell tab.
    async toSell() {
      if (["Sell", "SellWithItems", "ReviewAndPay"].includes(app.route)) return app;
      return app.tab("Sell");
    },
    // Home's content (22): the Home slot's root (layout_v2 point 10).
    async toHome() { return app.goHome(); },
    // The account sheet: tap the account button in the header.
    async openMenu() {
      const button = app.accountButton();
      if (!button) throw new Error(`No account button on ${app.route}`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      return app.settle();
    },
    // A row of the account sheet (opens it first). Former Menu rows that are slots now go to their slot, as a person
    // does: Home the Home slot, Items the Items slot, My money the Money slot; Today’s transactions is a button on
    // Home.
    async menuRow(label) {
      if (label === "Home") return app.goHome();
      if (label === "Items") return app.tab("Items");
      if (label === "My money") return app.tab("Money");
      if (/^Today/.test(label)) {
        await app.goHome();
        // Home's own button, not the Today tab that has the same name (bottom_bar_today).
        const named = new RegExp(`^${label}`);
        const own = [...walk(view.tree)].find((node) => node.type === "button" && node.props?.["data-tab"] === undefined && (named.test(textOf(node).trim()) || named.test(node.props?.["aria-label"] ?? "")));
        if (!own) return app.tap(named);
        await own.props.onClick({ preventDefault() {}, stopPropagation() {} });
        return app.settle();
      }
      return app.menu(label);
    },
    // A slot of the bottom bar (layout_v2 point 5): Home, Items, Sell, Owed or Money (My money 33). On wide
    // screens (no bar) the sidebar row for the same place.
    async tab(name) {
      const route = { Home: "Home", Sell: "Sell", Items: "MyItems", Owed: "PeopleWhoOweYou", Money: "MyMoney", Today: "TodaysTransactions" }[name];
      if (!route) throw new Error(`No tab "${name}"`);
      if (app.sideNav()) return app.side(route);
      const bar = [...walk(view.tree)].find((node) => node.type === "nav" && node.props?.["data-tab-bar"] !== undefined);
      const button = bar && [...walk(bar)].find((node) => node.type === "button" && node.props?.["data-tab"] === route);
      if (!button) throw new Error(`No ${name} tab on ${app.route}: ${app.text().slice(0, 200)}`);
      await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
      return app.settle();
    },
    // The tab bar, or null where it is hidden (layout_v2 point 5).
    tabBar() {
      return [...walk(view.tree)].find((node) => node.type === "nav" && node.props?.["data-tab-bar"] !== undefined) ?? null;
    },
    // The app is on its start screen: Sell (20 when the shop has an item, else 15; layout_v2 point 2), or 21 for
    // a first-run owner. The test's own message, when it had one, goes in `message`.
    expectAtStart(message) {
      assert.ok(["Sell", "SellWithItems", "HowDoYouWantToSell"].includes(app.route), message ?? `the start screen (Sell, or 21 on a first run), not ${app.route}`);
    },
    // V2-4 (layout_v2 point 9): on the phone a cash, merchant-confirmed MoMo or Cash + MoMo sale ends on Sell with the
    // cart empty and the strip (Sale recorded · amount, Send receipt, Details), not on 30. Returns the strip's sale.
    expectSaleStrip(message) {
      assert.ok(["Sell", "SellWithItems"].includes(app.route), `${message ?? "the sale"}: Sell with the strip, not ${app.route}`);
      assert.ok([...walk(app.view.tree)].some((node) => node.props?.["data-sale-strip"] !== undefined), `${message ?? "the sale"}: the strip shows`);
      const sale = globalThis.__posSaleDraft?.lastSale();
      assert.ok(sale, `${message ?? "the sale"}: the strip holds the sale`);
      // The sale draft ended with the save: nothing is kept but Sell's own empty amount (no cart, choice, parts or reason).
      const { Sell: sell, ...rest } = app.saleDraft;
      assert.deepEqual(rest, {}, `${message ?? "the sale"}: the sale draft is gone`);
      assert.ok(!sell?.amountText && !sell?.amountPesewas, `${message ?? "the sale"}: the amount is empty`);
      return sale;
    },
    // Home's content (22) is shown: the Home slot's root (route Home).
    expectAtHome(message) {
      assert.equal(app.route, "Home", message);
    },
    // The Home slot's root from any screen: the sidebar's Home on wide screens; where the tab bar shows, its Home
    // slot; from a screen without the bar (a form, a result, the sale flow) the phone Back is pressed until it does,
    // as a person would, then the Home slot. A question that Back asks (Leave) is the test's to answer.
    async goHome() {
      if (app.sideNav()) return app.side("Home");
      for (let presses = 0; !app.tabBar() && presses < 12; presses += 1) await app.phoneBack();
      if (!app.tabBar()) throw new Error(`No way to the Home slot from ${app.route}`);
      return app.tab("Home");
    },
    // The window resized across a layout breakpoint (layout.js matchMedia listeners).
    async resize(width) {
      window.innerWidth = width;
      for (const listener of window.__listeners.mediaChange ?? []) listener();
      return app.settle();
    },
    // The phone's back button.
    async phoneBack() {
      window.history.back();
      return app.settle(20, { tap: false });
    }
  };
  openApps.add(app);
  await app.settle();
  return app;
}