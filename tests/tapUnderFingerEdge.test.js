import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { press as realPress, windowHeight } from "./helpers/realTap.js";
import { stockShop } from "./helpers/uploadStock.js";

// SLOW tier, real Edge. On the phone the rows over the items (and on Sell the bar and the tab bar) go while Find item is
// typed in and come back after it. The tap that takes the focus away, and the one right after it, press what was under
// the finger. Real presses (down, a time, up), quick and slow, by touch and by mouse. Prints what each tap hit.
// TAP_PAGE=<Sell, Stock arrived or Items> takes that page alone.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const ONLY = process.env.TAP_PAGE;
const SHOP = stockShop({ more: 40 });
const SEEDS = {
  plain: SHOP,
  // Offline: the strip under the header.
  strip: `${SHOP}
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });`,
  // "Waiting to sync" for 25 minutes: the amber chip in the header, and the phone tries to send again and again.
  waiting: `${SHOP}
  const { appDb } = await import("./src/db/appDb.js");
  await appDb.settings.put({ key: "connectedShopIds", value: [shopId] });
  await appDb.meta.put({ key: "auth", refreshToken: "stub-refresh", refreshExpiresAt: Date.now() + 86400000, userId: "u1", role: "owner", shopIds: [shopId], phone: "+233244123456", name: "Ama" });
  await recordCashSale({ amountPesewas: 500, cashReceivedPesewas: 500 });
  await db.outbox.toCollection().modify({ createdAt: Date.now() - 25 * 60000 });`
};
const SIZES = [[340, 667], [360, 800], [412, 915]];
const QUERY = "Shop item";
// How a press is made: [name, touch or mouse, ms between down and up].
const PRESSES = [["touch", true, 20], ["slow touch", true, 250], ["slow mouse", false, 250]];

// In the page: the name of the control at an element, what is in view, and every click there was.
const TOOLS = `(() => {
  const nameOf = (el) => {
    const control = el?.closest?.("button, a[href], [role=radio], label, input");
    if (!control) return null;
    if (control.dataset.itemTile) return "tile " + control.dataset.itemTile;
    if (control.dataset.tileLess) return "Less " + control.dataset.tileLess;
    const item = control.querySelector("[data-item-name]");
    return item ? "item " + item.textContent : control.getAttribute("aria-label") || control.textContent.replace(/\\s+/g, " ").trim() || control.tagName;
  };
  const find = () => document.querySelector("main input").closest("label");
  const shown = (el) => el && el.getClientRects().length > 0;
  const inView = () => {
    const area = document.querySelector("[data-page-area]").getBoundingClientRect();
    const stuck = [...document.querySelectorAll("[data-sell-stuck]")].filter((el) => getComputedStyle(el).position === "sticky").map((el) => el.getBoundingClientRect().bottom);
    const bars = [...document.querySelectorAll("[data-sell-bar], [data-stock-buttons], [data-pos-bottom-row]")].filter(shown).map((el) => el.getBoundingClientRect().top);
    const under = Math.max(area.top, find().getBoundingClientRect().bottom, ...stuck), limit = Math.min(area.bottom, ...bars);
    return (el) => { const r = el.getBoundingClientRect(); return r.top >= under - 1 && r.bottom <= limit + 1; };
  };
  const at = (el, part) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width * part, y: r.top + r.height / 2 }; };
  window.__tap = {
    nameOf,
    clicks: [],
    aim(kind) {
      const all = [...document.querySelectorAll("[data-item-tile], main [data-item-name]")].map((el) => el.closest("button"));
      const view = inView();
      const rows = all.filter(view);
      const second = rows.find((el) => el.getBoundingClientRect().top > rows[0].getBoundingClientRect().top + 10);
      const buttons = [...document.querySelectorAll("main button")];
      const el = kind === "first" ? rows[0] : kind === "second" ? second ?? rows[0] : kind === "last" ? rows.at(-1)
        : kind === "less" ? [...document.querySelectorAll("[data-tile-less]")].find(view)
        : kind === "new" ? buttons.find((b) => /New item$/.test(b.textContent))
        : kind === "more" ? document.querySelector("[data-sell-tiles-toggle]")
        : kind === "bar" ? buttons.find((b) => shown(b) && /^(Next|Save|Stock arrived)/.test(b.textContent.trim())) : null;
      if (!shown(el)) return null;
      if (kind === "new" || kind === "more") el.scrollIntoView({ block: "center" });
      return at(el, kind === "less" ? 0.5 : 0.4);
    },
    name: ({ x, y }) => nameOf(document.elementFromPoint(x, y)),
    count: (tile) => Number(document.querySelector('[data-item-tile="' + tile + '"] [data-count-badge]')?.textContent.match(/\\d+/)?.[0] ?? 0)
  };
  window.addEventListener("click", (event) => { if (event.isTrusted) window.__tap.clicks.push(nameOf(event.target)); }, true);
  // What moved the page, and when: every change of the strip and of the place of Find item, and every press.
  const moves = window.__tap.moves = [];
  const now = () => Math.round(performance.now());
  let last = "";
  (function look() {
    const input = document.querySelector("main input");
    const seen = "strip " + (document.querySelector("[data-sync-strip]")?.dataset.syncStrip ?? "none") + " chip " + (document.querySelector("[data-sync-chip]")?.dataset.syncChip ?? "none") + ", Find item " + (input ? Math.round(input.getBoundingClientRect().top) : "none");
    if (seen !== last) moves.push(now() + ": " + seen);
    last = seen;
    requestAnimationFrame(look);
  })();
  for (const name of ["pointerdown", "pointerup", "pointercancel", "mousedown", "focusin", "focusout"]) window.addEventListener(name, (event) => moves.push(now() + ": " + name + (event.clientY === undefined ? "" : " " + Math.round(event.clientY)) + " " + nameOf(event.target)), true);
  return true;
})()`;

