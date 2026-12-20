import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { posText as t } from "../src/pos/i18n.js";
import { BACKUP_FORMAT_VERSION, BackupVersionError } from "../src/utils/backup.js";
import { SUPPLIER_CATEGORIES } from "../src/utils/suppliers.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

// C2b "Forms and wording". The real-browser checks are in c2bFormsWordingEdge.test.js.

const all = (tree, match) => [...walk(tree)].filter((node) => node.props && match(node));
const source = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

async function spentMoney() {
  const { SpentMoney } = await loadJsx("src/pos/SupplierScreens.jsx");
  setLiveQuery(() => []);
  return render({ type: SpentMoney, props: { onBack() {}, onNavigate() {}, onSave: async () => {} } });
}

test("1: the Money spent amount box has no word in it and keeps its accessible name", async () => {
  const view = await spentMoney();
  const box = all(view.tree, (n) => n.props["data-field-box"] !== undefined)[0];
  assert.ok(!textOf(box).includes("Amount"), textOf(box));
  assert.ok(all(box, (n) => n.type === "input" && n.props["aria-label"] === "Amount, Ghana cedis").length === 1);
});

test("2: Refund is a Money spent category, after Utilities and before Other", async () => {
  assert.deepEqual(SUPPLIER_CATEGORIES, ["stock", "transport", "rent", "utilities", "refund", "other"]);
  const text = textOf((await spentMoney()).tree);
  assert.ok(text.includes("UtilitiesRefundOther"), text);
  assert.equal(t("transactions.category.refund"), "Refund");
});

test("3: no Town field and no town shown", () => {
  for (const path of ["src/pos/AddShop.jsx", "src/pos/ShopSwitcher.jsx", "src/pos/AccountSheet.jsx", "src/pos/PosComponents.jsx", "src/pos/StaffScreens.jsx", "src/sync/ownerShops.js"]) {
    assert.doesNotMatch(source(path), /shop\.town|shopTown|row\.town|shops\.town/, path);
  }
});

test("5: the Add a person card has the thin green border of the PIN card", () => {
  const card = source("src/pos/StaffPhone.jsx").match(/data-shared-sheet=\{sheet\.kind\} className="([^"]+)"/)?.[1] ?? "";
  assert.match(card, /border-2 border-primary(?![-\w])/);
  assert.doesNotMatch(card, /border-slate-900/);
});

test("6: the capped installment notice is amber, not red", () => {
  const line = source("src/pos/CreditScreens.jsx").split("\n").find((text) => text.includes("data-installment-capped="));
  assert.match(line, /\$\{AMBER_NOTICE\} \$\{AMBER_NOTICE_TEXT\}/);
  assert.doesNotMatch(line, /rose|status-red|status-error/);
});

test("8: an older backup has its own sentence; a newer one keeps the old one", () => {
  assert.equal(new BackupVersionError(BACKUP_FORMAT_VERSION - 1).older, true);
  assert.equal(new BackupVersionError(BACKUP_FORMAT_VERSION + 1).older, false);
  assert.equal(t("backup.olderVersion"), "This backup was made with an older version of StoreKeeper. Nothing on this phone was changed.");
});

async function editor(onSave, others = []) {
  const { default: SupplierEditor } = await loadJsx("src/pos/SupplierEditor.jsx");
  setLiveQuery(() => others);
  const closed = [];
  const view = render({ type: SupplierEditor, props: { supplier: { id: "s1", name: "Kofi Wholesale", phone: "0241234567" }, onClose: () => closed.push(true), onSave } });
  const inputs = () => all(view.tree, (n) => n.type === "input");
  const type = (index, value) => { inputs()[index].props.onChange({ target: { value } }); view.rerender(); };
  const submit = async () => { await all(view.tree, (n) => n.type === "form")[0].props.onSubmit({ preventDefault() {} }); await new Promise((resolve) => setTimeout(resolve, 0)); view.rerender(); };
  return { view, inputs, type, submit, closed };
}

test("4: Edit supplier is pre-filled and Save updates the same supplier", async () => {
  const saved = [];
  const form = await editor(async (details) => { saved.push(details); });
  assert.ok(textOf(form.view.tree).includes("Edit supplier"));
  assert.deepEqual(form.inputs().map((n) => n.props.value), ["Kofi Wholesale", "0241234567"]);
  form.type(0, "Kofi Traders");
  await form.submit();
  assert.deepEqual(saved, [{ supplierId: "s1", name: "Kofi Traders", phone: "0241234567" }]);
  assert.equal(form.closed.length, 1);
});

test("4: an empty name, a bad phone and another supplier’s name are not saved", async () => {
  const saved = [];
  const form = await editor(async (details) => { saved.push(details); }, [{ id: "s2", name: "Madam Ama" }]);
  form.type(0, "");
  await form.submit();
  assert.ok(textOf(form.view.tree).includes("Enter a name for the supplier."));
  form.type(0, "Kofi Wholesale");
  form.type(1, "12");
  await form.submit();
  form.type(1, "");
  form.type(0, "madam ama");
  await form.submit();
  assert.ok(textOf(form.view.tree).includes(t("duplicate.rename")));
  assert.deepEqual(saved, []);
});
