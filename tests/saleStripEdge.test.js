import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { CIRCLE_STATE } from "./helpers/sellCircle.js";

// layout_v2 point 9 (V2-4) THE STRIP, real Edge at 340x667 and 360x740. SIZE (changed 18 Dec 2026 after the V2-4
// measurement): TWO ROWS directly above the Sell bar: row 1 "Sale recorded · ₵x" full width on ONE line (the amount
// always readable), row 2 Send receipt and Details side by side, 48px or more; about 92px. A receipt message (a
// failed receipt, the offline line) goes under row 2 and the strip grows to about 132px at most. At 340x667 at
// least THREE full tile rows show in every case, four at 360x740 (four and five without the strip). Receipts off:
// the sale line and Details only. Hidden while the keyboard rule hides the bar. The Sell circle covers nothing.
const SKIP = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SIZES = [[340, 667], [360, 740]];
const ROWS_WITH_STRIP = { 340: 3, 360: 4 };
const ROWS_WITHOUT = { 340: 4, 360: 5 };
const STRIP_PX = 99; // 94px at the bottom; 98px at the top, with its two 2px done edges
const STRIP_MESSAGE_PX = 139; // about 132 to 138px while a message shows
// rules_global.sale_strip_placement: the bottom strip takes the Sell bar's place, the top one is under the header.
const PLACEMENTS = ["bottom", "top"];
const SHOTS = process.env.STRIP_SHOTS || "";
const ITEMS = ["Bread", "Coffee", "Soap", "Rice", "Milo", "Eggs", "Sardine", "Tomato", "Onion", "Oil", "Salt", "Sugar", "Gari", "Beans"];
// Rice costs ₵12,345.00: the longest amount a shop sees on a phone must still be read in full on row 1.
const SEED = `
  await setPreference("posSetupCompleted", true);
  ${ITEMS.map((name, index) => `await createProduct({ name: "${name}", pricePesewas: ${name === "Rice" ? 1234500 : 500 + index * 100} });`).join("\n  ")}`;
const FEW = `
  await setPreference("posSetupCompleted", true);
  ${ITEMS.slice(0, 4).map((name, index) => `await createProduct({ name: "${name}", pricePesewas: ${name === "Rice" ? 1234500 : 500 + index * 100} });`).join("\n  ")}`;
const SEEDS = { shop: SEED, few: FEW };
// The large-amount question is not part of this check: its limit is set above the sale.
const STRIP_ENV = { ...ENV, VITE_LARGE_AMOUNT_CONFIRM_PESEWAS: "100000000" };
const RECEIPTS_OFF = { ...STRIP_ENV, VITE_ENABLE_POS_RECEIPTS: "false" };

