import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";

// rules_global.owner_lock point 9: the lock closes what can() and useCan() decide. A screen that shows owner
// data because useIsOwner() says owner would stay open on a locked phone, so every use of who the person IS
// outside src/sync and src/db is reviewed here, with the reason it shows no owner data (or which run hides it).
// A new use fails this test: ask can("...") instead, or add it here with its reason.
// The owner who may only look (viewer, rules_global.view_only_owner) is asked for in the same way.
const ASKS_WHO = /\b(?:useIsOwner|isOwner|isOwnerSession|isOwnerAccount|isSalespersonAccount|isListedOwner|useIsViewer|useViewerStage|isViewer|isViewerSession|isViewerAccount|isListedViewer|currentRole|roleInShop)\s*\(|\.role\b/;
// In a file that asks useIsOwner() or isOwner(), every line that uses the answer is reviewed too.
const KEEPS_ANSWER = /\b(?:useIsOwner|isOwner)\s*\(/;
const USES_ANSWER = /\bowner\b/;

const ALLOWED = [
  ["hooks/useResendProgress.js", "const owner = useIsOwner();", "whose phone sends the old records again"],
  ["hooks/useResendProgress.js", "owner && shopId ?", "a count of records being sent, no amounts"],
  ["hooks/useResendProgress.js", "), [owner, shopId], null);", "the same count"],
  ["hooks/useResendProgress.js", "const current = owner &&", "the same count"],
  ["pos/AccountSheet.jsx", "const owner = useIsOwner();", "the name and role line of the account sheet"],
  ["pos/AccountSheet.jsx", "accountName(auth, owner, locked)", "the account's name; locked, never the number (point 4)"],
  ["pos/AccountSheet.jsx", "<AccountRole owner={owner} locked={locked} />", "the role word; locked, the marker Locked (point 4)"],
  ["pos/LookRow.jsx", "const owner = useIsOwner();", "the shop's colours and the look of its Excel files, no figures; drawn only after Settings' change_shop_settings check, which a locked phone fails"],
  ["pos/LookRow.jsx", "if (!owner || !answered ||", "the same; choosing also asks can(\"choose_palette\") or can(\"choose_export_look\")"],
  ["pos/LocalRecordsNote.jsx", "const owner = useIsOwner();", "a note for a salesperson only"],
  ["pos/LocalRecordsNote.jsx", "if (owner || !note) return null;", "an owner sees nothing"],
  ["pos/MenuAccount.jsx", "export function accountName(auth, owner, locked)", "the account's name"],
  ["pos/MenuAccount.jsx", "return displayName(auth.name ?? \"\") || (owner && !locked && auth.phone", "the number without a name: never while locked (point 4)"],
  ["pos/MenuAccount.jsx", "const owner = useIsOwner();", "the name and role line of the Menu"],
  ["pos/MenuAccount.jsx", "const name = accountName(auth, owner, locked);", "the account's name; locked, never the number (point 4)"],
  ["pos/MenuAccount.jsx", "export function AccountRole({ owner, locked", "the role word; locked, the marker Locked (point 4)"],
  ["pos/MenuAccount.jsx", "if (!owner) return t(\"menu.roleSalesperson\");", "the role word of a salesperson"],
  ["pos/MenuAccount.jsx", "const railMark = rail && owner && locked;", "where the marker Locked shows on the rail"],
  ["pos/MenuAccount.jsx", "<AccountRole owner={owner} locked={locked} stacked={rail} />", "the role word; locked, the marker Locked (point 4)"],
  ["pos/PosApp.jsx", "isOwnerSession() && (route ===", "asks for a sync on My money and Staff, routes the lock closes"],
  ["pos/PosApp.jsx", "owner={routeState.params.owner}", "not a role: the owner named on Reconnect (93)"],
  ["pos/PosComponents.jsx", "const owner = useIsOwner();", "the account button and the sidebar's shop block"],
  ["pos/PosComponents.jsx", "accountName(auth, owner, locked)", "the account button's name; locked, never the number (point 4)"],
  ["pos/PosComponents.jsx", "const sellerName = owner ? \"\"", "a salesperson's name under the shop name"],
  ["pos/PosComponents.jsx", "{owner", "the date, or the salesperson's name, under the shop name"],
  ["pos/SettingsScreens.jsx", "const owner = useIsOwner();", "the account rows, and rows below the change_shop_settings check"],
  ["pos/SettingsScreens.jsx", "const signedInAs = owner && locked && !auth.name ?", "the account's name; locked without a name, the role, never the number (point 4)"],
  ["pos/SettingsScreens.jsx", "{owner && !locked && auth.name && auth.phone &&", "the owner's phone number: not while locked (point 4)"],
  ["pos/SettingsScreens.jsx", "{owner && !asking && (", "New recovery code (asks the account PIN): its row is not drawn while locked (point 4)"],
  ["pos/SettingsScreens.jsx", "&& (!owner || (requireItems &&", "which answers the page waits for before it draws its rows (sweep_30b point 25); shows nothing itself"],
  ["pos/SettingsScreens.jsx", "const requireItemsRow = owner && requireItems && (", "drawn only after the screen's change_shop_settings check"],
  ["pos/SettingsScreens.jsx", "seesProfit || owner", "drawn only after the screen's change_shop_settings check"],
  ["pos/SettingsScreens.jsx", "{owner && <SignatureAmountRow", "a shop setting for the owner, no figures of the books; drawn only after the screen's change_shop_settings check, which a locked phone fails"],
  ["pos/SettingsScreens.jsx", "{owner && <ReturnsRows", "two shop settings for the owner (returns, 2.5.0), no figures of the books; drawn only after the screen's change_shop_settings check, which a locked phone fails"],
  ["pos/TodaysTransactions.jsx", "const owner = isOwner();", "refreshing the staff names, and which sales are the person's own"],
  ["pos/TodaysTransactions.jsx", "refreshStaffNamesIfDue({ owner, online })", "names for the Sold by tags"],
  ["pos/TodaysTransactions.jsx", "}, [owner, online]);", "the same"],
  ["pos/TodaysTransactions.jsx", "owner ? [meta?.localOwnerActorId]", "which sales are the person's own (Mine, Sold by)"],
  ["pos/TodaysTransactions.jsx", "owner,", "the Sold by tags"],
  ["pos/combinedMoney.js", "const session = isOwnerSession(auth)", "whose shops; can(\"manage_shops\") decides whether they show"],
  ["pos/sellOpening.js", "shop.requireItems === true && (isLocked() || !isOwner())", "where Sell opens for a person who must add items, as useRequireItems.js: a locked phone follows the salesperson rule (point 4)"],
  ["pos/setupChecklist.js", "const owner = useIsOwner();", "the owner's setup card (rules_global.setup_checklist): what is left to set up, no figures; never while locked"],
  ["pos/setupChecklist.js", "const asks = owner && !locked && Boolean(shopId);", "the same: a locked phone does not even read the facts"],
  ["pos/setupChecklist.js", "refreshStaffNamesIfDue({ owner: true, online })", "the same, only while the card shows: is there a salesperson"],
  ["pos/staff.js", "!isListedOwner(person)", "a person on the staff list, not the one using the phone"],
  ["pos/staffNames.js", "isListedViewer(person)", "a person on the staff list: the setup card does not count him as a salesperson"],
  ["pos/MenuAccount.jsx", "const viewer = useIsViewer();", "the role word Owner (view only)"],
  ["pos/SettingsScreens.jsx", "const viewer = useIsViewer();", "the account's line with the role word, never the number"],
  ["pos/ItemScreens.jsx", "if (useIsViewer()) return null;", "hides the salesperson's note that says to ask the owner"],
  ["pos/NotSent.jsx", "const viewer = useIsViewer();", "no Try again: his phone sends nothing, whatever his rights"],
  ["pos/PosApp.jsx", "const viewerStage = useViewerStage();", "his own Home instead of the shop's (its profit asks can(\"view_profit\")), his shop dropdown, waiting for his first shop, and a sync on My money, a route view_reports closes"],
  ["pos/ItemScreens.jsx", "const viewer = useIsViewer();", "the words of an empty Items: No items yet."],
  ["pos/MyMoney.jsx", "const viewer = useIsViewer();", "the name at the top left: All shops while he looks at all"],
  ["pos/SignInScreens.jsx", "if (isViewerSession()) return", "his sign-in waits for one shop only; shows nothing"],
  ["pos/SignInScreens.jsx", "const viewerHere = isViewerAccount(params);", "the words of 78, from the role in the server's reply"],
  ["pos/combinedMoney.js", "if (isViewer()) {", "whose shops; can(\"view_all_shops\") decides whether they show"],
  ["pos/combinedMoney.js", "export const showsProfit = (openRead) => isViewer() ||", "the shop's switch Show estimated profit hides nothing from him; every caller asks can(\"view_profit\") as well"],
  ["pos/myMoneyReport.js", "const showProfit = isViewer() ||", "the same; My money draws it only with can(\"view_profit\")"],
  ["pos/useLockRow.js", "connected === true && isOwnerSession(auth)", "who may lock: the Lock row itself, no owner data"],
  ["pos/useRequireItems.js", "const owner = useIsOwner();", "items required: a locked phone follows the salesperson rule (point 4)"],
  ["pos/useRequireItems.js", "return (locked || !owner) && required && hasItems;", "the same"]
];

function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.jsx?$/.test(entry.name) ? [path] : [];
  });
}

