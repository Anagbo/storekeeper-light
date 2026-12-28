import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshShop, goTo, openAs, reloadQueries } from "./helpers/roleApp.js";
import { textOf, walk } from "./helpers/renderJsx.js";

// The cards of the Owed list 32 (owner, 28 Dec 2026): the name and the amount on one line; on the second line the due
// tag, then the pale price level tag with "+1" for one more level; no second line without either.
const level = (id, name, sort, isBase = false) => ({ id, name, isBase, sort, archivedAt: null, createdAt: 1, updatedAt: 1 });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);

let m;
let shopId;
beforeEach(async () => {
  ({ m, shopId } = await freshShop());
  globalThis.__posSaleDraft?.reset();
});

const nodes = (tree) => [...walk(tree)].filter((node) => typeof node.type === "string");
const marked = (tree, mark) => nodes(tree).filter((node) => node.props?.[mark] !== undefined);

async function person(name, { dueDate, start, allowed } = {}) {
  assert.ok(!dueDate || DATE.test(dueDate));
  const { customer } = await m.debtLedger.recordManualDebt({ name, amountPesewas: 500, ...(start && { customerPriceLevelId: start }) });
  if (allowed) await m.db.customers.update(customer.id, { allowedPriceLevelIds: allowed });
  if (dueDate) await m.db.debts.where("customerId").equals(customer.id).modify({ dueDate });
}
async function shop() {
  await m.db.priceLevels.bulkAdd([level("level-base", null, 0, true), level("w", "Wholesale", 1), level("d", "Distributor", 2)].map((entry) => ({ ...entry, shopId })));
  await person("Ama", { dueDate: day(-3), start: "w", allowed: ["w", "d"] });
  await person("Esi", { dueDate: day(2), start: "d" });
  await person("Kofi", { start: "level-base", allowed: ["d"] });
  await person("Yaw", { dueDate: day(20) });
  await person("Abena");
}
async function owed(width) {
  const app = await openAs(m, shopId, "owner", { width });
  app.restoreConsole();
  await goTo(app, "PeopleWhoOweYou", width ? { viaSidebar: true } : {});
  await app.settle();
  reloadQueries();
  await app.settle();
  return app;
}
// What a card shows: the parts of its second line in order, and the name a screen reader says.
function card(app, name) {
  const found = marked(app.view.tree, "data-owed-person").find((node) => textOf(marked(node, "data-party-name")[0]) === name);
  assert.ok(found, name);
  const line = marked(found, "data-party-line")[0];
  const parts = !line ? null : nodes(line).filter((node) => node.props["data-party-tag"] !== undefined || node.props["data-price-level-tag"] !== undefined).map((node) => {
    if (node.props["data-party-tag"] !== undefined) return textOf(node).trim();
    const more = marked(node, "data-price-level-more")[0];
    return [textOf(node).replace(more ? textOf(more) : "", "").trim(), ...(more ? [textOf(more)] : []), node.props["data-selected"] === "true" ? "dark" : "pale"].join(" ");
  });
  const opener = nodes(found).find((node) => node.type === "button" && /^Open /.test(node.props["aria-label"] ?? ""));
  return { parts, label: opener.props["aria-label"], name: marked(found, "data-party-name")[0].props.className, heading: marked(found, "data-party-heading").length };
}

for (const width of [undefined, 1024]) {
  test(`${width ?? "phone"}: the due tag, then the level tag, on the second line of every card`, async () => {
    await shop();
    const app = await owed(width);
    const more = marked(app.view.tree, "data-show-more")[0];
    if (more) {
      more.props.onClick();
      await app.settle();
    }
    assert.deepEqual(card(app, "Ama").parts, ["Late 3 days", "Wholesale +1 pale"]);
    assert.match(card(app, "Ama").label, /, Wholesale, Distributor$/);
    assert.deepEqual(card(app, "Esi").parts, ["Due in 2 days", "Distributor pale"]);
    assert.match(card(app, "Esi").label, /, Distributor$/);
    // Sales start at the base: the first other level.
    assert.deepEqual(card(app, "Kofi").parts, ["Distributor pale"]);
    assert.deepEqual(card(app, "Yaw").parts, ["Due in 20 days"]);
    assert.doesNotMatch(card(app, "Yaw").label, /,/);
    assert.equal(card(app, "Abena").parts, null, "neither: no second line");
    for (const name of ["Ama", "Yaw", "Abena"]) {
      assert.match(card(app, name).name, /truncate/, name);
      assert.equal(card(app, name).heading, 0, "the due tag is no longer beside the name");
    }
  });
}
