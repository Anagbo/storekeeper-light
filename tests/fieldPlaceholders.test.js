import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { after, test } from "node:test";
import { db } from "../src/db/db.js";
import { createProduct } from "../src/db/products.js";
import { setPreference } from "../src/db/preferences.js";
import { resetBrowserBack } from "../src/pos/browserBack.js";
import { FIELD_TYPES, FREE_TEXT_HINTS, SEARCH_THINGS, fieldPlaceholder } from "../src/pos/fieldPlaceholder.js";
import { FIELD_EXEMPTIONS, PLACEHOLDER_EXCEPTIONS, SHARED_FIELD_FILES } from "../src/pos/fieldRules.js";
import { createRouteState } from "../src/pos/routes.js";
import { openPosApp } from "./helpers/posAppHarness.js";
import { setLiveQuery, walk } from "./helpers/renderJsx.js";

// UI polish 3, item 9: rules_global.field_placeholders. (a) fieldPlaceholder for every type, (b) no raw
// field outside the shared field components and the listed exemptions, (c) the main screens: every text
// field declares its type and shows that type's placeholder.

test("(a) fieldPlaceholder gives every type its placeholder, Ghana and Nigeria phones included", () => {
  const expected = {
    personName: "For example: Ama",
    supplierName: "For example: Kofi",
    shopName: "For example: Ama’s Provisions",
    itemName: "For example: Bread",
    money: "0.00",
    phone: "For example: 024 123 4567",
    phonePrefixed: "24 123 4567",
    recoveryCode: "XXXX-XXXX-XXXX",
    note: "Add a note (optional)",
    date: "Choose a date",
    quantity: "1",
    peopleSearch: "Find name or phone"
  };
  for (const [type, text] of Object.entries(expected)) assert.equal(fieldPlaceholder(type, { country: "GH" }), text, type);
  assert.equal(fieldPlaceholder("phone", { country: "NG" }), "For example: 0803 123 4567");
  assert.equal(fieldPlaceholder("phonePrefixed", { country: "NG" }), "803 123 4567");
  assert.equal(fieldPlaceholder("money", { country: "NG" }), "0.00");
  assert.equal(fieldPlaceholder("search", { thing: "item" }), "Find item");
  assert.equal(fieldPlaceholder("search", { thing: "supplier" }), "Find supplier");
  assert.equal(fieldPlaceholder("search", { thing: "starterItem" }), "Find starter item");
  // A people search is its own type, never "Find customer".
  assert.throws(() => fieldPlaceholder("search", { thing: "customer" }));
  for (const thing of SEARCH_THINGS) assert.match(fieldPlaceholder("search", { thing }), /^Find \S/);
  for (const hint of FREE_TEXT_HINTS) assert.ok(fieldPlaceholder("freeText", { hint }).length > 0, hint);
  for (const type of FIELD_TYPES) {
    const options = { thing: "item", hint: FREE_TEXT_HINTS[0] };
    assert.ok(fieldPlaceholder(type, options).trim().length > 0, `${type} has a placeholder`);
    assert.doesNotMatch(fieldPlaceholder(type, options), /^e\.g\./, `${type}: plain wording, never e.g.`);
  }
  assert.throws(() => fieldPlaceholder("colour"));
  assert.throws(() => fieldPlaceholder("search", { thing: "planet" }));
  assert.throws(() => fieldPlaceholder("freeText", {}));
});

// (b) Like the date-format scan: a raw <input>, <textarea> or <select> outside the shared field files
// must start with data-field-exempt="<kind>", a kind from the one exemption list.
function sourceFiles(dir) {
  return readdirSync(new URL(`../${dir}/`, import.meta.url), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(jsx|js)$/.test(entry.name) ? [path] : [];
  });
}

test("(b) no raw input, textarea or select outside the shared field components and the exemptions", () => {
  const problems = [];
  for (const path of sourceFiles("src")) {
    if (SHARED_FIELD_FILES.includes(path)) continue;
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    // Only JSX elements: "<input" followed by whitespace (not a comment's "<input>").
    for (const match of source.matchAll(/<(input|textarea|select)\s+([^\s>]+)/g)) {
      const exempt = /^data-field-exempt="([^"]+)"$/.exec(match[2]);
      if (!exempt || !Object.hasOwn(FIELD_EXEMPTIONS, exempt[1])) {
        const line = source.slice(0, match.index).split("\n").length;
        problems.push(`${path}:${line} <${match[1]} ${match[2]}`);
      }
    }
  }
  assert.deepEqual(problems, [], "use a shared field component (src/pos/fields.jsx) or an exemption in src/pos/fieldRules.js");
});

