// The real PosApp (header and all) in headless Edge or Chrome over the DevTools protocol, at any phone
// viewport (Emulation.setDeviceMetricsOverride works below 500px). Same launch as
// tests/reasonOn18Layout.test.js: the profile's DevToolsActivePort gives the port, one retry when the
// browser fails to start, the child is awaited before its temp folder is removed, and a folder left
// behind is a warning, never a failure. The font is the app's bundled Inter (appCss inlines it).
import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { appCss, browser, exitedWithin } from "./browserLayout.js";
import { connectPage, findAppPage, launchOptions, LAUNCH_WAIT_MS, newBrowserFolder, REQUEST_WAIT_MS, SEED_WAIT_MS, sleep, waitFor } from "./edgeSession.js";

export { browser, connectPage, findAppPage, launchOptions, newBrowserFolder, sleep, waitFor };

const root = fileURLToPath(new URL("../..", import.meta.url));

// `seed` is the body of an async function run in the page before PosApp renders, with db, the
// preferences, debts, products and suppliers writers in scope; ?case=<name> picks it. A seed may also
// put a fake in saveModuleLoaders (the app's loader table), to make a save module fail to load.
// `startUp` renders App.jsx (the app's real start, before any shop is open) instead of PosApp.
// `eachLoad` is a body run on every load, also after app.reload() (no seed runs then): for a hook on window.
// `site` (createSite in builtApp.js) serves the real production build at "/"; app.open then only seeds the phone's data
// (no app is drawn) on a page of its own, and app.visit() opens the build on that data.
const SEED_PATH = "/__seed";
function entry(seeds, startUp, eachLoad, seedOnly) {
  const cases = Object.entries(seeds).map(([name, body]) => `${JSON.stringify(name)}: async () => {\n${body}\n}`).join(",\n");
  return `
import { createRoot } from "react-dom/client";
import { db } from "./src/db/db.js";
import { recordCreditSale } from "./src/db/debts.js";
import { recordCashSale } from "./src/db/sales.js";
import { setPreference } from "./src/db/preferences.js";
import { createProduct } from "./src/db/products.js";
import { recordExpense } from "./src/db/suppliers.js";
import { startShops } from "./src/db/shops.js";
import { rememberShopAccounts } from "./src/db/shopAccounts.js";
import Root from ${JSON.stringify(startUp ? "./src/App.jsx" : "./src/pos/PosApp.jsx")};
import { saveModuleLoaders } from "./src/pos/saveModules.js";
// A fresh open shop, set up by its owner: \`const shopId = await openFreshShop(); ... await becomeRole(shopId, role)\`.
async function openFreshShop() {
  for (const { name } of await indexedDB.databases()) {
    await new Promise((resolve) => { const request = indexedDB.deleteDatabase(name); request.onsuccess = request.onerror = request.onblocked = resolve; });
  }
  const { id } = await startShops();
  await setPreference("posSetupCompleted", true);
  return id;
}
const becomeRole = (shopId, role) => rememberShopAccounts([shopId], { userId: "u-1", role }, { replace: true });
const SEEDS = {${cases}};
(async () => {
  ${eachLoad}
  const params = new URLSearchParams(location.search);
  // After app.reload() the phone's data stays as it was: no wipe and no seed.
  if (!params.has("keep")) {
    await db.delete();
    await db.open();
    const seed = SEEDS[params.get("case")];
    if (seed) await seed();
  }
  window.__seeded = true;
  ${seedOnly ? "" : `createRoot(document.getElementById("root")).render(<Root />);`}
})();
`;
}