const press = (app, point, touch, ms) => realPress(app, point, { touch, ms });
const nameAt = (app, point) => app.evaluate(`window.__tap.name(${JSON.stringify(point)})`);
const clicksOf = async (app) => {
  await sleep(120);
  return app.evaluate("window.__tap.clicks.splice(0)");
};
const aim = async (app, kind) => {
  const point = await app.evaluate(`window.__tap.aim(${JSON.stringify(kind)})`);
  if (!point) assert.fail(`nothing to tap: ${kind}; ${await app.evaluate(`JSON.stringify({ scrolled: document.querySelector("[data-page-area]")?.scrollTop, tiles: document.querySelectorAll("[data-item-tile]").length, typed: document.querySelector("main input")?.value, shows: document.querySelector("main")?.innerText.slice(0, 200) })`)}`);
  return point;
};
const countOf = (app, name) => app.evaluate(`window.__tap.count(${JSON.stringify(name.replace(/^tile /, ""))})`);

const FIND = `document.querySelector("main input")`;
// Everything at rest: no field has the focus and the rows are back.
async function atRest(app) {
  await app.evaluate("(document.activeElement?.blur?.(), true)");
  await sleep(900);
  await app.evaluate("(window.__tap.clicks.length = 0, true)");
}
// Find item is tapped and typed in, then the list is scrolled.
async function typeIn(app, text, scrollTop) {
  await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
  await sleep(60);
  await press(app, await app.evaluate(`(() => { const r = ${FIND}.getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`), true, 20);
  await waitFor(() => app.evaluate(`document.activeElement === ${FIND}`), "the focus in Find item").catch(async (error) => {
    throw new Error(`${error.message}; ${await app.evaluate(`(() => { const r = ${FIND}?.getBoundingClientRect(); return JSON.stringify({ window: [innerWidth, innerHeight], find: r && [r.left, r.top], there: r && document.elementFromPoint(r.left + 60, r.top + r.height / 2)?.outerHTML.slice(0, 120), clicks: window.__tap?.clicks, moves: window.__tap?.moves.slice(-24), shows: document.querySelector("main")?.innerText.slice(0, 120) }); })()`)}`);
  });
  if (await app.evaluate(`${FIND}.value`) !== text) {
    await app.evaluate(`(${FIND}.select(), true)`);
    if (text) await app.type(text);
    else for (const type of ["keyDown", "keyUp"]) await app.send("Input.dispatchKeyEvent", { type, key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
    await waitFor(() => app.evaluate(`${FIND}.value === ${JSON.stringify(text)}`), `“${text}” typed`);
  }
  // Items shows its rows a few at a time.
  await waitFor(() => app.evaluate(`(() => { const more = document.querySelector("[data-show-more]"); more?.click(); return !more; })()`), "every row");
  await sleep(150);
  await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = ${scrollTop}, true)`);
  await sleep(120);
  await app.evaluate("(window.__tap.clicks.length = 0, true)");
}

const PAGES = {
  Sell: {
    open: async (app) => {
      await app.toSell();
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "the tiles");
      // Every fourth item in the sale, so that a Less pill is in view wherever the list is.
      await typeIn(app, QUERY, 0);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length === 40`), "every item found");
      await app.evaluate(`(async () => {
        for (const name of [...document.querySelectorAll("[data-item-tile]")].map((el) => el.dataset.itemTile).filter((_, at) => at % 4 === 2)) {
          document.querySelector('[data-item-tile="' + name + '"]').click();
          await new Promise((done) => setTimeout(done, 40));
        }
        return true;
      })()`);
      await waitFor(() => app.evaluate(`document.querySelectorAll("[data-tile-less]").length === 10`), "10 items in the sale");
    },
    kinds: ["first", "second", "last", "less", "barPlace", "bar", "new", "more"]
  },
  "Stock arrived": {
    open: async (app) => {
      await app.tab("Items");
      await app.click("^Stock arrived$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "the tiles");
      // A line, or Save is off.
      await app.evaluate(`(document.querySelector("[data-item-tile]").click(), true)`);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-stock-line]")`), "a line");
    },
    kinds: ["first", "second", "last", "bar", "more"]
  },
  Items: {
    open: async (app) => {
      await app.tab("Items");
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-item-name]")`), "the items");
    },
    kinds: ["first", "second", "last", "bar"]
  }
};
const leaves = (page, kind) => page === "Items" || kind === "new" || kind === "bar";

