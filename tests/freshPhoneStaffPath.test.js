import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshShop, openAs } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// B1 Fresh-phone staff path (Option A, decided 5 Dec 2026): a salesperson an owner added opens StoreKeeper
// on a fresh phone and finds Sign in at once; the server decides the flow. Through the real PosApp where
// a screen is reached by tapping.

const nodes = (tree) => [...walk(tree)];
const byData = (tree, name) => nodes(tree).find((node) => node.props?.[name] !== undefined) ?? null;

// --- 1. First-run screen (21): the outlined Sign in button and its grey line ---

const SIGN_IN_21 = /^Already have an account\?\sSign\sin$/;

async function firstRun() {
  const { m, shopId } = await freshShop();
  await m.preferences.setPreference("posSetupCompleted", false);
  const app = await openAs(m, shopId, "owner");
  return { m, shopId, app };
}

test("21: Already have an account? Sign in is an outlined button with one grey line under it", async () => {
  const { app } = await firstRun();
  assert.equal(app.route, "HowDoYouWantToSell");
  const button = app.button(SIGN_IN_21);
  assert.equal(button.props["data-look"], "other", "the outlined button look, not a text link");
  assert.match(button.props.className, /min-h-\[52px\]/);
  assert.match(button.props.className, /\bw-full\b/);
  const helper = byData(app.view.tree, "data-setup-sign-in-helper");
  assert.equal(textOf(helper), "Added by a shop owner? Use the number and temporary PIN they gave you.");
  assert.match(helper.props.className, /text-\[15px\]/);
  assert.match(helper.props.className, /text-\[#475569\]/);
  assert.equal(button.props["aria-describedby"], helper.props.id, "the line describes the button");
  const order = nodes(app.view.tree).map((node) => (node === button ? "button" : node === helper ? "helper" : node.type === "button" && textOf(node) === "Continue" ? "continue" : null)).filter(Boolean);
  assert.deepEqual(order, ["continue", "button", "helper"], "under Continue, the line under the button");
  assert.doesNotMatch(app.text(), /Already use StoreKeeper/);
  app.restoreConsole();
});

test("21: the button opens Sign in (74); Back returns to the first-run screen", async () => {
  const { app } = await firstRun();
  await app.tap(SIGN_IN_21);
  assert.equal(app.route, "SignIn");
  await app.tap("Back");
  assert.equal(app.route, "HowDoYouWantToSell");
  assert.ok(app.button(SIGN_IN_21), "the first-run screen again");
  app.restoreConsole();
});

// --- 2. Sign in (74): one note for owner and staff ---

test("74: the note says how to sign in, with the temporary PIN for someone an owner added", async () => {
  const { app } = await firstRun();
  await app.tap(SIGN_IN_21);
  const note = byData(app.view.tree, "data-auth-intro");
  assert.equal(textOf(note), "Sign in with your phone number and PIN. If a shop owner added you, use the temporary PIN they gave you. You will choose your own PIN next.");
  assert.doesNotMatch(app.text(), /copy your shop here/);
  app.restoreConsole();
});
