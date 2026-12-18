import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { walk } from "./helpers/renderJsx.js";
import { becomeRole, freshShop, goTo, openAs } from "./helpers/roleApp.js";

// layout_v2 point 11 (V2-4): a salesperson can open a row only if the row is visible to them today. Their 24 shows
// today only and no money spent; the tappable rows are exactly the cash, merchant-confirmed MoMo and Cash + MoMo
// sales among those rows: yesterday's cash sale and the owner's money spent are neither shown nor tappable.
let app = null;
afterEach(() => {
  app?.restoreConsole();
  app = null;
});

test("24 on a salesperson's phone: only today's viewable rows are tappable", async () => {
  const { m, shopId } = await freshShop();
  await m.suppliers.recordExpense({ amountPesewas: 500, paidAmountPesewas: 500, category: "transport", paidWith: "cash" });
  const yesterday = await m.sales.recordCashSale({ amountPesewas: 4400, now: Date.now() - 86_400_000 });
  await becomeRole(m, shopId, "salesperson");
  const today = await m.sales.recordCashSale({ amountPesewas: 1100 });
  app = await openAs(m, shopId, "salesperson");
  await goTo(app, "TodaysTransactions");
  const nodes = [...walk(app.view.tree)].filter((node) => node.props);
  const open = nodes.filter((node) => node.type === "button" && node.props["data-row-open"] !== undefined);
  assert.equal(open.length, 1, "one tappable row: today's cash sale");
  assert.equal(nodes.filter((node) => node.props.role === "listitem").length, 1, "the owner's money spent and yesterday's sale are not rows");
  await open[0].props.onClick();
  await app.settle();
  assert.equal(app.state.params.viewSaleId, today.id, "it opens today's sale");
  assert.notEqual(app.state.params.viewSaleId, yesterday.id);
});