// The code lines of a source text, comments blanked (the line numbers stay).
function codeLines(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, "")).split(/\r?\n/)
    .map((line) => line.replace(/(^|\s)\/\/.*$/, "$1"));
}

// [line number, code] of every line that asks who the person is, or uses that answer.
function uses(source) {
  const lines = codeLines(source);
  const keeps = lines.some((line) => KEEPS_ANSWER.test(line));
  return lines.map((line, index) => [index + 1, line.trim()])
    .filter(([, line]) => !line.startsWith("import ") && (ASKS_WHO.test(line) || ((keeps || /\bowner=\{/.test(line)) && USES_ANSWER.test(line))));
}

test("no screen shows something because the person is the owner, except the reviewed uses", () => {
  const unused = new Set(ALLOWED);
  const problems = [];
  for (const path of sourceFiles("src")) {
    const name = relative("src", path).replaceAll("\\", "/");
    if (/^(?:sync|db)\//.test(name)) continue;
    for (const [number, line] of uses(readFileSync(path, "utf8"))) {
      // A very short text must be the whole line, or it would allow far more than was reviewed.
      const entry = ALLOWED.find(([file, text]) => file === name && (text.length < 10 ? line === text : line.includes(text)));
      if (entry) unused.delete(entry);
      else problems.push(`${name}:${number}: ${line.slice(0, 120)}`);
    }
  }
  assert.deepEqual(problems, []);
  assert.deepEqual([...unused], [], "an entry nothing uses any more: take it out");
  for (const [file, text, reason] of ALLOWED) assert.ok(reason, `${file}: ${text}`);
});

test("Settings: the rows reviewed as behind change_shop_settings are drawn after that check returns", () => {
  const source = readFileSync("src/pos/SettingsScreens.jsx", "utf8");
  const check = source.indexOf("if (!changesSettings) {");
  assert.ok(check > 0);
  for (const row of ["{requireItemsRow}", "seesProfit || owner", "<ColoursRow", "<ExcelLookRow", "<SignatureAmountRow", "<ReturnsRows"]) {
    assert.ok(source.indexOf(row) > check, row);
  }
});

test("the scan finds a screen that shows money by the role, and leaves a comment alone", () => {
  const found = (source) => uses(source).map(([number]) => number);
  assert.deepEqual(found("const owner = useIsOwner();\nreturn owner && <Profit />;"), [1, 2]);
  assert.deepEqual(found("const mine = useIsOwner();"), [1]);
  assert.deepEqual(found("if (getAuthState().role === \"owner\") show();"), [1]);
  assert.deepEqual(found("// useIsOwner() is for the owner\n/* isOwner()\n owner */\nconst sees = useCan(\"view_profit\");"), []);
});