async function openPage(app, page, seed, [width, height]) {
  await app.open(seed, width, height);
  await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const mark = { strip: '[data-sync-strip="offline"]', waiting: '[data-sync-chip="waiting"]' }[seed];
  if (mark) await waitFor(() => app.evaluate(`!!document.querySelector('${mark}')`), `the header's mark (${seed})`, 30_000);
  await app.evaluate(TOOLS);
  await PAGES[page].open(app);
}

// One tap after typing. Answers what was under the finger and what was pressed.
async function tapAfterTyping(app, page, kind, scrollTop, [, touch, ms]) {
  await atRest(app);
  const barPlace = kind === "barPlace" ? await aim(app, "bar") : null;
  await typeIn(app, kind === "more" ? "" : QUERY, scrollTop);
  if (kind === "bar" && page === "Sell") {
    // Next is not there while Find item is typed in: an item is tapped first, then Next as soon as it shows.
    await press(app, await aim(app, "second"), touch, ms);
    await waitFor(() => app.evaluate(`window.__tap.aim("bar") !== null`), "Next is back");
    await clicksOf(app);
  }
  let target = barPlace;
  if (barPlace) {
    // The tile at the place of Next: the finger is on it, not on the gap between two.
    for (const by of [0, -8, 8, -16, 16, -24, 24]) for (const x of [barPlace.x, 40]) {
      const point = { x, y: barPlace.y + by };
      if (!/^tile /.test(await nameAt(app, target) ?? "") && /^tile /.test(await nameAt(app, point) ?? "")) target = point;
    }
  } else {
    await aim(app, kind);
    await sleep(30);
    // The first aim may have scrolled the control into view.
    target = await aim(app, kind);
  }
  const under = await nameAt(app, target);
  const wanted = { less: /^Less /, new: /New item$/, more: /^Show more$/, bar: /^(Next|Save|Stock arrived)/ }[kind] ?? /^(tile|item) /;
  assert.match(under ?? "nothing", wanted, "the finger is on what it is meant to tap");
  await press(app, target, touch, ms);
  const clicks = await clicksOf(app);
  return { under, hit: clicks.length > 1 ? clicks.join(" + ") : clicks[0] ?? null };
}

