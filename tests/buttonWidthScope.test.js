import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const sourceRoot = fileURLToPath(new URL("../src/", import.meta.url));

// Each entry identifies one cap or fixed-width equivalent and where it is allowed.
// sweep_30b point 33 (23 Dec 2026): the buttons of a wide dialog are as wide as the dialog, so no dialog is listed
// but the ones decided otherwise (sheet_no_back, the Signature amount dialog, 17's price level question).
const allowed = {
  "LeaveDraftDialog.jsx": [
    ["wideDialog && narrowOnWide", "w-60", "wide price level question of 17 and 34, both answers (28 Dec 2026)"]
  ],
  "LookRow.jsx": [
    ['wide ? "w-[208px]"', "w-[208px]", "wide Settings Colours and Excel look dropdowns and their My plan (beside the hint, wide_v2)"]
  ],
  "ConnectNotice.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home connect notice"]
  ],
  "CorrectDelivery.jsx": [
    ["<MoneyField label=", "w-[184px]", "Correct this delivery cost field, not a button"]
  ],
  "ItemDeliveries.jsx": [
    ["data-correct-delivery=", "max-w-[200px]", "wide Deliveries card Correct"]
  ],
  "ItemScreens.jsx": [
    ['wide && !dialog ? "max-w-[240px] self-end"', "max-w-[240px]", "wide starter list footer, the page only (sweep_30b point 33)"],
    ["choose(\"new\")", "max-w-60", "wide Items header New item"]
  ],
  "LocalRecordsNote.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home local-records notice"]
  ],
  "MyMoney.jsx": [
    ["t(link)}: ${t(label)}", "w-40", "wide My money See who and See list, beside the amount (wide_v2 F)"],
    // The shop dropdown is 320px since sweep_30b point U13 (24 Dec 2026), so it is no longer in this range.
    ['w("w-full max-w-[240px]", "w-full")', "max-w-[240px]", "wide My money Add costs"]
  ],
  "NewVersionMessage.jsx": [
    ['wide ? "max-w-60 shrink-0"', "max-w-60", "wide Home Update now, beside A new version is ready (30 Dec 2026)"],
    ['wide ? "max-w-60" : "min-w-0 flex-1"', "max-w-60", "wide Home Update now in the row that stays in view (new_version_message point 5, 1 Jan 2027)"]
  ],
  "PartyCard.jsx": [
    ['wide ? "h-12 w-40 shrink-0"', "w-40", "wide Home Collect-first row"],
    ['cardWide ? "h-[52px] w-48 shrink-0"', "w-48", "wide supplier card Pay"]
  ],
  // Upload items (screen 95, 29 Dec 2026): every button of its wide layout is 240px. Show more and Show less of Sell are
  // no longer listed: they share the pinned foot under the tiles.
  "UploadItems.jsx": [
    ["const buttonWidth = (wide)", "w-60", "wide Upload items Download example file, Tick all changes and Download rows left out"],
    ["disabled={reading} onClick={onChoose}", "w-60", "wide Upload items Choose file"],
    ["data-upload-save=", "w-60", "wide Upload items Save"],
    ["const another =", "w-60", "wide Upload items Choose another file"],
    ["onClick={onDone}", "w-60", "wide Upload items Done"]
  ],
  // Price levels (28 Dec 2026): the two actions of the right pane of the wide dialog are 160 to 240px (Add price level
  // is as wide as the list above it, PL-7); Remove and New person of the wide Sell dialog too.
  "PriceLevelScreens.jsx": [
    ["data-price-level-save=", "max-w-44", "wide Price levels Save"],
    ["w-full min-w-40 max-w-44", "max-w-44", "wide Price levels Archive"]
  ],
  "CustomerPicker.jsx": [
    ["<AddButton onClick={onNew}", "max-w-60", "wide Sell customer dialog New person"]
  ],
  "CustomerSheet.jsx": [
    ['wide ? "min-w-40 max-w-60', "max-w-60", "wide Sell customer dialog Edit contact"],
    ['wide ? "min-w-40 max-w-60', "max-w-60", "wide Sell customer dialog Remove"]
  ],
  // Customers (screen 94, 28 Dec 2026): both actions are 160 to 240px on wide.
  "CustomersScreen.jsx": [
    ['wide ? "min-w-40 max-w-60', "max-w-60", "wide Customers See details"]
  ],
  "CustomerContactEditor.jsx": [
    ['row ? "w-auto! min-w-40 max-w-60', "max-w-60", "wide Customers Save contact"]
  ],
  "SettingsScreens.jsx": [
    ["const accountButtonWidth = wide ?", "max-w-60", "wide Settings account actions"]
  ],
  "SignatureAmountRow.jsx": [
    ["data-signature-amount-save=", "max-w-60", "Save of the wide Signature amount dialog (160 to 240px, as asked for it on 26 Dec 2026)"]
  ],
  "ReturnsRows.jsx": [
    ["data-returns-days-save=", "max-w-60", "Save of the wide Days to allow returns dialog (2.5.0), as that of Signature amount"]
  ],
  "LimitedList.jsx": [
    // sweep_30b point 43: one shared size (listButtonSize), the same 240px.
    ["export const listButtonSize =", "max-w-[240px]", "wide Show more and Show less of every limited list"]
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
    ['open("AddViewer")', "max-w-[240px]", "wide Staff and devices: Add owner (view only)"],
    ["data-staff-move=", "max-w-[240px]", "wide staff detail move action"],
    ["data-staff-reset=", "max-w-[240px]", "wide staff detail Reset PIN action"],
    ["data-staff-remove=", "max-w-[240px]", "wide staff detail remove action"]
  ],
  "StockNotice.jsx": [
    ['wide ? "min-w-[200px] max-w-60"', "max-w-60", "wide Home stock notice"]
  ],
  "TodaysTransactions.jsx": [
    ['rail ? "w-full min-w-0" : "w-40"', "w-40", "sidebar Today’s transactions date action"]
  ],
  "ShopChoice.jsx": [
    ['layout.wide ? "w-60 shrink-0"', "w-60", "wide shop dropdown in the title row, for the owner who may only look (view_only_owner)"]
  ],
  "ViewerMember.jsx": [
    ["data-viewer-add=", "max-w-[240px]", "wide Add owner (view only)"],
    ["const button = wide", "max-w-[240px]", "wide Reset PIN and Remove of an owner who may only look"]
  ],
  "ViewerLost.jsx": [
    ["layout.wide ? \"mt-3 flex justify-center", "w-56", "wide Contact support and Sign in when an owner who may only look was removed (92)"]
  ],
  "viewerChoice.jsx": [
    ['wide ? "w-60 shrink-0"', "w-60", "wide shop dropdown on Home and Undone and changed of the owner who may only look (view_only_owner)"]
  ],
  "TransactionTable.jsx": [
    ["personColumn && <col", "width: 160", "Person table column"]
  ],
  // rules_global.invoice BUTTON WIDTH (25 Dec 2026): full width on the phone, at most 240px on wide.
  "invoice/InvoiceButton.jsx": [
    ['fullWidth ? "" : "max-w-60"', "max-w-60", "wide Invoice of a credit sale"]
  ],
  "invoice/InvoiceSheet.jsx": [
    ["data-invoice-share=", "max-w-60", "the button of the Invoice sheet (rules_global.invoice)"]
  ],
  "invoice/ReceiptSheet.jsx": [
    ["data-receipt-share=", "max-w-60", "the button of the Receipt sheet, as the Invoice sheet's (rules_global.pdf_receipt)"]
  ],
  "WideDialog.jsx": [
    ["justify-end *:max-w-60", "max-w-60", "the main button of a form dialog with an X on wide (sheet_no_back)"]
  ],
  // Loading that ends (27 Dec 2026): a standalone action in wide page content (button_width_scope C).
  "../App.jsx": [
    ['className="w-full md:max-w-60"', "max-w-60", "wide Try again of an app file that did not arrive"]
  ],
  "PosErrorBoundary.jsx": [
    ['className="flex w-full flex-col gap-3 md:max-w-60"', "max-w-60", "wide Try again and Go back of a screen file that did not arrive"]
  ],
  "TimedLoading.jsx": [
    ['className="w-full md:max-w-60"', "max-w-60", "wide Try again of a loading line that ran out of time"]
  ],
  // wide_v2 B, C: the one size of the main button of every form lives here (PosActionBar), not on the screens.
  "../styles.css": [
    ["min-width: 240px;", "width: 240px", "the main button of the shared wide action bar"],
    ["min-width: 160px;", "width: 160px", "Save beside Delete item and Cancel on wide Edit item, at least (items_page)"],
    ["max-width: 240px;", "max-width: 240px", "Save beside Delete item and Cancel on wide Edit item, at most (items_page)"]
  ]
};

const keyOf = (file) => file.startsWith("pos/") ? file.slice(4) : `../${file}`;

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
  return caps;
}

test("160–240px caps and fixed widths appear only in the listed places", () => {
  const expected = Object.entries(allowed).flatMap(([file, entries]) =>
    entries.map(([, cap, place]) => `${file} — ${place}: ${cap}`)).sort();
  const actual = sourceFiles(sourceRoot).flatMap((path) => {
    const file = relative(sourceRoot, path).replaceAll("\\", "/");
    const places = (allowed[keyOf(file)] ?? [])
      .map(([snippet, cap, place]) => ({ snippet, cap, place, seen: false }));
    return readFileSync(path, "utf8").split(/\r?\n/).flatMap((line, index) => widthCaps(line).map((cap) => {
      const expectedPlace = places.find((entry) => !entry.seen && entry.cap === cap && line.includes(entry.snippet));
      if (!expectedPlace) return `${file}:${index + 1} — unexpected: ${cap}`;
      expectedPlace.seen = true;
      return `${keyOf(file)} — ${expectedPlace.place}: ${cap}`;
    }));
  }).sort();
  assert.deepEqual(actual, expected);
});
