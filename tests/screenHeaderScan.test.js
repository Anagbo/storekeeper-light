import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { NOT_CONVERTED } from "./screenHeaderAllowList.js";

// rules_global.screen_hierarchy (20 Dec 2026), EVERY SCREEN: a header row, section heading or card title is drawn
// only by src/pos/ScreenHeader.jsx. The scan reads each top-level component of src/pos and src/App.jsx. One that
// draws its own (a PosBackButton, an h1 to h3, any text in the title weight), or that is a page or dialog with none
// of the shared parts, must be named in tests/screenHeaderAllowList.js until a roll-out batch converts it.
// PosBottomRow (Back beside the main button at the bottom) is not a header and is not looked at.
const SHARED_FILES = ["pos/ScreenHeader.jsx", "pos/PosComponents.jsx"];
const OWN = [
  [/<PosBackButton\b/, "its own Back button"],
  // A heading for a screen reader only (sr-only) is not a visible title.
  [/<h[1-3]\b(?![^>]*\bsr-only\b)/, "its own h1, h2 or h3"],
  [/\bfont-title\b/, "its own title text (font-title)"]
];
const FRAME = /<PosPage\b|<WideDialog\b|role="dialog"/;
const USES_SHARED = /<(?:ScreenHeader|SectionHeading|CardTitle|SheetHeader)\b/;
const TOP_LEVEL = /^(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function\s+|const\s+|class\s+)([A-Za-z]\w*)/gm;

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

/** The top-level parts of a file: [{ name, body }]. */
function parts(source) {
  const code = withoutComments(source);
  const starts = [...code.matchAll(TOP_LEVEL)];
  return starts.map((match, index) => ({ name: match[1], body: code.slice(match.index, starts[index + 1]?.index) }));
}

/** What each part of a file draws outside the shared parts: [{ name, problems }], only parts with a problem. */
export function ownHeadings(source) {
  // Only a component imported from ScreenHeader.jsx is the shared one: a local ScreenHeader is a screen's own.
  // "../" for a screen in a folder of src/pos (invoice/).
  const imported = source.match(/import \{([^}]*)\} from "\.\.?\/ScreenHeader\.jsx"/)?.[1] ?? "";
  const all = parts(source);
  // The Saved as credit block draws the shared header for the two screens that show it (it is scanned itself).
  const summary = /import SavedCreditSummary\b[^;]*from "\.\/SavedCreditSummary\.jsx"/.test(source);
  const shares = (part, seen = new Set()) => {
    if (seen.has(part.name)) return false;
    seen.add(part.name);
    if (imported && USES_SHARED.test(part.body)) return true;
    if (summary && /<SavedCreditSummary\b/.test(part.body)) return true;
    return all.some((other) => other !== part && new RegExp(`<${other.name}\\b`).test(part.body) && shares(other, seen));
  };
  return all.map((part) => {
    const problems = OWN.filter(([pattern]) => pattern.test(part.body)).map(([, what]) => what);
    if (!problems.length && FRAME.test(part.body) && !shares(part)) problems.push(BARE);
    return { name: part.name, problems };
  }).filter((part) => part.problems.length);
}

const src = new URL("../src/", import.meta.url);
const files = ["App.jsx", ...readdirSync(new URL("pos/", src), { recursive: true }).map((name) => `pos/${String(name).replaceAll("\\", "/")}`)]
  .filter((file) => file.endsWith(".jsx") && !SHARED_FILES.includes(file)).sort();
// A frame that is no screen, so it has no title to share. It still may not draw a heading of its own.
const NO_TITLE = [
  { key: "pos/DebtCollection.jsx CollectSplitPayment", reason: "the loading and error lines only; the screen is SplitPayment, with its own header" },
  { key: "pos/PosApp.jsx PosApp", reason: "the shell: the loading line, and the frame around a setup screen that has its own title" },
  { key: "pos/LateOverlay.jsx LateOverlay", reason: "the loading line only, until the file of what it shows is here; that has its own title" },
  { key: "pos/SellWithItems.jsx SellWithItems", reason: "no new text: the Sell tab root has no visible title, only a screen reader heading" },
  { key: "pos/DebtCollection.jsx CollectionSheetError", reason: "no new text: the Collect sheet's loading and not-found line has no title, only its Close button" },
  { key: "pos/OwnerLock.jsx LockSheet", reason: "the frame only (phone sheet or wide dialog); each lock sheet draws its own SheetHeader inside it" },
  // Owner decision 20 Dec (batch 4 report): the person page has no title, so there is no header to share. Its Back stays
  // the 48px arrow alone on its own row; "allow" names the one own part it may keep.
  { key: "pos/DebtCollection.jsx DebtorDetail", allow: ["its own Back button"], reason: "no new text: the person page has no title; its Back is the 48px arrow alone on its own row" },
  { key: "pos/IphoneHint.jsx IphoneHint", allow: ["its own title text (font-title)"], reason: "no title: the bold first sentence of the hint on Sign in (owner, returns run 5)" }
];
const BARE = "a page or dialog with none of the shared parts";
const found = files.flatMap((file) => ownHeadings(readFileSync(new URL(file, src), "utf8")).map((part) => ({ ...part, key: `${file} ${part.name}` })))
  .filter((part) => {
    const exempt = NO_TITLE.find(({ key }) => key === part.key);
    return !(exempt && part.problems.every((problem) => problem === BARE || exempt.allow?.includes(problem)));
  });
