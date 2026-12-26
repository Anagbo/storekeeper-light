import "fake-indexeddb/auto";
import Dexie from "dexie";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { flushEffects, loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";

// 77 REFUSED RECOVERY LINE and Contact support (decided 26 Dec 2026). The server gives one answer for a
// wrong code, an unknown number and a locked account; the lock never stops a correct code.
const LINE = "Check the number and recovery code.";
const SIGN_IN_LINE = "Check the number and PIN, or try again in 15 minutes.";
const NUMBER = "+233598368442";
let app;
let answer;

beforeEach(async () => {
  globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
  app = await loadJsx("tests/helpers/signInEntry.js");
  app.stopShopSync();
  await app.closeShop();
  for (const name of await Dexie.getDatabaseNames()) await Dexie.delete(name);
  app.resetAuthMemory();
  answer = () => [401, { error: "invalid_credentials" }];
  app.setAuthFetch(async () => {
    const [status, reply] = answer();
    return { ok: status < 300, status, text: async () => JSON.stringify(reply) };
  });
  await app.setApiUrl("http://fake.test");
  await app.startShops();
});

const nodes = (view) => [...walk(view.tree)];
const inputs = (view) => nodes(view).filter((node) => node.type === "input");
const pins = (view) => inputs(view).filter((node) => node.props.inputMode === "numeric");
const codeInput = (view) => inputs(view).find((node) => node.props.autoCapitalize === "characters");
const phoneInput = (view) => inputs(view).find((node) => node.props.type === "tel");
const supportLinks = (view) => nodes(view).filter((node) => node.type === "button" && node.props["data-support-link"] !== undefined);
const type = (view, input, value) => { input.props.onChange({ target: { value } }); view.rerender(); };
async function submit(view) {
  await nodes(view).find((node) => node.type === "form").props.onSubmit({ preventDefault() {} });
  for (let index = 0; index < 12; index += 1) {
    view.rerender();
    flushEffects(view, { tracked: true });
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  view.rerender();
}
const forgot = (props = {}) => render({ type: app.ForgotPin, props: { params: {}, onBack() {}, onNavigate() {}, supportNumber: NUMBER, ...props } });
async function refused(props) {
  const view = forgot(props);
  type(view, phoneInput(view), "0244123456");
  type(view, codeInput(view), "ABCD2345WXYZ");
  type(view, pins(view)[0], "905172");
  type(view, pins(view)[1], "905172");
  await submit(view);
  return view;
}

test("77: a refused recovery has its own line directly under the code, outlined red, never the 15 minutes", async () => {
  const view = await refused();
  const text = textOf(view.tree);
  assert.ok(text.includes(LINE));
  assert.doesNotMatch(text, /15 minutes/);
  assert.ok(text.indexOf("Recovery code") < text.indexOf(LINE) && text.indexOf(LINE) < text.indexOf("New PIN (6 digits)"), "between the code and the new PIN");
  assert.match(codeInput(view).props.className, /border-status-error/);
  assert.equal(codeInput(view).props["aria-invalid"], true);
  const line = nodes(view).find((node) => node.props?.role === "alert");
  assert.equal(codeInput(view).props["aria-describedby"], line.props.id);
  type(view, codeInput(view), "ABCD2345WXY");
  assert.equal(textOf(view.tree).includes(LINE), false, "gone as soon as the code changes");
  assert.doesNotMatch(codeInput(view).props.className, /border-status-error/);
});

test("77: the other answers keep their lines and do not outline the code", async () => {
  const cases = [
    [() => [429, { error: "too_many_attempts" }], "Too many tries. Wait a few minutes, then try again."],
    [() => { throw new TypeError("Failed to fetch"); }, "Could not reach the server. Check your connection and try again."],
    [() => [418, { error: "some_new_code" }], "We could not set your PIN. Try again in a moment. If it keeps happening, contact support."]
  ];
  for (const [reply, line] of cases) {
    answer = reply;
    const view = await refused();
    assert.ok(textOf(view.tree).includes(line), line);
    assert.equal(textOf(view.tree).includes(LINE), false);
    assert.doesNotMatch(codeInput(view).props.className, /border-status-error/);
    assert.equal(supportLinks(view).length, 1, "one Contact support, never two");
  }
});

test("74 keeps its own line for the same answer", async () => {
  const view = render({ type: app.SignIn, props: { onNavigate() {}, onSignedIn() {} } });
  type(view, phoneInput(view), "0244123456");
  type(view, pins(view)[0], "905172");
  await submit(view);
  assert.ok(textOf(view.tree).includes(SIGN_IN_LINE));
  assert.equal(textOf(view.tree).includes(LINE), false);
});

test("77: Contact support is always under Set new PIN when a support number is set, and absent when not", async () => {
  const shared = [];
  const props = { share: (message) => { shared.push(message); } };
  for (const view of [forgot(props), await refused(props)]) {
    const text = textOf(view.tree);
    assert.equal(supportLinks(view).length, 1);
    assert.ok(text.indexOf("Set new PIN") < text.lastIndexOf("Contact support"), "under the button");
    supportLinks(view)[0].props.onClick();
  }
  const expected = { text: "StoreKeeper: I need help connecting or signing in to my shop.", phone: NUMBER, anyCountry: true, title: "Contact support" };
  assert.deepEqual(shared, [expected, expected], "the same message and target as elsewhere");
  for (const view of [forgot({ supportNumber: null }), await refused({ supportNumber: null })]) {
    assert.equal(supportLinks(view).length, 0);
    assert.doesNotMatch(textOf(view.tree), /Contact support/);
  }
});
