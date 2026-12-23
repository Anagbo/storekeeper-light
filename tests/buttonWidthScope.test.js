import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

// Each entry identifies one cap or fixed-width equivalent and where it is allowed.
const allowed = {
  "AccessLost.jsx": [
    ["const buttonSize = wide ?", "max-w-60", "wide access-lost actions"]
  ],
  "BackupRestore.jsx": [
    ["pane ? PANE_BUTTON", "PANE_BUTTON", "wide backup Settings pane actions"]
  ],
  "LookRow.jsx": [
    ['wide ? "w-full max-w-[240px]"', "max-w-[240px]", "wide Settings Colours and Excel look dropdowns and their My plan"]
  ],
  "ConnectNotice.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home connect notice"]
  ],
  "CorrectDelivery.jsx": [
    ["<MoneyField label=", "w-[184px]", "Correct this delivery cost field, not a button"],
    ['staff.cancel")', "max-w-[240px]", "wide Correct this delivery dialog Cancel"]
  ],
  "CustomerRecordView.jsx": [
    ['taskColumn ? "w-60 self-center"', "w-60", "wide customer record exit action"]
  ],
  "Home.jsx": [
    ['wide ? "max-w-60 rounded-2xl', "max-w-60", "wide Home Sell"],
    ['wide ? "max-w-60" : ""', "max-w-60", "wide Home Money spent"]
  ],
  "ItemDeliveries.jsx": [
    ["data-correct-delivery=", "max-w-[200px]", "wide Deliveries card Correct"]
  ],
  "ItemScreens.jsx": [
    ["data-delete-item=", "max-w-[240px]", "wide Items detail pane Delete item"],
    ["@[440px]:min-w-[160px]", "max-w-[240px]", "wide Items detail pane Save"],
    ['wide ? "max-w-[240px] self-end"', "max-w-[240px]", "wide starter list footer"],
    ["choose(\"new\")", "max-w-60", "wide Items header New item"],
    ["data-new-item=", "max-w-60", "wide My items New item under the header (screen_hierarchy g)"]
  ],
  "LocalRecordsNote.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home local-records notice"]
  ],
  "MoMoSettings.jsx": [
    ['pane ? "max-w-[240px]"', "max-w-[240px]", "wide Settings MoMo payments pane"]
  ],
  "MyMoney.jsx": [
    ['w("w-full max-w-[240px]", "w-full")', "max-w-[240px]", "wide My money Add costs"],
    ['wide ? "w-[240px] shrink-0"', "w-[240px]", "wide My money shop dropdown (money_controls)"],
    ['wide ? "w-[240px] shrink-0"', "max-w-[240px]", "rail My money shop dropdown (money_controls)"]
  ],
  "MyMoneyDates.jsx": [
    ['wide ? "max-w-[240px]"', "max-w-[240px]", "wide Other dates dialog"]
  ],
  "NotSent.jsx": [
    ['mode === "phone" ? "w-full"', "max-w-[240px]", "wide Not sent actions"],
    ["const buttonWidth = useButtonWidth()", "useButtonWidth", "Not sent wide cards"],
    ["const buttonWidth = useButtonWidth()", "useButtonWidth", "Not sent wide empty state"]
  ],
  "OwedScreens.jsx": [
    // owed_redesign (20 Dec 2026): the summary skeletons went with the summary card moving to the top; Add debt
    // sits inside the summary card, the card's width on the phone, 240px at most on wide.
    ["onClick={openAddDebt}", "max-w-[240px]", "wide Owed Add debt in the summary card (owed_redesign 1)"]
  ],
  "OwnerLock.jsx": [
    ['staff.cancel")', "max-w-[240px]", "wide owner lock dialogs Cancel"]
  ],
  "PartyCard.jsx": [
    ['wide ? "h-12 w-40 shrink-0"', "w-40", "wide Home Collect-first row"],
    ['cardWide ? "h-[52px] w-48 shrink-0"', "w-48", "wide supplier card Pay"]
  ],
  "PlanScreens.jsx": [
    ["className={PANE_BUTTON}", "PANE_BUTTON", "wide plan Settings pane Pay now"]
  ],
  "ProfitDetails.jsx": [
    ['wide ? "max-w-[240px] self-start"', "max-w-[240px]", "wide Profit details dialog"]
  ],
  "SellItemsParts.jsx": [
    ["data-sell-tiles-toggle=", "max-w-[240px]", "wide Sell Show more and Show less"]
  ],
  "SellerPinOwnerSets.jsx": [
    ['staff.cancel")', "max-w-[240px]", "wide owner Seller PIN dialog Cancel"],
    ["data-seller-pin-remove=", "max-w-[240px]", "wide owner Seller PIN dialog Remove"]
  ],
  "SettingsPane.jsx": [
    ["export const PANE_BUTTON", "max-w-[240px]", "wide plan and backup Settings panes"]
  ],
  "SettingsScreens.jsx": [
    ["const accountButtonWidth = wide ?", "max-w-60", "wide Settings account actions"],
    ["max-w-[240px] shrink-0 items-center justify-center self-start", "max-w-[240px]", "wide Settings Shop Save (settings_spacing)"]
  ],
  "LimitedList.jsx": [
    ["const size =", "max-w-[240px]", "wide Show more and Show less of every limited list"]
  ],
  "DebtCollection.jsx": [
    ["data-collect-main=", "max-w-[240px]", "wide Collect sheet Received, centred (owed_redesign)"]
  ],
  "SetupScreens.jsx": [
    ["const ITEM_DIALOG_BUTTON", "max-w-[240px]", "wide price and quantity dialogs over Sell with items"],
    ["dialog ? ITEM_DIALOG_BUTTON", "ITEM_DIALOG_BUTTON", "price dialog Save price"],
    ["dialog ? ITEM_DIALOG_BUTTON", "ITEM_DIALOG_BUTTON", "quantity dialog Add"]
  ],
  "StaffPhone.jsx": [
    ['onNavigate("SignIn")', "max-w-[240px]", "wide Phone sign-in action"],
    ["setAttempt((count) => count + 1)", "max-w-[240px]", "wide Phone retry action"],
    ["data-seller-add-open=", "max-w-[240px]", "wide Phone add salesperson action"],
    ["data-phone-remove-zone=", "max-w-[240px]", "wide Phone remove action"]
  ],
  "SupplierScreens.jsx": [
    ["data-empty-stock-arrived=", "max-w-[240px]", "wide You owe suppliers empty state, Stock arrived"]
  ],
  "StaffScreens.jsx": [
    ["data-server-try-again=", "max-w-[240px]", "wide staff or phone unreachability retry"],
    ["data-staff-sign-in=", "max-w-[240px]", "wide Staff and devices sign-in action"],
    ["setAttempt((count) => count + 1)", "max-w-[240px]", "wide Staff and devices retry"],
    ['open("AddSalesperson")', "max-w-[240px]", "wide Staff and devices add action"],
    ["data-staff-move=", "max-w-[240px]", "wide staff detail move action"],
    ["data-staff-remove=", "max-w-[240px]", "wide staff detail remove action"]
  ],
  "StockNotice.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home stock notice"]
  ],
  "TodaysTransactions.jsx": [
    ['rail ? "w-full min-w-0" : "w-40"', "w-40", "sidebar Today’s transactions date action"]
  ],
  "TransactionTable.jsx": [
    ["personColumn && <col", "width: 160", "Person table column"]
  ]
};

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:[cm]?js|jsx|tsx?|css)$/.test(entry.name) ? [path] : [];
  });
}