const listed = new Set(NOT_CONVERTED.map((entry) => `${entry.file} ${entry.name}`));

test("every screen uses the shared ScreenHeader, SectionHeading and CardTitle, or is on the allow-list", () => {
  const problems = found.filter((part) => !listed.has(part.key)).map((part) => `${part.key}: ${part.problems.join(", ")}`);
  assert.deepEqual(problems, [], "use src/pos/ScreenHeader.jsx");
});

test("the allow-list is empty: the roll-out is finished, so no screen can drift back", () => {
  assert.deepEqual(NOT_CONVERTED.map((entry) => `${entry.file} ${entry.name}`), [], "no entry at all; use the shared parts");
});

test("the allow-list only names files that exist", () => {
  assert.deepEqual(NOT_CONVERTED.filter(({ file }) => !existsSync(new URL(file, src))).map(({ file }) => file), []);
});

test("the allow-list only names screens still to convert: a converted one is taken off", () => {
  const left = new Set(found.map((part) => part.key));
  assert.deepEqual([...listed].filter((key) => !left.has(key)), []);
  assert.equal(listed.size, NOT_CONVERTED.length, "each screen once");
});

test("each allow-list line has a header kind and a batch number", () => {
  const kinds = ["tab", "inner", "result", "sheet", "block", "setup", "signin", "wide"];
  for (const { file, name, kind, batch } of NOT_CONVERTED) {
    assert.ok(kinds.includes(kind), `${file} ${name}: kind ${kind}`);
    assert.ok(Number.isInteger(batch) && batch >= 1, `${file} ${name}: batch ${batch}`);
  }
});

test("My money is converted: not found by the scan and not on the allow-list", () => {
  for (const file of ["pos/MyMoney.jsx", "pos/MyMoneyBreakdowns.jsx"]) {
    assert.ok(files.includes(file), file);
    assert.equal([...listed, ...found.map((part) => part.key)].some((key) => key.startsWith(`${file} `)), false, file);
  }
});

test("the scan sees an own Back, heading, title text, a bare page and a local ScreenHeader; not the shared parts or a comment", () => {
  const names = (source) => ownHeadings(source).map((part) => part.name);
  const shared = `import { ScreenHeader } from "./ScreenHeader.jsx";\n`;
  assert.deepEqual(names(`export default function A() {\n return <PosPage><PosBackButton /></PosPage>;\n}`), ["A"]);
  assert.deepEqual(names(`${shared}function B() {\n return <PosPage><ScreenHeader title="x" /><h2>Own</h2></PosPage>;\n}`), ["B"]);
  assert.deepEqual(names(`const TITLE = "text-xl font-title";`), ["TITLE"]);
  assert.deepEqual(names(`export function C() {\n return <PosPage>Hello</PosPage>;\n}`), ["C"]);
  assert.deepEqual(names(`function ScreenHeader() {\n return <h1>x</h1>;\n}\nfunction D() {\n return <PosPage><ScreenHeader /></PosPage>;\n}`), ["ScreenHeader", "D"]);
  assert.deepEqual(names(`import SavedCreditSummary from "./SavedCreditSummary.jsx";\nfunction F() {\n return <PosPage><SavedCreditSummary /></PosPage>;\n}`), []);
  assert.deepEqual(names(`function G() {\n return <PosPage><SavedCreditSummary /></PosPage>;\n}`), ["G"]);
  assert.deepEqual(names(`${shared}function Top() {\n return <ScreenHeader title="x" />;\n}\nfunction E() {\n // <h1>\n return <PosPage><Top /></PosPage>;\n}`), []);
});
