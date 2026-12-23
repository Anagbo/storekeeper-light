import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildApp, createSite } from "./helpers/builtApp.js";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

// The app font is the bundled Inter (src/styles.css: latin, currency and latin-ext). Real Edge: the font that
// actually draws the cedi sign ₵ (U+20B5, currency file) and the curly apostrophe ’ (U+2019, latin
// file) is Inter itself, a web font, never the machine's fallback; also for a real amount on Home.
// And in the production build: which of the three files a phone asks for, and that a price is as wide as it was.

const SEEDS = { home: `await setPreference("posSetupCompleted", true); await recordCashSale({ amountPesewas: 123456 });` };

// Marks a real Home amount, and adds two probes beside it that hold only ₵ or only ’ (same styles).
const MARK = `(() => {
  const owner = [...document.querySelectorAll("main *")].find((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.includes("₵")) && el.offsetParent);
  if (!owner) return false;
  owner.setAttribute("data-font-real", "");
  for (const [name, text] of [["cedi", "₵"], ["apostrophe", "’"]]) {
    const probe = document.createElement("span");
    probe.setAttribute("data-font-probe", name);
    probe.textContent = text;
    owner.parentElement.appendChild(probe);
  }
  return document.fonts.ready.then(() => true);
})()`;

test("Inter draws ₵ and ’ (not the fallback font)", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    await app.open("home", 390, 844);
    // Home is lazy-loaded ("Loading this screen…" first): poll until an amount with ₵ is drawn.
    assert.equal(await waitFor(() => app.evaluate(MARK), "a Home amount with ₵"), true, "a Home amount with ₵");
    await app.send("DOM.enable");
    await app.send("CSS.enable");
    const { root } = await app.send("DOM.getDocument", { depth: -1 });
    for (const selector of ["[data-font-probe=cedi]", "[data-font-probe=apostrophe]", "[data-font-real]"]) {
      const { nodeId } = await app.send("DOM.querySelector", { nodeId: root.nodeId, selector });
      const { fonts } = await app.send("CSS.getPlatformFontsForNode", { nodeId });
      assert.ok(fonts.length > 0, `${selector}: a font is used`);
      for (const font of fonts) {
        assert.match(font.familyName, /^Inter/, `${selector}: drawn by ${JSON.stringify(fonts)}`);
        assert.equal(font.isCustomFont, true, `${selector}: Inter is the bundled web font, not a local one`);
      }
    }
  });
});

// Read from the source: in Edge the last of two faces with the same sign is the one used, so a sign left in latin-ext too
// would only show when the order of the faces changes.
test("the currency signs are in the currency file's range and in no other", () => {
  const faces = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").match(/@font-face \{[^}]*\}/g);
  const ranges = Object.fromEntries(faces.map((face) => [/(inter-[a-z-]+)-wght/.exec(face)[1], /unicode-range: ([^;]+);/.exec(face)[1].split(", ")]));
  assert.deepEqual(Object.keys(ranges).sort(), ["inter-currency", "inter-latin", "inter-latin-ext"]);
  assert.deepEqual(ranges["inter-currency"], ["U+20A0-20AB", "U+20AD-20C4"]);
  const spans = (name) => ranges[name].map((range) => range.slice(2).split("-").map((code) => parseInt(code, 16))).map(([from, to = from]) => [from, to]);
  for (const name of ["inter-latin", "inter-latin-ext"]) {
    assert.deepEqual(spans(name).filter(([from, to]) => spans("inter-currency").some(([first, last]) => from <= last && to >= first)), [], name);
  }
});

const shopWith = (more) => `
  await openFreshShop();
  await createProduct({ name: "Rice", pricePesewas: 142600 });
  ${more}`;