async function bundle(seeds, env, startUp, eachLoad, seedOnly) {
  const result = await build({
    stdin: { contents: entry(seeds, startUp, eachLoad, seedOnly), resolveDir: root, loader: "jsx", sourcefile: "edge-app-entry.jsx" },
    bundle: true,
    write: false,
    format: "esm",
    splitting: false,
    platform: "browser",
    jsx: "automatic",
    // App.jsx imports theme.css; the page gets its CSS from appCss. The invoice fetches its fonts by address (?url).
    loader: { ".js": "jsx", ".css": "empty", ".ttf": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"', "import.meta.env": JSON.stringify(env) },
    nodePaths: [join(root, "node_modules")],
    logLevel: "silent",
    // The spreadsheet library stays a file of its own (EXCEL_FILE), fetched only when it is asked for, as in the build.
    plugins: [{
      name: "excel-file",
      setup(context) {
        context.onResolve({ filter: /^exceljs$/ }, () => ({ path: EXCEL_FILE, external: true }));
      }
    }]
  });
  return result.outputFiles[0].text;
}

export const EXCEL_FILE = "/excel-library.js";
let excelLibrary = null;
function excelFile() {
  excelLibrary ??= build({
    stdin: { contents: `export { default } from "exceljs";`, resolveDir: root, loader: "js" },
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    logLevel: "silent"
  }).then((result) => result.outputFiles[0].text);
  return excelLibrary;
}

// How often a page is asked to leave for the empty one, and how long each time.
const EMPTY_PAGE_TRIES = 8;
const EMPTY_PAGE_WAIT_MS = 2_500;

// The page the browser gets on the test server before the first open: empty, so nothing of the app runs yet.
const START_PATH = "/__start";
const START_PAGE = `<!doctype html><html><head><link rel="icon" href="data:,"></head><body></body></html>`;

// The service workers still registered for the test server, as text ("" for none); each one is asked to go.
const WORKERS_LEFT = `(async () => {
  const list = await Promise.race([navigator.serviceWorker.getRegistrations(), new Promise((resolve) => setTimeout(resolve, 2000, null))]);
  if (!list) return "no answer in 2 s";
  for (const registration of list) registration.unregister().catch(() => {});
  return list.map(({ installing, waiting, active }) => "installing " + (installing?.state ?? "none") + ", waiting " + (waiting?.state ?? "none") + ", active " + (active?.state ?? "none")).join("; ");
})()`;

async function launch(dir, attempt, address) {
  const { profile, args } = launchOptions(dir, attempt);
  const child = spawn(browser, args, { stdio: "ignore" });
  const exited = new Promise((resolve) => child.once("exit", resolve));
  try {
    const portFile = join(profile, "DevToolsActivePort");
    const port = await waitFor(() => existsSync(portFile) && readFileSync(portFile, "utf8").split(/\r?\n/)[0], "the DevTools port", LAUNCH_WAIT_MS);
    const page = await findAppPage({ port, address });
    const session = await connectPage({ page, port });
    const close = async () => {
      session.disconnect();
      child.kill();
      await exitedWithin(exited);
    };
    return { ...session, close };
  } catch (error) {
    // A failed start: stop the browser and remove its profile so the retry starts clean.
    child.kill();
    await exitedWithin(exited);
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* removed with the temp folder later */ }
    throw error;
  }
}

