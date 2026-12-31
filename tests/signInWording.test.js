import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { posText } from "../src/pos/i18n.js";
import wiring from "../src/pos/wiring.json" with { type: "json" };
import { NOT_BUILT_YET } from "./helpers/notBuiltYet.js";

// Sign-in item 7: the wording of 74 to 79, the Home 22 notice and the header chips is the wiring's,
// word for word (curly quotes in the rules), and the screens' labels and intro tiles are the mock's.

const i18nSource = ["startTexts", "i18n"].map((file) => readFileSync(new URL(`../src/pos/${file}.js`, import.meta.url), "utf8")).join("");
const keys = [...i18nSource.matchAll(/^\s*"([a-zA-Z0-9.]+)":/gm)].map((match) => match[1]);
const sample = { date: "{}", count: "{}", name: "{}", done: "{}", total: "{}" };
const values = keys.map((key) => posText(key, sample));
// The intro tiles are stored as before / strong / after (the bold part); the sentence is the three joined.
for (const key of keys.filter((name) => /IntroStrong$|introStrong$/.test(name))) {
  const base = key.replace(/Strong$/, "");
  const part = (suffix) => (keys.includes(`${base}${suffix}`) ? posText(`${base}${suffix}`, sample) : "");
  values.push([part("Before"), posText(key, sample), part("After")].filter(Boolean).join(" "));
}
const normalize = (text) => text.replace(/\{[a-z]+\}/g, "{}").replace(/\(N\)/g, "({})");

function quotesOf(texts) {
  const found = new Set();
  for (const text of texts) for (const match of text.matchAll(/“([^”]+)”/g)) { if (match[1].length > 1) found.add(match[1]); }
  return [...found];
}

test("every quoted line in the wiring for 74 to 79 and 93, the Home notice and the sync status is in i18n word for word", () => {
  const texts = [];
  for (const id of ["74", "75", "76", "77", "78", "79", "93"]) texts.push(...wiring.screens[id].rules);
  texts.push(wiring.screens["74"].controls.find((control) => control.to === "93").effect);
  texts.push(...wiring.screens["22"].rules.filter((rule) => rule.includes("Connect my shop")), wiring.rules_global.sync_status, wiring.rules_global.resend_progress_line);
  const quotes = quotesOf(texts);
  assert.ok(quotes.length >= 15, `found ${quotes.length} quoted lines`);
  // sweep_30b point 8 (owner, 23 Dec 2026) removed “On this device” (status.savedOnDeviceShort): no screen showed it.
  // rules_global.sync_status still quotes it.
  // So does “Waiting (N)”, the short chip of a phone: since returns run 5 it is the icon and “(N)”.
  const REMOVED = ["On this device", "Waiting (N)"];
  assert.match(wiring.rules_global.sweep_30b, /8 remove status\.savedOnDeviceShort/);
  const missing = quotes.filter((quote) => !values.includes(normalize(quote)) && !NOT_BUILT_YET.sentences.includes(quote) && !REMOVED.includes(quote));
  assert.deepEqual(missing, []);
});

test("every control and input label of 74 to 79 and 93 is an i18n string", () => {
  const labels = [];
  for (const id of ["74", "75", "76", "77", "78", "79", "93"]) {
    const screen = wiring.screens[id];
    labels.push(...screen.controls.map((control) => control.label), ...(screen.inputs ?? []).map((input) => input.label));
  }
  labels.push(...wiring.screens["21"].controls.map((control) => control.label), "New recovery code", "Sign out");
  const missing = [...new Set(labels)].filter((label) => !values.includes(label));
  assert.deepEqual(missing, []);
  assert.ok(values.includes("Signed in as {}"));
});

test("the mock's intro tiles and titles", () => {
  // B1 fresh phone (5 Dec 2026): one note for owner and staff.
  assert.equal(posText("auth.signInIntroStrong") + " " + posText("auth.signInIntroAfter"), "Sign in with your phone number and PIN. If a shop owner added you, use the temporary PIN they gave you. You will choose your own PIN next.");
  assert.equal([posText("auth.forgotIntroBefore"), posText("auth.forgotIntroStrong"), posText("auth.forgotIntroAfter")].join(" "), "Use your recovery code to set a new PIN. You get a new recovery code afterwards.");
  assert.equal([posText("auth.choosePinIntroBefore"), posText("auth.choosePinIntroStrong"), posText("auth.choosePinIntroAfter")].join(" "), "Your owner gave you a temporary PIN. Choose your own PIN to continue.");
  // An owner's comes from support (contract 78, AFTER A SUPPORT RESET, 26 Dec 2026).
  assert.equal([posText("auth.choosePinIntroBeforeOwner"), posText("auth.choosePinIntroStrong"), posText("auth.choosePinIntroAfter")].join(" "), "StoreKeeper support gave you a temporary PIN. Choose your own PIN to continue.");
  assert.equal(posText("auth.recoveryIntroStrong") + " " + posText("auth.recoveryIntroAfter"), "Write this code on paper. If you forget your PIN, this code lets you set a new one. We show it only once.");
  for (const [key, title] of [["auth.signInTitle", "Sign in"], ["auth.connectTitle", "Connect my shop"], ["auth.recoveryTitle", "Your recovery code"], ["auth.forgotTitle", "Forgot your PIN"], ["auth.choosePinTitle", "Choose your own PIN"], ["notSent.title", "Not sent"]]) {
    assert.equal(posText(key), title);
  }
});

test("no PIN or recovery code is part of any string, and apostrophes are curly", () => {
  const signIn = keys.filter((key) => /^(auth|notSent|status|settings\.signedInAs|settings\.signOut|home\.connectNotice|setup\.alreadyUseSignIn)/.test(key));
  for (const key of signIn) {
    const text = posText(key, sample);
    assert.doesNotMatch(text, /\d{6}|[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}/, key);
    assert.doesNotMatch(text, /'/, `${key}: straight apostrophe`);
  }
});