// What the screen shows: the strip and the bar, the full tile rows above the pinned rows, sideways overflow.
const MEASURE_STRIP = `(() => {
  const box = (el) => el ? el.getBoundingClientRect() : null;
  const strip = document.querySelector("[data-sale-strip]");
  const bar = document.querySelector("[data-sell-bar]");
  const pinned = document.querySelector("[data-sell-stack]") || bar;
  const area = document.querySelector("[data-page-area]");
  const top = box(area)?.top ?? 0;
  const bottom = pinned && pinned.getClientRects().length ? box(pinned).top : innerHeight;
  const rows = new Map();
  for (const t of [...document.querySelectorAll("[data-item-tile]")].filter((t) => t.offsetParent).map(box)) {
    const key = Math.round(t.top);
    rows.set(key, (rows.get(key) ?? true) && t.top >= top - 0.5 && t.bottom <= bottom + 0.5);
  }
  const shown = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).display !== "none");
  const line = strip?.querySelector("[data-sale-strip-line]");
  const buttons = strip ? [...strip.querySelectorAll("button")].filter((b) => b.offsetParent).map((b) => ({ text: b.textContent.trim(), height: box(b).height, width: box(b).width, left: box(b).left, right: box(b).right, cut: b.scrollWidth > b.clientWidth || [...b.children].some((c) => box(c).left < box(b).left || box(c).right > box(b).right), top: Math.round(box(b).top) })) : [];
  return {
    strip: shown(strip) ? {
      height: box(strip).height,
      text: line.textContent.replace(/\\s+/g, " ").trim(),
      lineTop: box(line).top, lineBottom: box(line).bottom,
      lineCut: line.scrollWidth > line.clientWidth + 0.5 || line.getClientRects().length !== 1 || box(line).height > 30,
      placement: strip.dataset.saleStrip,
      top: box(strip).top, bottom: box(strip).bottom, pageTop: top,
      // The bottom strip ends where the Sell bar ended: at the foot of the page area's pinned row.
      atFoot: Math.abs(box(strip).bottom - box(area).bottom) < 1,
      inputTop: Math.min(...[...document.querySelectorAll("[data-page-area] [role=radio], [data-page-area] input, [data-page-area] [data-item-tile]")].filter((el) => el.offsetParent && !strip.contains(el)).map((el) => box(el).top)),
      background: getComputedStyle(strip).backgroundColor,
      colour: getComputedStyle(line).color,
      secondsPx: strip.querySelector("[data-sale-undo-seconds]") ? parseFloat(getComputedStyle(strip.querySelector("[data-sale-undo-seconds]")).fontSize) : null,
      whatsApp: Boolean(strip.querySelector("[data-send-receipt] svg")),
      message: [...strip.querySelectorAll("[role=alert], [data-receipt-offline]")].map((p) => p.textContent.trim())
    } : null,
    buttons,
    nextBar: shown(bar),
    fullRows: [...rows.values()].filter(Boolean).length,
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

async function shot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}

async function cashSale(app, item = "Rice") {
  await app.toSell();
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), "Sell");
  await app.click(`^${item}, `);
  await sleep(200);
  await app.click("^Next · ");
  await app.click("^Cash$");
  await app.click("^Done$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "the strip");
  // The tile rows are counted with every item showing (rules_global.sell_tiles_four: four until Show more).
  await app.allItems();
  await sleep(300);
}

// failed (sweep_30b point 13): after a failed receipt Copy receipt stands where Send receipt was.
function checkStrip(m, at, { width, maxHeight = STRIP_PX, receipts = true, failed = false, placement = "bottom", minRows = ROWS_WITH_STRIP[width] }) {
  assert.ok(m.strip, at("the strip shows"));
  assert.match(m.strip.text, /^Sale recorded · ₵12,345\.00$/, at("row 1: today's words and the amount"));
  assert.equal(m.strip.lineCut, false, at("row 1 is one line, never cut: the amount is read in full"));
  assert.equal(m.strip.placement, placement, at("the placement"));
  if (placement === "bottom") {
    assert.equal(m.nextBar, false, at("the strip replaces the Sell bar"));
    assert.equal(m.strip.atFoot, true, at("the strip is where the Sell bar was"));
    assert.equal(m.strip.colour, "rgb(255, 255, 255)", at("white text on the solid done block"));
  } else {
    assert.equal(m.nextBar, true, at("the Sell bar stays"));
    assert.ok(Math.abs(m.strip.top - m.strip.pageTop) < 1, at(`the band is directly under the header (${m.strip.top} vs ${m.strip.pageTop})`));
    assert.ok(m.strip.bottom <= m.strip.inputTop, at("the band is above the inputs"));
    assert.notEqual(m.strip.colour, "rgb(255, 255, 255)", at("done-colour text on the light tint"));
  }
  if (m.strip.secondsPx !== null) assert.ok(m.strip.secondsPx >= 17, at(`the seconds are 17px or larger (${m.strip.secondsPx})`));
  assert.equal(m.strip.whatsApp, receipts && !failed, at("Send receipt keeps the WhatsApp mark"));
  assert.ok(m.strip.height <= maxHeight, at(`the strip is ${maxHeight}px or less (${m.strip.height})`));
  // The owner's Undo of a cash sale (V2-6) sits between them, with its seconds while they run.
  assert.deepEqual(m.buttons.map((b) => b.text.replace(/\d+s$/, "")), receipts ? [failed ? "Copy receipt" : "Send receipt", "Undo", "Details"] : ["Undo", "Details"], at("the strip's buttons"));
  for (const button of m.buttons) {
    assert.ok(button.height >= 48 && button.width >= 48, at(`${button.text} is 48px or more (${button.width} x ${button.height})`));
    assert.equal(button.cut, false, at(`${button.text} is read in full`));
    assert.ok(button.left >= 16 && button.right <= width - 16, at(`${button.text} stays inside the page (${button.left} to ${button.right})`));
  }
  if (receipts) {
    assert.ok(m.buttons.every((b) => b.top === m.buttons[0].top), at("row 2: the buttons side by side"));
    assert.ok(m.buttons[0].top >= m.strip.lineBottom, at("row 2 is under the sale line"));
  } else {
    // sweep_30b point 15: Undo and Details share the full width.
    const [undo, details] = m.buttons;
    assert.ok(Math.abs(undo.left - 16) < 1 && Math.abs(details.right - (width - 16)) < 1 && Math.abs(undo.width - details.width) < 1, at(`Undo and Details fill the row (${undo.left} to ${undo.right}, ${details.left} to ${details.right})`));
  }
  assert.ok(m.fullRows >= minRows, at(`${minRows} full tile rows with the strip (${m.fullRows})`));
  assert.equal(m.overflow, false, at("nothing overflows sideways"));
}

for (const placement of PLACEMENTS) test(`the ${placement} strip after a cash sale: two rows, the amount read in full, buttons 48px, the tile rows, the circle covers nothing (340x667, 360x740)`, { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: { ...STRIP_ENV, VITE_SALE_STRIP: placement } }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${placement} ${width}x${height} ${what}`;
      // Four tiles, for the picture.
      await app.open("few", width, height);
      await cashSale(app);
      checkStrip(await app.evaluate(MEASURE_STRIP), at, { width, placement, minRows: 2 });
      await shot(app, `${placement}-4-tiles-${width}`);
      await app.open("shop", width, height);
      await app.toSell();
      await app.allItems();
      await sleep(300);
      const before = await app.evaluate(MEASURE_STRIP);
      assert.equal(before.strip, null, at("no strip before a sale"));
      assert.ok(before.fullRows >= ROWS_WITHOUT[width], at(`${ROWS_WITHOUT[width]} full tile rows without the strip (${before.fullRows})`));
      await cashSale(app);
      const after = await app.evaluate(MEASURE_STRIP);
      console.log(at(JSON.stringify(after)));
      await shot(app, `${placement}-many-tiles-${width}`);
      checkStrip(after, at, { width, placement });
      const circle = await app.evaluate(CIRCLE_STATE);
      assert.deepEqual(circle.covered, [], at("the Sell circle covers nothing"));
      // The keyboard rule: Find item has focus, the bar hides and the strip with it.
      await app.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await app.evaluate(`(() => { document.activeElement?.blur?.(); document.querySelector("main input").focus(); return true; })()`);
      await sleep(250);
      assert.equal((await app.evaluate(MEASURE_STRIP)).strip, null, at("the strip hides with the bar while Find item has focus"));
      await app.evaluate(`(document.activeElement.blur(), true)`);
      await sleep(250);
      assert.ok((await app.evaluate(MEASURE_STRIP)).strip, at("the strip comes back when the focus leaves"));
      // Details: 30 in view mode (no New sale); Done returns to Sell with the strip.
      await app.click("^Details$");
      await app.shows("Copy receipt");
      assert.doesNotMatch(await app.evaluate("document.body.innerText"), /New sale/, at("30 in view mode: no New sale"));
      await sleep(300);
      await shot(app, `30-view-from-strip-${width}`);
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), at("Done returns to Sell with the strip"));
      // The next item ends the strip; the Sell bar is back as before.
      await app.click("^Bread, ");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-sale-strip]")`), at("the next item ends the strip"));
      const gone = await app.evaluate(MEASURE_STRIP);
      assert.equal(gone.nextBar, true, at("the Sell bar is there"));
      // NEXT BAR FULL WIDTH WHEN EMPTY (27 Dec 2026): 20's bar is 88px (was 72px).
      assert.equal(await app.evaluate(`document.querySelector("[data-sell-bar]").getBoundingClientRect().height`), 88, at("the Sell bar as before"));
    }
    // Wide keeps 30 after a sale, with either setting: there is no strip.
    for (const [width, height] of [[800, 900], [1280, 800]]) {
      const at = (what) => `${placement} ${width}x${height} ${what}`;
      await app.open("few", width, height);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-item-tile]")`), at("Sell"));
      await app.click("^Bread, ");
      await sleep(300);
      if (await app.evaluate(`[...document.querySelectorAll("button")].some((b) => /^Add 1$/.test(b.textContent.trim()) && b.offsetParent)`)) {
        await app.click("^1$");
        await app.click("^Add 1$");
      }
      await app.click("^Cash$");
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-result-amount]")`), at("30 Sale recorded"));
      assert.equal(await app.evaluate(`!!document.querySelector("[data-sale-strip]")`), false, at("no strip on wide"));
      assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, at("nothing overflows"));
    }
  });
});