for (const size of SIZES) {
  const at = size.join("x");
  test(`${at}: the tap after typing in Find item presses what is under the finger`, { skip, timeout: 900_000 }, async () => {
    await withEdgeApp({ seeds: SEEDS }, async (app) => {
      const wrong = [];
      for (const page of ONLY ? [ONLY] : Object.keys(PAGES)) for (const seed of ["plain", "strip"]) {
        await openPage(app, page, seed, size);
        for (const kind of PAGES[page].kinds) {
          const told = [];
          for (const scrollTop of ["new", "more", "bar"].includes(kind) ? [0] : [0, 600]) for (const how of PRESSES) {
            const { under, hit } = await tapAfterTyping(app, page, kind, scrollTop, how).catch((error) => { throw new Error(`${page}, ${seed}, ${kind}, ${how[0]}, scrolled ${scrollTop}, after ${told.join("; ")}: ${error.message}`); });
            const answer = hit === under ? "right" : hit === null ? "LOST" : `OTHER (${hit})`;
            told.push(`${how[0]}${scrollTop ? ", scrolled" : ""}: ${answer}`);
            if (hit !== under) wrong.push(`${page}, ${seed}, ${kind}, ${how[0]}, scrolled ${scrollTop}: ${under} -> ${hit}`);
            if (leaves(page, kind)) await openPage(app, page, seed, size);
          }
          console.log(`${at} | ${page} | ${seed} | ${kind} | ${told.join("; ")}`);
        }
      }
      assert.deepEqual(wrong, [], at);
    });
  });
}

// Two items, one after the other, both where they were seen before the first tap. With `keyboard` the window is 260px
// lower while it is up, and as high as before when it closes after the first tap.
test("Two items tapped right after typing: each one once, and no other", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS }, async (app) => {
    const wrong = [];
    let tried = 0;
    for (const size of SIZES) for (const page of ONLY ? [ONLY] : ["Sell", "Stock arrived"]) for (const seed of Object.keys(SEEDS)) {
      const [width, height] = size;
      // The chip takes no height of the page: one size and one page are enough to see that it stays.
      if (seed === "waiting" && (size !== SIZES[0] || page !== "Sell")) continue;
      const high = (to) => windowHeight(app, width, to);
      await openPage(app, page, seed, size);
      for (const keyboard of [false, true]) for (const gap of [80, 300, 500]) for (const scrollTop of keyboard && page === "Stock arrived" ? [200, 600] : [0, 600]) { // 200: with the keyboard up no whole tile is in view at 0
        tried += 1;
        await atRest(app);
        await typeIn(app, QUERY, scrollTop);
        if (keyboard) {
          await high(height - 260);
          await waitFor(() => app.evaluate(`innerHeight === ${height - 260}`), "the keyboard is up");
          await sleep(150);
        }
        const points = [await aim(app, "first"), await aim(app, "second")];
        const names = [await nameAt(app, points[0]), await nameAt(app, points[1])];
        const before = [await countOf(app, names[0]), await countOf(app, names[1])];
        const place = () => app.evaluate(`(() => { const top = (el) => el ? Math.round(el.getBoundingClientRect().top * 10) / 10 : null; const area = document.querySelector("[data-page-area]"); return JSON.stringify({ tile: top(document.querySelector('[data-item-tile="${names[1].replace(/^tile /, "")}"]')), scrolled: area.scrollTop, long: area.scrollHeight, area: top(area), high: area.clientHeight, find: top(${FIND}), first: top(document.querySelector("[data-item-tile]")) }); })()`);
        const placeBefore = await place();
        await press(app, points[0], true, 40);
        const up = Date.now();
        if (keyboard) await high(height);
        const placeThen = await place();
        // The time the test itself needs is part of the time between the two taps.
        await sleep(Math.max(0, gap - (Date.now() - up)));
        await press(app, points[1], true, 40);
        const clicks = await clicksOf(app);
        const after = [await countOf(app, names[0]), await countOf(app, names[1])];
        const right = clicks.join() === names.join() && after.every((count, index) => count === before[index] + 1);
        const line = `${size.join("x")} | ${page} | ${seed} | ${gap}ms${keyboard ? ", keyboard closes" : ""}${scrollTop ? ", scrolled" : ""}`;
        if (!right) wrong.push(`${line}: ${names.join(" + ")} -> ${clicks.map((name) => name ?? "nothing").join(" + ") || "nothing"}; ${before} -> ${after}; the second tile: ${placeBefore} -> ${placeThen}`);
      }
      const strips = await app.evaluate(`window.__tap.moves.filter((move) => / strip /.test(move)).filter((move, at, all) => at === 0 || /strip (\\w+ chip \\w+)/.exec(move)[1] !== /strip (\\w+ chip \\w+)/.exec(all[at - 1])[1])`);
      // The phone tries to send again and again: neither the strip nor the chip goes and comes back with each try.
      if (seed !== "plain") assert.equal(strips.length, 1, `${size.join("x")} | ${page} | the ${seed} stays: ${strips.join("; ")}`);
    }
    for (const line of wrong) console.log(line);
    assert.equal(wrong.length, 0, `${wrong.length} wrong of ${tried}`);
  });
});
