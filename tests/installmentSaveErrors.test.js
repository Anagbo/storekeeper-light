import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { PLAN_ERROR, planError } from "../src/lib/planErrors.js";
import { posText } from "../src/pos/i18n.js";
import { isModuleLoadError } from "../src/pos/saveModules.js";
import { localDateString } from "../src/utils/installments.js";
import { findButton, flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// 19 A little at a time: Save plan tells the truth when it fails, the modules a save needs are
// requested when the screen opens, and the banner goes when the frequency or the date changes.
const TODAY = localDateString();
const plusDays = (days) => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const alerts = (tree) => [...walk(tree)].filter((node) => node.props?.role === "alert").map(textOf);
const GENERAL = "This plan could not be saved. Try again.";
const NOT_LOADED = "This screen could not finish loading. Open it once with internet, then try again.";
const LOAD_FAILURE = () => new TypeError("Failed to fetch dynamically imported module: http://localhost:5173/src/db/debts.js");

const originalConsoleError = console.error;
beforeEach(() => { console.error = () => {}; });
afterEach(() => { delete globalThis.__saveModuleLoaders; console.error = originalConsoleError; });

const PARAMS = { amountPesewas: 5000, installmentAmount: "20", frequency: "weekly", startToday: false, nextDueDate: plusDays(7) };

async function open19(onSaveCredit, params = PARAMS) {
  const { default: CreditScreens } = await loadJsx("src/pos/CreditScreens.jsx");
  const view = render({ type: CreditScreens, props: {
    route: "ALittleAtATime", params, onBack() {}, onNavigate() {}, onUpdateParams() {}, onReturnToSplit() {}, onSaveCredit
  } });
  flushEffects(view);
  return view;
}

async function pressSave(view) {
  await findButton(view.tree, "Save plan").props.onClick();
  for (let index = 0; index < 100 && alerts(view.tree).length === 0; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 3));
    view.rerender();
  }
  return alerts(view.tree);
}

// First on purpose: the bundled screen remembers what it already requested, so only the first open asks.
test("opening the screen requests the debt modules at once, and a failed early request shows nothing", async () => {
  const asked = [];
  globalThis.__saveModuleLoaders = {
    debts: () => { asked.push("debts"); return Promise.reject(LOAD_FAILURE()); },
    debtLedger: () => { asked.push("debtLedger"); return Promise.resolve({}); }
  };
  const view = await open19(async () => {});
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(asked.sort(), ["debtLedger", "debts"]);
  view.rerender();
  assert.deepEqual(alerts(view.tree), [], "nothing is shown until Save plan is pressed");
});

test("a failed dynamic import says the screen could not finish loading, never Enter a valid…", async () => {
  const view = await open19(async () => { throw LOAD_FAILURE(); });
  assert.deepEqual(await pressSave(view), [NOT_LOADED]);
  assert.equal(posText("credit.screenNotLoaded"), NOT_LOADED);
});

test("the other module-load wordings are recognised, an ordinary error is not", () => {
  for (const message of ["error loading dynamically imported module: x.js", "Importing a module script failed.", "Unable to preload CSS for /a.css"]) {
    assert.equal(isModuleLoadError(new TypeError(message)), true, message);
  }
  assert.equal(isModuleLoadError(new Error("QuotaExceededError")), false);
  assert.equal(isModuleLoadError(null), false);
});

test("an unexpected error says the plan could not be saved", async () => {
  const view = await open19(async () => { throw new Error("something else"); });
  assert.deepEqual(await pressSave(view), [GENERAL]);
  assert.ok(!alerts(view.tree).some((text) => /Enter a valid/.test(text)));
});

test("the five specific messages still show for their cases", async () => {
  const cases = [
    [new Error("Choose a valid next installment due date."), posText("credit.invalidDueDate")],
    [planError(PLAN_ERROR.eachTimeTooHigh, "x"), posText("credit.eachTimeTooHigh")],
    [planError(PLAN_ERROR.paymentTooHigh, "x", { maximumPesewas: 6000 }), posText("credit.paymentTodayTooHigh", { amount: "GH₵60.00" })],
    [planError(PLAN_ERROR.debtChanged, "x"), posText("credit.debtChanged")],
    [planError(PLAN_ERROR.paymentPartsMismatch, "x"), posText("credit.paymentPartsMismatch")]
  ];
  for (const [error, expected] of cases) {
    const view = await open19(async () => { throw error; });
    const shown = await pressSave(view);
    assert.equal(shown.length, 1);
    assert.notEqual(shown[0], GENERAL);
    assert.notEqual(shown[0], NOT_LOADED);
    if (!/GH₵/.test(expected)) assert.equal(shown[0], expected);
  }
});

test("a changed frequency or next payment date clears the banner", async () => {
  const view = await open19(async () => { throw new Error("nope"); });
  assert.deepEqual(await pressSave(view), [GENERAL]);
  const monthly = [...walk(view.tree)].find((node) => typeof node.type === "function" && node.type.name === "ChoiceChip" && textOf(node) === "Every month");
  monthly.props.onClick();
  view.rerender();
  assert.deepEqual(alerts(view.tree), [], "frequency");

  assert.deepEqual(await pressSave(view), [GENERAL]);
  const dateField = [...walk(view.tree)].find((node) => typeof node.type === "function" && node.type.name === "DateField");
  dateField.props.onChange({ target: { value: plusDays(40) } });
  view.rerender();
  assert.deepEqual(alerts(view.tree), [], "date");
});