test("a failed receipt goes under row 2 with today's words, three full tile rows still show at 340, four at 360, and the line is kept after Details", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: STRIP_ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${width}x${height} ${what}`;
      await app.open("shop", width, height);
      await cashSale(app);
      // WhatsApp cannot open: no share sheet, and opening the link fails.
      await app.evaluate(`(() => { Object.defineProperty(navigator, "share", { value: undefined, configurable: true }); window.open = () => { throw new Error("blocked"); }; return true; })()`);
      await app.click("^Send receipt$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [role=alert]")`), "the failed line");
      await sleep(200);
      const failed = await app.evaluate(MEASURE_STRIP);
      console.log(at(`failed ${JSON.stringify(failed)}`));
      await shot(app, `strip-failed-${width}`);
      assert.deepEqual(failed.strip.message, ["WhatsApp could not open. Use Copy receipt and paste it into a message."], at("today's failed words"));
      checkStrip(failed, at, { width, failed: true, maxHeight: STRIP_MESSAGE_PX });
      // The failed line is kept in the store: Details and back, it is still there.
      await app.click("^Details$");
      await waitFor(() => app.evaluate(`!document.querySelector("[data-sale-strip]")`), "30 in view mode");
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip] [role=alert]")`), "the failed line kept");
    }
  });
});

