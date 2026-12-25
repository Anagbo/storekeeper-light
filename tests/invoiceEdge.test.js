import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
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
  assert.match(pages[0].text, /Date\n\d{2}\/\d{2}\/\d{4}, \d{2}:\d{2}\n/, "the date as on the text receipt");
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