// Runs `run(app)` with one browser for all the cases. app.open(caseName, width, height) loads the app
// with that seed at that viewport; app.click(source) clicks the first visible, enabled button or link
// whose text (or aria-label) matches the regex source, once the screen shows it.
export async function withEdgeApp({ seeds, env = {}, startUp = false, eachLoad = "", site = null }, run) {
  const dir = newBrowserFolder();
  const script = await bundle(seeds, env, startUp, eachLoad, Boolean(site));
  const css = site ? "" : await appCss();
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>${css}</style></head><body><div id="root"></div><script type="module" src="${site ? SEED_PATH : ""}/app.js"></script></body></html>`;
  const server = createServer((request, response) => {
    if (request.url === START_PATH) {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(START_PAGE);
      return;
    }
    if (site&& !request.url.startsWith(SEED_PATH)) {
      site.handle(request, response).catch((error) => { console.warn(`the site could not answer ${request.url}: ${error.message}`); response.destroy(); });
      return;
    }
    if (request.url.startsWith(`${site ? SEED_PATH : ""}/app.js`)) {
      response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
      response.end(script);
      return;
    }
    if (request.url === EXCEL_FILE) {
      excelFile().then((library) => {
        response.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
        response.end(library);
      }, () => response.writeHead(500).end());
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.end(html);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/`;
  let session = null;
  try {
    for (let attempt = 1; ; attempt += 1) {
      try {
        session = await launch(dir, attempt, `${base.slice(0, -1)}${START_PATH}`);
        break;
      } catch (error) {
        if (attempt >= 2) throw error;
        // Visible in the log, so a run can count start-up retries (LoadEnclaveImageW under load).
        console.warn(`the browser did not start (${error.message}); trying once more`);
      }
    }
    await session.send("Page.enable");
    // This waitFor also names the browser's open pages when it gives up.
    const { send, evaluate, waitFor, load } = session;
    // Leaves the page for the empty one and forgets the tab's history. The browser keeps 50 entries a tab; in a
    // full list it drops entries of the page now showing, so the app's next walk back (history.go) went past its
    // own start to about:blank. With nothing behind the empty page, a walk still on its way goes nowhere either.
    // A walk back that the app starts just after the request (Save on Stock arrived) cancels it, and the page stays. It is
    // then asked again, at most EMPTY_PAGE_TRIES times in all; each one more is written in the log. A page that never
    // leaves is still a failure, after the same 20 s as before.
    const emptyPage = async () => {
      for (let attempt = 1; ; attempt += 1) {
        try {
          await load([["Page.navigate", { url: "about:blank" }]], (peek) => peek("location.href === 'about:blank' && document.readyState === 'complete'").catch(() => false), "the empty page", EMPTY_PAGE_WAIT_MS);
          break;
        } catch (error) {
          if (attempt >= EMPTY_PAGE_TRIES) throw new Error(`the page did not leave for the empty page, asked ${attempt} times: ${error.message}`);
          console.warn(`the page did not leave for the empty page (asked ${attempt} times), asking again`);
        }
      }
      await send("Page.resetNavigationHistory");
    };
    const app = {
      send,
      evaluate,
      async open(caseName, width, height) {
        // The page before goes first: a sheet that the new width closes walks the browser's history back
        // (rules_global.device_back_key), and that walk would cancel the new load, leaving the old page in place.
        await emptyPage();
        // A tab that is not on the test server after the wait never got the app: it is asked for again, in the same
        // tab, at most twice more.
        for (let attempt = 1; ; attempt += 1) {
          try {
            await load([
              ["Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true }],
              ["Page.navigate", { url: `${base}${site ? SEED_PATH.slice(1) : ""}?case=${encodeURIComponent(caseName)}` }]
            ], (peek) => peek(`window.__seeded === true${site ? "" : " && !!document.querySelector('main')"}`), "the seeded app");
            break;
          } catch (error) {
            const origin = await evaluate("location.origin", REQUEST_WAIT_MS).catch(() => "unknown");
            const step = `app.open(${caseName}, ${width}px)`;
            if (`${origin}/` === base) throw new Error(`${step}: the page loaded but the app did not get ready: ${error.message}`);
            if (attempt >= 3) throw new Error(`${step}: loading the app failed ${attempt} times, the page's origin is ${origin}: ${error.message}`);
            console.warn(`${step}: the page is not on the app (origin ${origin}), loading it again`);
          }
        }
        await evaluate("document.fonts.ready.then(() => true)", SEED_WAIT_MS);
      },
      // Only with `site`: the production build, opened (or opened again) on the phone's data as it is.
      async visit() {
        await emptyPage();
        await load([["Page.navigate", { url: base }]], (peek) => peek("!!document.querySelector('main')").catch(() => false), "the built app");
      },
      // Only with `site`: the app is closed, and the phone has put its service worker to rest (a browser does that some time
      // after the last page went; only then does a waiting new version take over).
      async closeApp() {
        await emptyPage();
        await send("ServiceWorker.enable");
        await send("ServiceWorker.stopAllWorkers");
        await send("ServiceWorker.disable");
      },
      // Only with `site`: a phone that never opened the app, with its data kept (no service worker, no kept files).
      // The old page is gone before its service worker is removed, and no worker is left when this ends.
      async forgetApp() {
        await emptyPage();
        await send("Storage.clearDataForOrigin", { origin: base.slice(0, -1), storageTypes: "service_workers,cache_storage" });
        await send("Network.clearBrowserCache");
        // about:blank cannot see the workers of the test server; its empty page can.
        await load([["Page.navigate", { url: `${base.slice(0, -1)}${START_PATH}` }]], (peek) => peek(`location.pathname === "${START_PATH}" && document.readyState === "complete" && !document.getElementById("root")`).catch(() => false), "the empty page of the test server", 20_000);
        let left = "not known";
        await waitFor(async () => {
          left = await evaluate(WORKERS_LEFT, 5_000);
          if (left) console.warn(`forgetApp: a service worker was left (${left})`);
          return !left;
        }, "the service worker to be gone", 10_000).catch((error) => { throw new Error(`${error.message}; left: ${left}`); });
        await emptyPage();
      },
      // A real page reload on the same data (only with startUp: PosApp alone has no start of its own).
      async reload() {
        await evaluate(`history.replaceState(null, "", location.search + (location.search.includes("keep") ? "" : "&keep=1")), window.__seeded = false, true`, SEED_WAIT_MS);
        await load([["Page.reload"]], (peek) => peek("window.__seeded === true && !!document.querySelector('main')").catch(() => false), "the reloaded app");
        await evaluate("document.fonts.ready.then(() => true)", SEED_WAIT_MS);
      },
      click: (source) => waitFor(() => evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(source)});
        const name = (el) => (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim();
        // A row of the account sheet also answers to its word alone, without the hint line under it (rules_global.items_page
        // point 8: Settings has one for the owner).
        const word = (el) => { const hint = el.querySelector("[data-account-detail]"); return hint ? el.textContent.replace(hint.textContent, "").trim() : null; };
        const el = [...document.querySelectorAll("button, a[href]")].find((b) => (re.test(b.textContent.replace(/\\s+/g, " ").trim()) || re.test(name(b)) || (word(b) !== null && re.test(word(b)))) && b.offsetParent && !b.disabled && !b.closest("[inert]"));
        if (!el) {
          // rules_global.sell_tiles_four: an item tile ("^Rice, ") that is not among the four is behind Show more, as for a person.
          const more = document.querySelector("[data-sell-tiles-toggle]");
          if (${/^\^.+, $/.test(source)} && more?.offsetParent && more.textContent.trim() === "Show more") more.click();
          return false;
        }
        el.click();
        return true;
      })()`), `a control ${source}`),
      // Sell with every item tile showing (Show more pressed while there are items behind it: each press adds 8): for a
      // check of the grid.
      async allItems() {
        const toggle = `document.querySelector("[data-sell-tiles-toggle]")`;
        await waitFor(() => evaluate(`!!document.querySelector("[data-item-tile]")`), "the item tiles");
        await waitFor(() => evaluate(`(${toggle} ? (${toggle}.click(), false) : [...document.querySelectorAll("main button")].some((b) => /New item$/.test(b.textContent)))`), "every item tile");
      },
      // Waits until a visible control matches (without clicking).
      shows: (source) => waitFor(() => evaluate(`(() => {
        const re = new RegExp(${JSON.stringify(source)});
        return [...document.querySelectorAll("button, a[href], [role=radio]")].some((b) => re.test((b.getAttribute("aria-label") || "") + " " + b.textContent.replace(/\\s+/g, " ").trim()) && b.offsetParent);
      })()`), `a control ${source}`),
      type: async (text) => {
        for (const char of text) await send("Input.insertText", { text: char });
      },
      measure: () => evaluate(MEASURE_BUTTONS),
      // Navigation helpers (tests reach screens through these, so a change of shell changes only them).
      // Sell from wherever the app is: the Sell tab (the sidebar's Sell row on wide); already on Sell nothing is clicked.
      // On Sell: the Items | Amount switch, or (a salesperson who must add items has no switch) the quiet
      // “owner needs items” tile, which only Sell shows. On wide the sidebar's Sell row would push the keypad
      // over 20, so nothing is tapped on Sell; the app opens there (layout_v2 point 2).
      async toSell() {
        const check = () => evaluate(`[...document.querySelectorAll('[role="radio"][aria-label="Sell by amount"], [data-owner-needs-items]')].some((b) => b.offsetParent)`);
        // The items load after the page: give Sell a moment to draw them before deciding.
        const onSell = await waitFor(check, "Sell", 1500).catch(() => false);
        if (!onSell) await app.tab("Sell");
        await sleep(150);
      },
      // Home's content (22): the Home slot's root (layout_v2 point 10).
      async toHome() { await app.tab("Home"); },
      // The account sheet (layout_v2 point 4): click the account button in the header. `source` is kept for the
      // tests that passed their own text for the old Menu button; the button is found by what it is.
      async openMenu(_source) {
        await waitFor(() => evaluate(`(() => { const b = document.querySelector("[data-account-button]"); if (!b || !b.offsetParent) return false; b.click(); return true; })()`), "the account button");
        await sleep(150);
      },
      // A row of the account sheet (opens it first): Settings, Switch, Sign out, Sign in; the row is a regex source:
      // "Settings" is "^Settings". The rows the old Menu drawer had besides these are slots now, or live in one:
      // Home the Home slot, Items the Items slot, My money the Money slot, Today’s transactions a button on Home;
      // they are reached there, as a person does.
      async menuRow(label, { menu } = {}) {
        if (label === "Home") return app.tab("Home");
        if (label === "Items") return app.tab("Items");
        if (label === "My money") return app.tab("Money");
        if (/^Today/.test(label)) {
          await app.tab("Home");
          await app.click(`^${label}`);
          await sleep(150);
          return undefined;
        }
        await app.openMenu(menu);
        await app.click(`^${label}`);
        await sleep(150);
        return undefined;
      },
      // A slot of the bottom bar (layout_v2 point 5): Home, Items, Sell, Owed, Money (My money 33).
      async tab(name) {
        // Wide screens have no tab bar (layout_v2 point 13): the sidebar or rail row for the same place (Money is
        // the My money row).
        // From a phone screen without the bar (Settings, a form, the sale flow) the on-screen Back is pressed until it
        // shows, as a person would (the harness's goHome does the same); a question that Back asks is the test's. A sheet
        // with an X has no Back (sheet_no_back: Review and charge, 55): its X, "Close", is pressed there.
        for (let presses = 0; presses < 6 && !(await evaluate(`!!document.querySelector("[data-tab-bar], [data-side-nav]")`)); presses += 1) {
          await app.click("^Back$|^Close$");
          await sleep(150);
        }
        if (!(await evaluate(`!!document.querySelector("[data-tab-bar]")`))) {
          // The place is Owed for the tests; its row says Debtors (renamed by the owner, 31 Dec 2026).
          await app.click(`^${{ Money: "My money", Owed: "Debtors" }[name] ?? name}$`);
          await sleep(150);
          return;
        }
        const word = name;
        const route = { Home: "Home", Sell: "Sell", Items: "MyItems", Owed: "PeopleWhoOweYou", Money: "MyMoney", Today: "TodaysTransactions" }[word];
        await waitFor(() => evaluate(`(() => {
          const tab = [...document.querySelectorAll("[data-tab-bar] button")].find((b) => b.getAttribute("data-tab") === ${JSON.stringify(route)} && b.offsetParent);
          if (!tab) return false;
          tab.click();
          return true;
        })()`), `the ${word} tab`);
        await sleep(150);
      },
      // rules_global.sell_items_first: Sell opens on Items when the shop has an active item. A check written
      // for the keypad (15) opens Sell and then the Amount segment, as a person would; with no item Sell
      // opens the keypad already. Waits for the selected Amount segment (15 has it selected, the items screen does not).
      async sellByAmount() {
        const keypad = `[...document.querySelectorAll('[role="radio"][aria-label="Sell by amount"]')].some((b) => b.getAttribute("aria-checked") === "true" && b.offsetParent)`;
        const amount = `document.querySelector('[role="radio"][aria-label="Sell by amount"]')`;
        await app.toSell();
        await waitFor(() => evaluate(`!!${amount} || ${keypad}`), "Sell (the items screen or the keypad)");
        await evaluate(`(() => { const radio = ${amount}; if (radio && radio.getAttribute("aria-checked") !== "true") radio.click(); return true; })()`);
        await waitFor(() => evaluate(keypad), "the keypad (15)");
      }
    };
    // one_path_select_first (ITEM 27): 15 has no payment row; every sale is paid on 55 (D9 on wide). A step
    // written for an old 15 tile (Done, MoMo, Owe, Split) is done there the one way a person now does it:
    // Next · {total}, the tile on 55 / D9, then Done (Cash) or Next. As posAppHarness's payThroughReview.
    const OLD_SELL_TILES = { "^Done": ["^Cash$", "^Done$"], "^Done$": ["^Cash$", "^Done$"], "^Owe$": ["^Owe$", "^Next$"], "^MoMo$": ["^MoMo$", "^Next$"], "^Split$": ["^Split payment$", "^Next$"], "^Split": ["^Split payment$", "^Next$"], "^Cash$": ["^Cash$"], "^Split payment$": ["^Split payment$", "^Next$"] };
    // The keypad in front: not the 15 drawn (inert) under the Review and pay sheet (layout_v2 point 8 step b).
    const onKeypad = () => evaluate(`[...document.querySelectorAll('[role="radio"][aria-label="Sell by amount"]')].some((b) => b.getAttribute("aria-checked") === "true" && b.offsetParent && !b.closest("[inert]"))`);
    // Steps: a regex source clicks that control; "type:<text>" focuses the first visible text field on
    // the page and types the text there; "sell:amount" opens Sell on the keypad (app.sellByAmount); "menu:open"
    // opens the account sheet (the account button, whatever its name).
    app.steps = async (steps) => {
      for (const step of steps) {
        if (step === "sell:amount") await app.sellByAmount();
        else if (step === "menu:open") await app.openMenu();
        else if (step.startsWith("tab:")) await app.tab(step.slice(4));
        // The steps of the tests written before the tab was renamed Debtors: the same place, by its slot or its row.
        else if (step === "^Owed$" || step === "Owed|owe") await app.tab("Owed");
        else if (OLD_SELL_TILES[step] && await onKeypad()) {
          await app.click("^Next · ");
          await sleep(150);
          for (const next of OLD_SELL_TILES[step]) { await app.click(next); await sleep(150); }
        } else if (step.startsWith("type:")) {
          await waitFor(() => evaluate(`(() => { const field = [...document.querySelectorAll("main input")].find((el) => el.offsetParent && !el.disabled && !el.readOnly); if (!field) return false; field.focus(); return true; })()`), "a text field");
          await app.type(step.slice(5));
        } else await app.click(step);
        await sleep(150);
      }
    };
    await run(app);
  } finally {
    await session?.close();
    server.close();
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.warn(`could not remove ${dir}: ${error.code}`);
    }
  }
}

// Every visible button, link and radio on the page (dialogs included): its look (data-look), box,
// whether its content overflows, and how many lines its text takes (text nodes only; icons and child
// boxes are not lines). Animations are finished first (headless Edge can freeze them at 0ms).
export const MEASURE_BUTTONS = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const lines = (el) => {
    const tops = new Set();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top / 4));
    }
    return tops.size;
  };
  const controls = [...document.querySelectorAll("button, a[href], [role=radio]")].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden");
  return {
    innerWidth, innerHeight,
    scrollWidth: document.documentElement.scrollWidth,
    controls: controls.map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        text: el.textContent.replace(/\\s+/g, " ").trim(),
        label: el.getAttribute("aria-label") || "",
        look: el.getAttribute("data-look") || "",
        top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width,
        overflow: el.scrollWidth > el.clientWidth + 0.5,
        lines: lines(el),
        border: cs.borderTopStyle + " " + cs.borderTopWidth + " " + cs.borderTopColor,
        radius: cs.borderTopLeftRadius,
        color: cs.color,
        background: cs.backgroundColor,
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        underline: cs.textDecorationLine.includes("underline")
      };
    })
  };
})()`;
