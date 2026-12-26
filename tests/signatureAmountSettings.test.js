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

  test(`${where}: a shop that never saved it shows the default, as the last row of Preferences`, async () => {
    const app = await openSettings({ width });
    assert.equal(shownAmount(app), "₵50.00");
    assert.match(textOf(card(app, width)), /Signature amount\s*₵50\.00\s*$/);
    assert.doesNotMatch(app.text(), /asks your customer to sign/, "the helper line is in the sheet only");
    assert.equal(await stored(), undefined, "opening Settings saves nothing");
  });

  test(`${where}: a saved value is shown, and a saved 0 is a dash`, async () => {
    await m.db.shop.update(shopId, { signatureThresholdPesewas: 12050 });
    const app = await openSettings({ width });
    assert.equal(shownAmount(app), "₵120.50");
    await m.db.shop.update(shopId, { signatureThresholdPesewas: 0 });
    await reread(app);
    assert.equal(shownAmount(app), "—");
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
    assert.equal(shownAmount(app), "—");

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
