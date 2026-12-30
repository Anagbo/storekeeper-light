import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { openDownload } from "./helpers/downloadButton.js";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";
import { readPdf } from "./helpers/readPdf.js";

// rules_global.invoice in real Edge, the only invoice test there: who sees the button, and that its sheet makes a
// real file and hands it to the share sheet (a fake one). INVOICE_SHOTS_DIR=<folder> also writes the pictures.
const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SHOTS = process.env.INVOICE_SHOTS_DIR ?? "";

// Kojo's first sale is from before the phone had its shop code: it has no invoice number.
const shop = ({ code = true, role = "" } = {}) => `
  const { keepReceiptIdentity } = await import("./src/db/receiptNumber.js");
  const shopId = await openFreshShop();
  await recordCreditSale({ name: "Kojo Boateng", phone: "0244123456", amountPesewas: 2700, now: Date.now() - 86400000 });
  ${code ? `await keepReceiptIdentity([{ id: shopId, shopCode: "K7M2", phoneLetter: "A" }]);` : ""}
  ${role ? `await becomeRole(shopId, ${JSON.stringify(role)});` : ""}`;
const seeds = { owner: shop(), salesperson: shop({ role: "salesperson" }), noCode: shop({ code: false }) };
const FAKE_SHARE = `
  window.__shared = [];
  Object.defineProperty(navigator, "canShare", { configurable: true, value: ({ files }) => files?.length === 1 });
  Object.defineProperty(navigator, "share", { configurable: true, value: async (data) => { window.__shared.push(data); } });`;
const inShop = (run) => withEdgeApp({ seeds, env: ENV, eachLoad: FAKE_SHARE }, run);

const BUTTON = "[data-invoice-button]";
const CREDIT = ["sell:amount", "^5$", "^Owe$", "Kojo Boateng", "^Next", "^In 1 week$", "^Save · "];
const is = (app, expression, what) => waitFor(() => app.evaluate(`Boolean(${expression})`), what);
const count = (app, selector) => app.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.getClientRects().length).length`);
const box = (app, selector) => app.evaluate(`(() => { const { width, height, left, right } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { width, height, left, right }; })()`);
async function shoot(app, name) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(SHOTS, `${name}.png`), Buffer.from(data, "base64"));
}
// The left and right it must have on the phone: See details on 31, and the inside of its card on 29/43.
const DETAILS = `(() => { const { left, right } = [...document.querySelectorAll("main button")].find((button) => /’s details$/.test(button.textContent.trim())).getBoundingClientRect(); return { left, right }; })()`;
const CARD = `(() => {
  const card = document.querySelector("${BUTTON}").closest("[data-credit-row]"), { left, right } = card.getBoundingClientRect(), style = getComputedStyle(card);
  return { left: left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft), right: right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight) };
})()`;
// asWideAs: one of the two above; without it, at most 240px.
async function fits(app, selector, width, at, asWideAs = "") {
  const { width: wide, height, left, right } = await box(app, selector);
  assert.equal(Math.round(height), 56, `${at}: 56px high`);
  if (asWideAs) {
    assert.deepEqual({ left, right }, await app.evaluate(asWideAs), `${at}: full width`);
    assert.ok(wide > 240.5, `${at}: ${wide}px wide`);
  } else assert.ok(wide <= 240.5, `${at}: ${wide}px wide`);
  assert.ok(left >= 0 && right <= width, `${at}: on the screen`);
  assert.equal(await app.evaluate("document.documentElement.scrollWidth > innerWidth"), false, `${at}: nothing scrolls sideways`);
}

async function creditSaleHasInvoice(app, seed, width, height) {
  const at = `${seed} ${width}px`;
  await app.open(seed, width, height);
  await app.steps(CREDIT);
  await is(app, `document.querySelector("${BUTTON}")`, `${at}: the button on Saved as credit`);
  // rules_global.invoice BUTTON WIDTH: the full width on the phone, like See details under it.
  await fits(app, BUTTON, width, at, width < 768 ? DETAILS : "");
  await shoot(app, `31-${seed}-${width}`);
  await app.evaluate(`(document.querySelector("${BUTTON}").click(), true)`);
  await is(app, `document.querySelector("[data-invoice-share]:not([disabled])")`, `${at}: the file is ready`);
  await fits(app, "[data-invoice-share]", width, `${at} sheet`);
  // Owner, 25 Dec 2026: "Invoice" opens the sheet, "Share" is the button inside it.
  const label = (selector) => app.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent.trim()`);
  assert.deepEqual([await label(BUTTON), await label("[data-invoice-share]")], ["Invoice", "Share"], at);
  await sleep(200);
  await shoot(app, `sheet-${seed}-${width}`);
  assert.match(await app.evaluate(`document.querySelector("[data-invoice-sheet]").innerText`), /INV-K7M2-A-0001/);
  await app.evaluate(`(document.querySelector("[data-invoice-share]").click(), true)`);
  const shared = await app.evaluate(`(async () => {
    const [{ files: [file], title }] = window.__shared;
    const bytes = new Uint8Array(await file.arrayBuffer());
    return { count: window.__shared.length, title, name: file.name, type: file.type, base64: btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")) };
  })()`);
  assert.deepEqual([shared.count, shared.title, shared.name, shared.type], [1, "INV-K7M2-A-0001", "INV-K7M2-A-0001.pdf", "application/pdf"], at);
  const bytes = Buffer.from(shared.base64, "base64");
  assert.equal(bytes.subarray(0, 7).toString("latin1"), "%PDF-1.", at);
  assert.ok(bytes.length < 100_000, `${at}: ${bytes.length} bytes`);
  const { pages } = readPdf(bytes);
  assert.match(pages[0].text, /Kojo Boateng/);
  assert.match(pages[0].text, /Balance owed\nGH₵5\.00/);
  assert.match(pages[0].text, /Issued on\n\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\n/, "the date as on the text receipt");
  assert.doesNotMatch(pages[0].text, /24 ?412 ?3456/, "never the customer's phone");
  await app.click("^Close$");
  await is(app, `!document.querySelector("[data-invoice-sheet]")`, `${at}: the sheet is closed`);

  // The customer's page: the new sale has the button, the sale without a number has none.
  await app.click("’s details$");
  await is(app, `document.querySelectorAll("[data-credit-row]").length === 2`, `${at}: both credit sales`);
  assert.equal(await count(app, BUTTON), 1, `${at}: one of the two`);
  await app.evaluate(`(document.querySelector("${BUTTON}").scrollIntoView({ block: "center" }), true)`);
  await fits(app, BUTTON, width, `${at} customer`, width < 768 ? CARD : "");
  await shoot(app, `29-${seed}-${width}`);
}

