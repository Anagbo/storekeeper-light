import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { at, exportApp } from "./helpers/exportApp.js";
import { headingsOf, shownIn } from "./helpers/exportSample.js";

// Excel and CSV at the bottom of Customers and sellers, on the real PosApp: the table Money spent over the period the
// screen shows. Its figures are checked in tests/exportMoneySpent.test.js; a real download in tests/exportScreensEdge.test.js.
let app;
beforeEach(async () => { app = await exportApp(); });
afterEach(() => app.end());

const spend = (amountPesewas, day, more = {}) => app.m.suppliers.recordExpense({ category: "transport", amountPesewas, paidAmountPesewas: amountPesewas, paidWith: "cash", now: at(`2026-12-${day}T09:30:00`), ...more });

for (const width of [undefined, 1280]) {
  test(`${width ? "wide: the buttons are beside the title" : "phone: one download button, whose sheet has the two"}; Excel and CSV are Money spent of the period; nothing is written`, async () => {
    await app.m.shops.saveShopName("Kejetia");
    await spend(1_500, 17, { note: "Taxi" });
    await spend(700, 18, { category: "rent", paidWith: "momo" });
    await spend(9_900, 16);
    await app.open("CustomersAndSellers", { width });
    assert.deepEqual(app.fileControls(Boolean(width)), width ? ["Excel", "CSV"] : ["Download"]);
    const before = await app.everything();
    const book = await app.book();
    const [headings, ...rows] = await app.csv();
    assert.deepEqual(await app.everything(), before);
    assert.deepEqual(app.files.map(({ name }) => name), ["xlsx", "csv"].map((type) => `Money spent 2026-12-17 to 2026-12-18.${type}`));
    assert.deepEqual(book.worksheets.map(({ name }) => name), ["Money spent", "Read me"]);
    const sheet = book.getWorksheet("Money spent");
    const names = ["Date", "Day", "Time", "Shop", "Category", "Supplier", "Note", "Cash", "MoMo", "Money spent", "Entered by", "Currency"];
    assert.deepEqual(headingsOf(sheet, 4), names);
    assert.deepEqual(["E5", "J5", "E6", "J6", "J7"].map((cell) => shownIn(sheet.getCell(cell))), ["Transport", 15, "Rent", 7, 22]);
    assert.equal(headings, names.filter((name) => name !== "Day").join(","));
    assert.deepEqual(rows, ["2026-12-17,09:30,Kejetia,Transport,,Taxi,15.00,0.00,15.00,You,GHS", "2026-12-18,09:30,Kejetia,Rent,,,0.00,7.00,7.00,You,GHS"]);
  });
}

test("a period with nothing spent: the headings, a line of dashes and a total of zero", async () => {
  await app.open("CustomersAndSellers");
  const sheet = (await app.book()).getWorksheet("Money spent");
  assert.deepEqual(["A5", "A6", "J6"].map((cell) => shownIn(sheet.getCell(cell))), ["–", "Total", 0]);
  assert.equal((await app.csv()).length, 1);
});

test("a salesperson, and an owner without view_reports, never see the buttons", async () => {
  for (const options of [{ role: "salesperson" }, { without: ["view_reports"] }]) {
    await app.open("CustomersAndSellers", options);
    assert.equal(app.button("xlsx"), undefined);
    assert.equal(app.button("csv"), undefined);
  }
});
