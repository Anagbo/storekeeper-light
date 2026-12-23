import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// Batch 10 left no after-pictures and no Edge check for six sheets; batch 13 closes the gap (owner decision 20 Dec 21:50).
// In real Edge at 340, 800 and 1280: Send another reminder?, the WhatsApp offline choices, Correct balance, Edit contact
// (the customer contact editor) and Edit supplier (the supplier editor) each open as one dialog whose title shows whole in the
// shared heading style (SheetHeader 20px h2, or a CardTitle 18px h2 for a question), nothing overflows, text is 17px or larger and
// every button is 48px or taller. Correct this delivery is checked by deliveryCorrectionEdge (340 and 1280).
// HEADER_SHOTS_DIR=<folder> saves the pictures at 340.
const skip = !browser && "no browser";
const SHOTS = process.env.HEADER_SHOTS_DIR;
const WIDTHS = [[340, 740], [800, 1000], [1280, 800]];
const SEEDS = {
  gap: `await setPreference("posSetupCompleted", true);
    await recordCreditSale({ name: "Ama Boateng", phone: "0244123456", amountPesewas: 25000, dueDate: new Date(Date.now() + 9 * 86400000).toISOString().slice(0, 10), now: Date.now() - 86400000 * 3 });
    await recordExpense({ amountPesewas: 1000, paidAmountPesewas: 0, category: "stock", newSupplier: { name: "Kofi Wholesale", phone: "0244999888" }, paidWith: "cash" });`
};

const DIALOG = `[...document.querySelectorAll('[role="dialog"]')].filter((el) => el.getClientRects().length).at(-1)`;
const CHECK = `(() => {
  const dialog = ${DIALOG};
  if (!dialog) return null;
  const edge = dialog.getBoundingClientRect();
  const shown = [...dialog.querySelectorAll("*")].filter((el) => el.getClientRects().length);
  const text = (el) => (el.getAttribute("aria-label") || el.textContent).trim().slice(0, 40);
  const heading = dialog.querySelector("h2");
  const hs = heading && getComputedStyle(heading);
  return {
    title: heading?.textContent.trim(), titleSize: hs && parseFloat(hs.fontSize), titleWeight: hs && Number(hs.fontWeight),
    titleWhole: heading ? heading.scrollWidth <= heading.clientWidth + 1 : false,
    page: document.documentElement.scrollWidth <= innerWidth, inside: edge.left >= -0.5 && edge.right <= innerWidth + 0.5 && edge.top >= -0.5 && edge.bottom <= innerHeight + 0.5,
    wider: shown.filter((el) => { const r = el.getBoundingClientRect(); return r.right > edge.right + 0.5 || r.left < edge.left - 0.5; }).map(text),
    small: shown.filter((el) => el.matches("button")).filter((el) => el.getBoundingClientRect().height < 47.5).map(text),
    // Tags may be 15px (the standing rule) and helper lines are 13px (wide_v2, 23 Dec 2026: the shared text-helper
    // class); anything else under 17px, and any 16px, is a fault.
    sizes: shown.filter((el) => [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && !el.closest(".sr-only, [aria-hidden=true], .text-helper")).map((el) => ({ size: parseFloat(getComputedStyle(el).fontSize), what: el.tagName + " " + text(el) })).filter(({ size }) => size < 17 && size !== 15).map(({ size, what }) => size + "px " + what)
  };
})()`;

const shoot = async (app, width, name) => {
  if (!SHOTS || width !== 340) return;
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await app.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(`${SHOTS}/${name}-340-after.png`, Buffer.from(data, "base64"));
};