// rules_global.file_action_feedback: the pressed state of a solid and an outlined button, and one size of a file button
// while it is idle, busy and done. The pictures go to agent-handoff/layout-shots. window.__hold keeps the two times of
// FileActionButton.jsx (400 ms busy, 2 seconds done) waiting, so that each state can be measured: a slow save.
const HOLD = `${FAKE_SHARE}
  window.__hold = false;
  window.__held = [];
  window.__release = () => { for (const go of window.__held.splice(0)) go(); };
  const realTimeout = window.setTimeout;
  window.setTimeout = (go, ms, ...rest) => (window.__hold && (ms === 400 || ms === 2000) ? (window.__held.push(go), 0) : realTimeout(go, ms, ...rest));`;
async function feedbackShot(app, name, run = "feedback") {
  const folder = "agent-handoff/layout-shots";
  mkdirSync(folder, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(folder, `${run}-${name}.png`), Buffer.from(data, "base64"));
}
const colourOf = (app, selector) => app.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).backgroundColor`);
const token = (app, name) => app.evaluate(`(() => { const probe = document.createElement("i"); probe.style.backgroundColor = "var(${name})"; document.body.append(probe); const colour = getComputedStyle(probe).backgroundColor; probe.remove(); return colour; })()`);
// The mouse goes down on the button, off it, and up there: pressed and let go, and no click.
async function pressed(app, selector, name, at) {
  const { x, y } = await app.evaluate(`(() => { const { left, top, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 }; })()`);
  const mouse = (type, place) => app.send("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...place });
  const idle = await colourOf(app, selector);
  await mouse("mousePressed", { x, y });
  const down = await colourOf(app, selector);
  // Just above the button, inside its sheet: on the dark part around it, it would close the sheet.
  const above = { x, y: y - 34 };
  await mouse("mouseMoved", { ...above, buttons: 1 });
  await mouse("mouseReleased", above);
  assert.notEqual(down, idle, `${at}: it shows that it is pressed`);
  assert.equal(down, await token(app, name), `${at}: ${name}`);
  assert.equal(await app.evaluate(`getComputedStyle(document.querySelector(${JSON.stringify(selector)})).transitionDuration`), "0s", `${at}: at once`);
  await waitFor(async () => (await colourOf(app, selector)) === idle, `${at}: as before when let go`);
}
const FILE_BUTTON = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)}), { width, height, left, right } = el.getBoundingClientRect(), icon = el.querySelector("svg");
  return { phase: el.dataset.filePhase, size: [width, height], label: el.textContent, disabled: el.disabled, busy: el.getAttribute("aria-busy"), spins: icon ? getComputedStyle(icon).animationName !== "none" : null, inside: left >= 0 && right <= innerWidth && el.scrollWidth <= el.clientWidth, sideways: document.documentElement.scrollWidth > innerWidth };
})()`;
// One button from the tap to the tick and back, with its pictures. atRest: spins of the idle button, null when nothing
// stands in its slot (Share), false when a still icon does (the download icon of Excel and CSV).
async function threeStates(app, selector, label, name, other = "", atRest = null) {
  const look = () => app.evaluate(FILE_BUTTON(selector));
  const phase = (wanted) => waitFor(async () => { const seen = await look(); return seen.phase === wanted && seen; }, `${name}: ${wanted}`);
  const idle = await phase("idle");
  const same = { size: idle.size, label, inside: true, sideways: false };
  assert.deepEqual(idle, { ...same, phase: "idle", disabled: false, busy: null, spins: atRest }, name);
  await app.evaluate(`(window.__hold = true, document.querySelector(${JSON.stringify(selector)}).click(), true)`);
  assert.deepEqual(await phase("busy"), { ...same, phase: "busy", disabled: true, busy: "true", spins: true }, name);
  if (other) assert.equal(await app.evaluate(`document.querySelector(${JSON.stringify(other)}).disabled`), true, `${name}: the other button waits`);
  await feedbackShot(app, `${name}-busy`);
  await app.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  assert.equal((await look()).spins, false, `${name}: a still arc with reduced motion`);
  await app.send("Emulation.setEmulatedMedia", { features: [] });
  await app.evaluate("(window.__release(), true)");
  assert.deepEqual(await phase("done"), { ...same, phase: "done", disabled: false, busy: null, spins: false }, name);
  await feedbackShot(app, `${name}-done`);
  await waitFor(() => app.evaluate("window.__held.length > 0"), `${name}: the tick waits`);
  await app.evaluate("(window.__release(), window.__hold = false, true)");
  assert.deepEqual(await phase("idle"), idle, name);
}
test("a pressed button shows it; Share, Excel and CSV keep their size while busy and done", { skip, timeout: 300_000 }, async () => {
  const all = JSON.stringify(JSON.parse(readFileSync("tests/fixtures/contract/capabilities.json", "utf8")).capabilities);
  const reports = `${shop()}
    await rememberShopAccounts([shopId], { userId: "u-1", role: "owner", capabilities: ${all}, planCapabilities: ${all}, limits: {}, planId: "any" }, { replace: true });`;
  await withEdgeApp({ seeds: { reports }, env: ENV, eachLoad: HOLD }, async (app) => {
    // The files themselves are checked in exportEdge.test.js; none is kept here.
    await app.send("Browser.setDownloadBehavior", { behavior: "deny" });
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      await app.open("reports", width, height);
      await app.steps(CREDIT);
      await is(app, `document.querySelector("${BUTTON}")`, `${width}px: the button on Saved as credit`);
      await app.evaluate(`(document.querySelector("${BUTTON}").click(), true)`);
      await is(app, `document.querySelector("[data-invoice-share]:not([disabled])")`, `${width}px: the file is ready`);
      await sleep(200);
      await pressed(app, "[data-invoice-share]", "--color-primary-pressed", `${width}px Share`);
      await threeStates(app, "[data-invoice-share]", "Share", `invoice-${width}`);
      assert.equal(await app.evaluate("window.__shared.length"), 1, `${width}px: shared once`);

      await app.open("reports", width, height);
      if (width < 768) {
        await app.tab("Money");
        await is(app, `document.querySelector("[data-more-details-row]")`, "the More details row");
        await app.evaluate(`(document.querySelector("[data-more-details-row]").click(), true)`);
      } else await app.click("^More details$");
      await app.click("^What sells$");
      await is(app, `document.querySelector("[data-money-total]")`, `${width}px: What sells`);
      if (width < 768) await openDownload(app);
      await sleep(400);
      await pressed(app, "[data-export=xlsx]", "--color-light", `${width}px Excel`);
      await threeStates(app, "[data-export=xlsx]", "Excel", `download-${width}`, "[data-export=csv]", false);
      await threeStates(app, "[data-export=csv]", "CSV", `download-csv-${width}`, "[data-export=xlsx]", false);
      if (width < 768) assert.equal(await count(app, "[data-download-sheet]"), 1, "the Download sheet stays open");
    }
  });
});