test("(b) a search that finds people by name or phone uses the peopleSearch type, never a search thing", () => {
  const problems = [];
  for (const path of sourceFiles("src")) {
    const source = readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
    if (/thing="(customer|person|people)"/.test(source)) problems.push(path);
  }
  assert.deepEqual(problems, []);
  const field = readFileSync(new URL("../src/pos/SearchField.jsx", import.meta.url), "utf8");
  assert.match(field, /<PeopleSearchInput\b/);
});

// (c) The main screens through the real PosApp.
let liveResults = new Map();
setLiveQuery((deps, query) => {
  const key = `${String(query)}|${JSON.stringify(deps)}`;
  if (!liveResults.has(key)) {
    liveResults.set(key, undefined);
    Promise.resolve().then(query).then((value) => liveResults.set(key, value), () => liveResults.set(key, null));
  }
  return liveResults.get(key);
});
globalThis.HTMLElement ??= class {};

after(async () => {
  db.close();
  await db.delete();
});

const EXEMPT_TYPES = new Set(["checkbox", "radio", "file", "hidden"]);

function textFields(tree) {
  return [...walk(tree)].filter((node) => (node.type === "input" || node.type === "textarea")
    && !EXEMPT_TYPES.has(node.props?.type)
    && node.props?.["data-field-exempt"] === undefined);
}

test("(c) the main screens: every text field declares its type and shows that type's placeholder", async () => {
  resetBrowserBack();
  await setPreference("posSetupCompleted", true);
  const bread = await createProduct({ name: "Bread", pricePesewas: 500 });
  const screens = [
    ["SignIn"], ["ConnectShop"], ["ForgotPin"], ["ChoosePin", { phone: "0244123456" }],
    ["EditItem", { itemId: bread.id }], ["NewItem"], ["MyItems"], ["SpentMoney"], ["StockOnCredit"],
    ["WhoOwesYou"], ["PeopleWhoOweYou"], ["SellWithItems"], ["ManualDebtAmount", { customerName: "Ama" }],
    ["NewPerson"], ["SettingsProfitTools"]
  ];
  const seen = new Map();
  for (const width of [undefined, 1280]) {
    const app = await openPosApp(width ? { width } : {});
    try {
      for (const [route, params = {}] of screens) {
        liveResults = new Map();
        app.view.instances.get("root>PosApp").hooks[0].value = createRouteState(route, params);
        await app.settle();
        for (const field of textFields(app.view.tree)) {
          const where = `${width ?? "phone"} ${route} ${field.props.id ?? field.props["aria-label"] ?? field.props.placeholder}`;
          const type = field.props["data-field-type"];
          assert.ok(FIELD_TYPES.includes(type), `${where}: declares its type (${type})`);
          const placeholder = field.props.placeholder;
          if (field.props["data-pin-box"] === undefined) {
            // A listed exception with no text (textKey null, fieldRules.js; Settings 47's Shop address) has none.
            const noText = PLACEHOLDER_EXCEPTIONS[field.props["data-placeholder-exception"]]?.textKey === null;
            if (!noText) assert.ok(typeof placeholder === "string" && placeholder.trim(), `${where}: a placeholder`);
            // A field may declare a listed exception (PLACEHOLDER_EXCEPTIONS, fieldRules.js; Settings 47's Shop
            // name while no name was saved); fieldPlaceholder refuses one that is not listed for its type.
            assert.equal(placeholder, fieldPlaceholder(type, { thing: field.props["data-field-thing"], hint: field.props["data-field-hint"], exception: field.props["data-placeholder-exception"] }), `${where}: the ${type} placeholder`);
          }
          seen.set(route, [...(seen.get(route) ?? []), type]);
        }
      }
    } finally {
      app.restoreConsole();
    }
  }
  // The sweep reached the fields it is about (not an empty pass).
  for (const route of ["SignIn", "ConnectShop", "ForgotPin", "EditItem", "NewItem", "SpentMoney", "WhoOwesYou", "PeopleWhoOweYou", "ManualDebtAmount", "NewPerson", "SettingsProfitTools"]) {
    assert.ok(seen.get(route)?.length, `${route}: fields were checked`);
  }
  assert.ok(seen.get("NewItem").includes("money") && seen.get("NewItem").includes("itemName"));
  assert.ok(seen.get("ConnectShop").includes("phonePrefixed") && seen.get("ConnectShop").includes("personName"));
  assert.ok(seen.get("ForgotPin").includes("recoveryCode"));
  assert.ok(seen.get("WhoOwesYou").includes("peopleSearch") && seen.get("PeopleWhoOweYou").includes("peopleSearch"));
});