// Waits for the open dialog, checks it, takes the 340 picture.
async function dialog(app, at, name, title, size) {
  await waitFor(() => app.evaluate(`!!(${DIALOG}) && ${title}.test((${DIALOG}).querySelector("h2")?.textContent ?? "")`), `${at}: ${name} opens`);
  await sleep(400);
  const state = await app.evaluate(CHECK);
  assert.match(state.title, title, `${at} ${name}: the same words`);
  assert.equal(state.titleSize, size, `${at} ${name}: title size`);
  assert.equal(state.titleWeight >= 600, true, `${at} ${name}: title weight (${state.titleWeight})`);
  assert.equal(state.titleWhole, true, `${at} ${name}: the title is not cut off`);
  assert.equal(state.page, true, `${at} ${name}: nothing overflows the page`);
  assert.equal(state.inside, true, `${at} ${name}: the dialog is on the screen`);
  assert.deepEqual(state.wider, [], `${at} ${name}: nothing outside the dialog`);
  assert.deepEqual(state.small, [], `${at} ${name}: every button is 48px or taller`);
  assert.deepEqual(state.sizes, [], `${at} ${name}: text is 17px or larger`);
  await shoot(app, Number(at.slice(0, 3).replace("px", "")), `batch13-gap-${name}`);
  return state;
}

const closeDialog = async (app, at, name) => {
  // A sheet with a Close button (the 48px X) is closed by it; a question has only Escape.
  if (await app.evaluate(`(() => { const close = (${DIALOG}).querySelector('button[aria-label^="Close"]'); if (!close) return false; close.click(); return true; })()`)) {
    await waitFor(() => app.evaluate(`!(${DIALOG})`), `${at}: ${name} closes`);
    return;
  }
  await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await waitFor(() => app.evaluate(`!(${DIALOG})`), `${at}: ${name} closes`);
};

test("batch 13 closes the batch 10 gaps at 340, 800 and 1280: reminder question, WhatsApp offline choices, Correct balance, Edit contact", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const at = `${String(width).padStart(3, "0")}px`;
      await app.open("gap", width, height);
      await app.steps(["^Owed$"]);
      if (width < 768) await app.click("^Open Ama");
      await waitFor(() => app.evaluate(`[...document.querySelectorAll("button")].some((b) => b.getClientRects().length && /^Edit contact/.test(b.textContent.trim()))`), `${at}: the person`);
      await sleep(300);

      await app.click("^Edit contact");
      await dialog(app, at, "edit-contact", /./, 20);
      await closeDialog(app, at, "Edit contact");

      await app.click("^Correct balance");
      await dialog(app, at, "correct-balance", /./, 20);
      await closeDialog(app, at, "Correct balance");

      // The first reminder opens WhatsApp (stubbed so the page stays); the second asks first.
      await app.evaluate(`window.open = () => null; true`);
      await app.click("^WhatsApp reminder for Ama");
      await sleep(600);
      await app.click("^WhatsApp reminder for Ama");
      await dialog(app, at, "send-another-reminder", /^Send another reminder\?$/, 18);

      // Send again, with the phone offline and no share sheet: the offline choices.
      await app.evaluate(`Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false }); Object.defineProperty(navigator, "share", { configurable: true, value: undefined }); true`);
      await app.click("^Send again$");
      await dialog(app, at, "whatsapp-offline", /./, 18);
      await closeDialog(app, at, "the offline choices");
    }
  });
});

test("batch 13 closes the batch 10 gaps at 340, 800 and 1280: Edit supplier", { skip, timeout: 900_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const [width, height] of WIDTHS) {
      const at = `${String(width).padStart(3, "0")}px`;
      await app.open("gap", width, height);
      if (width < 768) await app.menuRow("My money", { menu: "^Open menu$|^Menu$" });
      else await app.steps(["^My money$"]);
      await app.steps(["You owe suppliers"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("[data-supplier]")`), `${at}: the suppliers`);
      await app.click("^Edit Kofi");
      await dialog(app, at, "edit-supplier", /^Edit supplier$/, 20);
      // The supplier editor has no Escape key; its Close button (accessible name Close) closes it.
      await app.click("^Close$");
      await waitFor(() => app.evaluate(`!(${DIALOG})`), `${at}: Edit supplier closes`);
    }
  });
});
