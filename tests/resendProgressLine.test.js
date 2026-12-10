import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { flushEffects, loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.window ??= { addEventListener() {}, removeEventListener() {} };
const app = await loadJsx("tests/helpers/signInEntry.js");
let shopId;
before(async () => { ({ id: shopId } = await app.startShops()); });
after(async () => { setLiveQuery(null); await app.closeShop(); });

function harness(initialSnapshot) {
  let snapshot = initialSnapshot;
  const status = { shopId, state: "syncing" };
  let visible = true;
  let current;
  setLiveQuery(() => snapshot);
  const view = render({
    type: () => {
      current = app.useResendProgress(status);
      return { type: app.ResendProgressLine, props: { progress: current, visible } };
    },
    props: {}
  });
  const read = (attribute) => [...walk(view.tree)].find((node) => Object.hasOwn(node.props ?? {}, attribute));
  return {
    show(next, statusChange = {}, showStrip = true) {
      snapshot = { shopId, ...next };
      visible = showStrip;
      Object.assign(status, statusChange);
      view.rerender();
      flushEffects(view, { tracked: true });
      view.rerender();
      const strip = read("data-resend-progress");
      const announcement = read("data-resend-announcement");
      assert.equal(announcement.props.role, "status");
      assert.equal(announcement.props["aria-live"], "polite");
      const chip = app.headerSyncKind({ status, connected: true, resend: current });
      return { phase: strip?.props["data-resend-progress"], words: textOf(strip), announced: textOf(announcement), chip };
    }
  };
}

test("resend shows decreasing counts, announces phase changes, and fades once at completion", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const view = harness(null);
  const start = view.show({ total: 2000, remaining: 2000 });
  assert.equal(start.words, "Sending your records, 0 of 2,000");
  assert.equal(start.announced, start.words);
  assert.equal(start.chip.kind, "syncing");
  const moving = view.show({ total: 2000, remaining: 998 });
  assert.equal(moving.words, "Sending your records, 1,002 of 2,000");
  assert.equal(moving.announced, start.words);
  assert.equal(view.show({ total: 2000, remaining: 998 }, {}, false).phase, undefined);
  assert.equal(view.show({ total: 2000, remaining: 998 }).announced, "", "returning from a full-screen route does not announce a new resend");
  const paused = view.show({ total: 2000, remaining: 998 }, { resendFailed: true });
  assert.equal(paused.words, "Sending your records is paused, 1,002 of 2,000. It continues when you are online.");
  assert.equal(paused.announced, paused.words);
  assert.equal(app.syncChipLabel(paused.chip), "Waiting to sync (998)");
  assert.equal(view.show({ total: 2001, remaining: 500 }, { resendFailed: false }).announced, "");

  t.mock.timers.tick(1);
  const completed = { total: 2001, remaining: 0, completedAt: Date.now() };
  const done = view.show(completed);
  assert.equal(done.words, "All your records are back on the server.");
  assert.equal(done.announced, done.words);
  t.mock.timers.tick(2999);
  assert.equal(view.show(completed).phase, "done");
  t.mock.timers.tick(1);
  assert.equal(view.show(completed).phase, undefined);
  assert.equal(view.show(completed).phase, undefined);
  assert.equal(harness({ shopId, ...completed }).show(completed).phase, undefined);
});

test("normal sync has no strip and a salesperson’s phone never shows a resend", async () => {
  const view = harness(null);
  assert.equal(view.show({ total: 0, remaining: 0 }).phase, undefined);
  await app.rememberShopAccounts([shopId], { userId: "seller", role: "salesperson" });
  assert.equal(view.show({ total: 300, remaining: 10 }).phase, undefined);
});
