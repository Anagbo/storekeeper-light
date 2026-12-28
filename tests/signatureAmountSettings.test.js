import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// 47 Settings, Preferences: Signature amount (26 Dec 2026). The last row of the card, for the owner: the amount in
// force, and a sheet that saves it on the shop record. The credit save that reads it is in
// customerSignature72.test.js and shopThresholdSettings.test.js.
const HELP = "Credit of this amount or more asks your customer to sign. Leave empty to never ask.";

let m;
let shopId;
beforeEach(async () => { ({ m, shopId } = await freshShop()); });

async function openSettings({ role = "owner", width } = {}) {
  const app = await openAs(m, shopId, role, { width });
  app.restoreConsole();
  await goTo(app, "SettingsProfitTools");
  return app;
}
const nodes = (app) => [...walk(app.view.tree)];
const marked = (app, mark) => nodes(app).filter((node) => typeof node.type === "string" && node.props?.[mark] !== undefined);
const rowButton = (app) => [...walk(marked(app, "data-signature-amount-row")[0])].find((node) => node.type === "button");
const shownAmount = (app) => textOf(marked(app, "data-signature-amount-value")[0]);
const input = (app) => [...walk(marked(app, "data-signature-amount-form")[0])].find((node) => node.type === "input");
const stored = async () => (await m.shops.getShopRecord()).signatureThresholdPesewas;
const card = (app, width) => (width
  ? marked(app, "data-preferences-rows")[0]
  : nodes(app).find((node) => node.type === "section" && node.props["aria-labelledby"] === "settings-preferences"));
async function reread(app) {
  await app.settle();
  reloadQueries();
  return app.settle();
}
async function openSheet(app) {
  rowButton(app).props.onClick();
  await app.settle();
}
async function save(app, typed) {
  input(app).props.onChange({ target: { value: typed } });
  await app.settle();
  marked(app, "data-signature-amount-form")[0].props.onSubmit({ preventDefault() {} });
  await reread(app);
}

for (const width of [undefined, 1280]) {
  const where = width ? "wide" : "phone";

  // The last row is Prices (price levels, 28 Dec 2026); Signature amount is the one before it.
  test(`${where}: a shop that never saved it shows the default, in the row before Prices`, async () => {
    const app = await openSettings({ width });
    assert.equal(shownAmount(app), "₵50.00");
    // Each row says its hint right after its label, inside the one button.
    assert.match(textOf(card(app, width)), /Signature amount\s*When a customer must sign for credit\.\s*₵50\.00\s*Prices\s*Sell at retail, wholesale or other prices\.\s*$/);
    assert.doesNotMatch(app.text(), /asks your customer to sign/, "the helper line is in the sheet only");
    assert.equal(await stored(), undefined, "opening Settings saves nothing");
  });

  test(`${where}: a saved value is shown, and a saved 0 reads Never`, async () => {
    await m.db.shop.update(shopId, { signatureThresholdPesewas: 12050 });
    const app = await openSettings({ width });
    assert.equal(shownAmount(app), "₵120.50");
    await m.db.shop.update(shopId, { signatureThresholdPesewas: 0 });
    await reread(app);
    assert.equal(shownAmount(app), "Never");
  });

  test(`${where}: the row ends with the arrow of a row that opens`, async () => {
    const app = await openSettings({ width });
    const last = [...walk(rowButton(app))].filter((node) => node.type === "svg").at(-1);
    assert.notEqual(last?.props["data-row-arrow"], undefined);
    assert.match(last.props.className ?? "", /lucide-chevron-right/);
    assert.equal(last.props["aria-hidden"], "true");
  });

  // A written shop record is what syncs: Save without a change must not touch it.
  test(`${where}: Save with the amount unchanged closes the sheet and writes nothing`, async () => {
    for (const [saved, typed] of [[undefined, undefined], [undefined, "50.00"], [12050, undefined], [0, undefined]]) {
      const at = `saved ${saved}, field ${typed ?? "as opened"}`;
      await m.db.shop.update(shopId, { signatureThresholdPesewas: saved });
      const app = await openSettings({ width });
      await openSheet(app);
      if (typed !== undefined) input(app).props.onChange({ target: { value: typed } });
      await app.settle();
      const before = await m.shops.getShopRecord();
      let writes = 0;
      const count = () => { writes += 1; };
      m.db.shop.hook("updating", count);
      marked(app, "data-signature-amount-form")[0].props.onSubmit({ preventDefault() {} });
      await reread(app);
      m.db.shop.hook("updating").unsubscribe(count);
      assert.equal(marked(app, "data-signature-amount-form").length, 0, `${at}: the sheet closed`);
      assert.equal(writes, 0, `${at}: no write`);
      assert.deepEqual(await m.shops.getShopRecord(), before, `${at}: the shop record is as it was`);
    }
  });

  test(`${where}: a refused save says the signature amount could not be saved, and keeps the sheet`, async () => {
    const app = await openSettings({ width });
    await openSheet(app);
    const full = () => { throw new Error("no room"); };
    m.db.shop.hook("updating", full);
    const log = console.error;
    console.error = () => {};
    try {
      await save(app, "75");
    } finally {
      console.error = log;
      m.db.shop.hook("updating").unsubscribe(full);
    }
    const alert = nodes(app).find((node) => node.props?.role === "alert");
    assert.equal(textOf(alert), "The signature amount could not be saved. Try again.");
    assert.doesNotMatch(app.text(), /shop name could not be saved/);
    assert.equal(input(app).props.value, "75", "what was typed is kept");
    assert.equal(await stored(), undefined);
  });

  test(`${where}: the sheet saves pesewas, saves an empty field as 0, and Close saves nothing`, async () => {
    const app = await openSettings({ width });
    await openSheet(app);
    assert.equal(textOf(nodes(app).find((node) => node.props?.id === "settings-signature-amount-title")), "Signature amount");
    assert.equal(textOf(nodes(app).find((node) => node.props?.id === "settings-signature-amount-help")), HELP);
    assert.equal(input(app).props["aria-label"], "Signature amount, Ghana cedis");
    assert.equal(input(app).props.value, "50");

    await save(app, "75.5");
    assert.equal(await stored(), 7550);
    assert.ok((await m.shops.getShopRecord()).fieldClock.signatureThresholdPesewas, "the field syncs on its own clock");
    assert.equal(marked(app, "data-signature-amount-form").length, 0, "the sheet closed");
    assert.equal(shownAmount(app), "₵75.50");

    await openSheet(app);
    assert.equal(input(app).props.value, "75.5");
    await save(app, "");
    assert.equal(await stored(), 0);
    assert.equal(shownAmount(app), "Never");

    await openSheet(app);
    assert.equal(input(app).props.value, "");
    input(app).props.onChange({ target: { value: "9" } });
    await app.settle();
    nodes(app).find((node) => node.type === "button" && node.props["aria-label"] === "Close").props.onClick();
    await app.settle();
    assert.equal(marked(app, "data-signature-amount-form").length, 0);
    assert.equal(await stored(), 0);
  });

  test(`${where}: a salesperson has neither the row nor its words`, async () => {
    const app = await openSettings({ role: "salesperson", width });
    assert.equal(marked(app, "data-signature-amount-row").length, 0);
    assert.doesNotMatch(app.text(), /Signature amount|asks your customer to sign/);
  });
}