// Offline (decided 18 Dec 2026, layout_v2 point 9): the header's sync line says Offline (28px), so the strip shows NO
// offline line and stays about 87px: three full tile rows at 340, four at 360. Send receipt behaves as today offline:
// the same handler opens the same offline sheet with the same receipt text as Send receipt on 30, and 30 (Details)
// keeps its offline line.
const OFFLINE_ON = { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
const OFFLINE_OFF = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
// No share sheet (so the offline sheet asks), and the clipboard keeps what Copy receipt copies.
const CAPTURE_COPY = `(() => {
  Object.defineProperty(navigator, "share", { value: undefined, configurable: true });
  window.__copied = [];
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => { window.__copied.push(text); } }, configurable: true });
  return true;
})()`;
async function sendOfflineAndCopy(app) {
  await app.click("^Send receipt$");
  await waitFor(() => app.evaluate(`!!document.querySelector("[data-whatsapp-offline]")`), "the offline sheet");
  await app.evaluate(`[...document.querySelectorAll("[data-whatsapp-offline] button")].find((b) => b.textContent.trim() === "Copy receipt").click(), true`);
  await waitFor(() => app.evaluate(`!document.querySelector("[data-whatsapp-offline]") && window.__copied.length > 0`), "the receipt copied");
  return app.evaluate(`window.__copied.pop()`);
}

test("offline: no offline line on the strip, three full tile rows at 340 and four at 360; Send receipt opens the same offline sheet with the same receipt as 30, which keeps its offline line", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: STRIP_ENV }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${width}x${height} ${what}`;
      await app.open("shop", width, height);
      await cashSale(app);
      await app.send("Network.enable");
      await app.send("Network.emulateNetworkConditions", OFFLINE_ON);
      await waitFor(() => app.evaluate(`document.body.innerText.includes("Offline")`), "the header's Offline line");
      await sleep(300);
      const offline = await app.evaluate(MEASURE_STRIP);
      console.log(at(`offline ${JSON.stringify(offline)}`));
      await shot(app, `strip-offline-${width}`);
      assert.deepEqual(offline.strip.message, [], at("no offline line on the strip"));
      checkStrip(offline, at, { width });
      await app.evaluate(CAPTURE_COPY);
      const fromStrip = await sendOfflineAndCopy(app);
      assert.match(fromStrip, /12,345\.00/, at("the strip's receipt is this sale's"));
      await app.click("^Details$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-receipt-offline]")`), "30 keeps its offline line");
      assert.equal(await app.evaluate(`[...document.querySelectorAll("button")].some((b) => b.offsetParent && /New sale/.test(b.textContent))`), false, at("30 in view mode has no New sale"));
      const from30 = await sendOfflineAndCopy(app);
      assert.equal(fromStrip, from30, at("the strip and 30 send the same receipt text"));
      await app.click("^Done$");
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-strip]")`), "back on Sell with the strip");
      await app.send("Network.emulateNetworkConditions", OFFLINE_OFF);
    }
  });
});

test("receipts off: the strip has the sale line and Details only, the amount read in full (340x667, 360x740)", { skip: SKIP, timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: RECEIPTS_OFF }, async (app) => {
    for (const [width, height] of SIZES) {
      const at = (what) => `${width}x${height} receipts off ${what}`;
      await app.open("shop", width, height);
      await cashSale(app);
      const m = await app.evaluate(MEASURE_STRIP);
      console.log(at(JSON.stringify(m)));
      await shot(app, `strip-receipts-off-${width}`);
      checkStrip(m, at, { width, receipts: false });
    }
  });
});
