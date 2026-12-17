import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { recordCreditSale } from "../src/db/debts.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";
import { screenMoney } from "./helpers/money.js";

globalThis.HTMLElement ??= class {};

let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});

after(async () => {
  db.close();
  await db.delete();
});

// UI polish 4, item 2a: the Collect sheet amount is written by the money formatter only, so the
// currency symbol shows once (it used to show "GH₵" and then "GH₵10.00").
test("25: the Collect sheet amount contains the currency symbol exactly once", async () => {
  resetBrowserBack();
  await setPreference("posSetupCompleted", true);
  await recordCreditSale({ name: "Juju", amountPesewas: 1000, now: Date.now() - 3 * 86_400_000 });
  const app = await openPosApp();
  try {
    const debt = (await db.debts.toArray()).find((row) => row.status === "unpaid");
    await app.toHome();
    const home = [...walk(app.view.tree)].find((node) => node.type?.name === "Home");
    home.props.onNavigate("CollectPayment", { debtId: debt.id, customerName: "Juju" });
    await app.settle();
    assert.equal(app.route, "CollectPayment");
    const row = [...walk(app.view.tree)].find((node) => String(node.props?.className ?? "").includes("amount-fit-row"));
    assert.ok(row, "the sheet amount row");
    const text = textOf(row);
    assert.equal(text.trim(), `${screenMoney(1000)}`);
    assert.equal(text.match(/(?<!GH)₵/g)?.length, 1, `the symbol once: ${text}`);
  } finally {
    app.restoreConsole();
  }
});