// rules_global.invoice, FAILED SHARE LINE: the share sheet refuses the file, and saving it instead fails too.
const FAILING_SHARE = `${FAKE_SHARE}
  Object.defineProperty(navigator, "share", { configurable: true, value: async () => { throw new DOMException("test: refused", "NotAllowedError"); } });
  URL.createObjectURL = () => { throw new Error("test: not saved"); };`;
const FAILED_LINE = `(() => {
  const line = document.querySelector("[data-invoice-sheet] [role=alert]");
  if (!line) return null;
  const { left, right, height } = line.getBoundingClientRect(), style = getComputedStyle(line);
  return { text: line.textContent, size: style.fontSize, lines: Math.round(height / parseFloat(style.lineHeight)), inside: left >= 0 && right <= innerWidth && line.scrollWidth <= line.clientWidth };
})()`;
test("a failed share: the line in the sheet, at most two lines, and Share as before", { skip, timeout: 300_000 }, () =>
  withEdgeApp({ seeds, env: ENV, eachLoad: FAILING_SHARE }, async (app) => {
    for (const [width, height] of [[340, 740], [1280, 800]]) {
      await app.open("owner", width, height);
      await app.steps(CREDIT);
      await is(app, `document.querySelector("${BUTTON}")`, `${width}px: the button on Saved as credit`);
      await app.evaluate(`(document.querySelector("${BUTTON}").click(), true)`);
      await is(app, `document.querySelector("[data-invoice-share]:not([disabled])")`, `${width}px: the file is ready`);
      const idle = await app.evaluate(FILE_BUTTON("[data-invoice-share]"));
      await app.evaluate(`(document.querySelector("[data-invoice-share]").click(), true)`);
      const { lines, ...line } = await waitFor(() => app.evaluate(FAILED_LINE), `${width}px: the line`);
      assert.deepEqual(line, { text: "Could not share this invoice. Try again.", size: "17px", inside: true }, `${width}px`);
      assert.ok(lines >= 1 && lines <= 2, `${width}px: ${lines} lines`);
      assert.deepEqual(await app.evaluate(FILE_BUTTON("[data-invoice-share]")), idle, `${width}px: no tick, and it can be tapped`);
      await fits(app, "[data-invoice-share]", width, `${width}px failed`);
      await sleep(200);
      await feedbackShot(app, `failed-${width}`, "invoicewords");
    }
  }));

// Two halves, a browser each, side by side: never more than two.
describe("Invoice: on a credit sale with a number only; its sheet shares a real PDF", { skip, concurrency: 2 }, () => {
  test("the owner's phone, and a cash sale without it", { timeout: 300_000 }, () => inShop(async (app) => {
    await creditSaleHasInvoice(app, "owner", 340, 740);
    // A cash sale: its Details show the receipt buttons and no Invoice.
    await app.open("owner", 340, 740);
    await app.steps(["sell:amount", "^5$", "^Done$", "^Details$"]);
    await app.shows("Send receipt");
    assert.equal(await count(app, BUTTON), 0, "a cash sale");
  }));

  test("the owner on wide, a salesperson, and a phone without a shop code", { timeout: 300_000 }, () => inShop(async (app) => {
    await creditSaleHasInvoice(app, "owner", 1280, 800);
    await creditSaleHasInvoice(app, "salesperson", 340, 740);
    // The credit sale saves, with no invoice.
    await app.open("noCode", 340, 740);
    await app.steps(CREDIT);
    await app.shows("’s details$");
    assert.equal(await count(app, BUTTON), 0, "no shop code");
  }));
});