const owedBy = (name) => shopWith(`await recordCreditSale({ name: "${name}", amountPesewas: 5000, now: Date.now() - 86400000 });`);
// The font files this page asked for (not the service worker, which keeps all three for offline).
const ASKED = `document.fonts.ready.then(() => performance.getEntriesByType("resource").map(({ name }) => /\\/(inter-[a-z-]+)-wght-normal[^/]*\\.woff2$/.exec(name)?.[1]).filter(Boolean).sort())`;
const PRICES = ["GH₵1,426.00", "GH₵0.50", "GH₵12,345,678.90"];

// Each price in each weight, as wide as the text is drawn: in the app's font, and in the files and ranges it had before.
const WIDTHS = `(async () => {
  const css = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).filter((rule) => rule.type === CSSRule.FONT_FACE_RULE);
  const fileOf = (name) => { const rule = css.find((one) => one.style.getPropertyValue("src").includes("/" + name + "-wght")); return { src: rule.style.getPropertyValue("src").replace(/url\\("?([^")]+)"?\\)/, (_, url) => 'url("' + new URL(url, location.origin + "/assets/").href + '")'), range: rule.style.getPropertyValue("unicode-range") }; };
  const latin = fileOf("inter-latin"), ext = fileOf("inter-latin-ext");
  for (const [{ src }, unicodeRange] of [[latin, latin.range], [ext, ext.range + ", U+20A0-20AB, U+20AD-20C0"]]) {
    const face = new FontFace("Inter Before", src, { weight: "100 900", unicodeRange });
    document.fonts.add(face);
    await face.load();
  }
  const width = async (family, weight, text) => {
    const span = document.createElement("span");
    span.style.cssText = "position:absolute;white-space:nowrap;font-size:56px;font-family:'" + family + "';font-weight:" + weight;
    span.textContent = text;
    document.body.append(span);
    await document.fonts.load(weight + " 56px '" + family + "'", text);
    const drawn = span.getBoundingClientRect().width;
    span.remove();
    return drawn;
  };
  const rows = [];
  for (const text of ${JSON.stringify(PRICES)}) for (const weight of [400, 600, 700]) rows.push({ text, weight, now: await width("Inter Variable", weight, text), before: await width("Inter Before", weight, text), fallback: await width("no such font", weight, text) });
  return rows;
})()`;

test("the big latin-ext file is asked for only when a name needs it, and a price is as wide as before", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 300_000 }, async () => {
  const site = createSite(await buildApp());
  await withEdgeApp({ seeds: { plain: owedBy("Kofi"), twi: owedBy("K\u0254fi") }, site }, async (app) => {
    const visit = async (name) => {
      await app.forgetApp();
      await app.open(name, 390, 844);
      await app.visit();
      await waitFor(() => app.evaluate(`document.querySelector("[data-item-tile]")?.textContent.includes("₵1,426.00")`), "Sell with a price");
    };
    const owed = async (name) => {
      await app.tab("Owed");
      await waitFor(() => app.evaluate(`document.querySelector("main").textContent.includes(${JSON.stringify(name)})`), `Owed with ${name}`);
    };
    await visit("plain");
    assert.deepEqual(await app.evaluate(ASKED), ["inter-currency", "inter-latin"], "Sell");
    await owed("Kofi");
    assert.deepEqual(await app.evaluate(ASKED), ["inter-currency", "inter-latin"], "Owed, a name without such letters");

    await visit("twi");
    await owed("K\u0254fi");
    await waitFor(async () => (await app.evaluate(ASKED)).includes("inter-latin-ext"), "the latin-ext file, for the name");
    assert.deepEqual(await app.evaluate(ASKED), ["inter-currency", "inter-latin", "inter-latin-ext"]);

    const rows = await app.evaluate(WIDTHS);
    assert.equal(rows.length, 9);
    for (const { text, weight, now, before, fallback } of rows) {
      assert.equal(now, before, `${text} at ${weight}`);
      assert.notEqual(now, fallback, `${text} at ${weight}: Inter, not the machine's font`);
    }
  });
});