function widthCaps(line) {
  const width = /(?<![\w-])(?:max-)?w-(?:\[(\d+(?:\.\d+)?)(px|rem)\]|(\d+(?:\.\d+)?)(?![\w.-]))|\b(?:maxWidth|maxInlineSize|(?:max-)?(?:width|inline-size)):\s*["']?(\d+(?:\.\d+)?)(px|rem)?\b/g;
  const caps = [...line.matchAll(width)].filter(([, length, unit, spacing, property, propertyUnit]) => {
    const pixels = spacing === undefined
      ? Number(length ?? property) * ((unit ?? propertyUnit) === "rem" ? 16 : 1)
      : Number(spacing) * 4;
    return pixels >= 160 && pixels <= 240;
  }).map(([token]) => token);
  const helper = /\b(PANE_BUTTON|ITEM_DIALOG_BUTTON|useButtonWidth)\b/g;
  for (const [name] of line.matchAll(helper)) {
    if (!line.trimStart().startsWith("import ") && !line.includes(`const ${name} =`)) caps.push(name);
  }
  return caps;
}

test("160–240px caps and fixed widths appear only in the listed places", () => {
  const expected = Object.entries(allowed).flatMap(([file, entries]) =>
    entries.map(([, cap, place]) => `pos/${file} — ${place}: ${cap}`)).sort();
  const actual = sourceFiles(sourceRoot).flatMap((path) => {
    const file = relative(sourceRoot, path).replaceAll("\\", "/");
    const places = (file.startsWith("pos/") ? allowed[file.slice(4)] ?? [] : [])
      .map(([snippet, cap, place]) => ({ snippet, cap, place, seen: false }));
    return readFileSync(path, "utf8").split(/\r?\n/).flatMap((line, index) => widthCaps(line).map((cap) => {
      const expectedPlace = places.find((entry) => !entry.seen && entry.cap === cap && line.includes(entry.snippet));
      if (!expectedPlace) return `${file}:${index + 1} — unexpected: ${cap}`;
      expectedPlace.seen = true;
      return `${file} — ${expectedPlace.place}: ${cap}`;
    }));
  }).sort();
  assert.deepEqual(actual, expected);
});
