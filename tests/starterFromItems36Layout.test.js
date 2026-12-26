import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { ENV } from "./helpers/lookChecks.js";

const SHOTS = "agent-handoff/layout-shots";

// Wiring 36, "Starter list opened from My items 39" (decided 20 Nov 2026), in real Edge at 340, 360 and
// 393px: no sideways scroll; every chip inside the screen, at least 44px high, its label on one or two lines, not cut
// (the row wraps, no chip is hidden), also with More categories open; a long "Added" row keeps its tag
// inside the row; "Add N items" on one line. Then setup end to end: 35 -> 36 keeps its setup wording,
// and the categories chosen there are the chips when 36 is opened again from 39.
// The font is the machine's (Segoe UI on Windows), not a phone font.

const SEEDS = {
  // The three longest category names as setup categories, and the longest starter item already in My items.
  items: `await setPreference("posSetupCompleted", true);
    await setPreference("starterCategories", ["pharmacy", "toiletries", "repairs"]);
    await createProduct({ name: "Air conditioner service", price: "50" });`,
  fresh: ""
};

const WIDTHS = [340, 360, 393];

// "Add 0 items" is on screen while the list still says it is loading, so wait for the chips themselves.
const chipsShown = (app) => waitFor(() => app.evaluate(`!!document.querySelector("main [data-pinned-add]") && !!document.querySelector("main [role=group] button")`), "the starter chips");

const MEASURE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const lines = (el) => {
    const tops = new Set();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.width > 0) tops.add(Math.round(r.top / 4));
    }
    return tops.size;
  };
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height, text: el.textContent.replace(/\\s+/g, " ").trim(), lines: lines(el), cut: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 }; };
  const main = document.querySelector("main");
  const added = [...main.querySelectorAll("[data-added]")].map((row) => ({ row: box(row), name: box(row.children[0]), tag: box(row.children[1]) }));
  const add = [...main.querySelectorAll("button")].find((b) => /^Add \\d+ items?$/.test(b.textContent.trim()));
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    title: main.querySelector("h1")?.textContent.trim(),
    text: main.textContent.replace(/\\s+/g, " "),
    chips: [...main.querySelectorAll("[role=group] button")].map(box),
    added,
    add: add && { ...box(add), disabled: add.disabled }
  };
})()`;

function checkChips(m, label) {
  assert.ok(m.scrollWidth <= m.innerWidth, `${label}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
  for (const chip of m.chips) {
    const what = `${label}: chip "${chip.text}"`;
    assert.ok(chip.left >= -0.5 && chip.right <= m.innerWidth + 0.5, `${what} is inside the screen (${chip.left}-${chip.right})`);
    assert.ok(chip.height >= 43.5, `${what} is at least 44px high (${chip.height})`);
    // Text size 17px: the longest category may take two lines at 340; nothing is cut off.
    assert.ok(chip.lines <= 2 && !chip.cut, `${what} is one or two lines, not cut (${chip.lines}, ${chip.cut})`);
  }
}

test("36 from 39 fits at 340, 360 and 393px: chips wrap, Added rows and Add N items stay inside", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const label = `36 from 39 ${width}px`;
      await app.open("items", width, 800);
      await app.steps(["tab:Items", "Add from starter list"]);
      await app.shows(" Add 0 items$");
      await chipsShown(app);
      await sleep(300);
      let m = await app.evaluate(MEASURE);
      assert.equal(m.title, "Add from starter list", label);
      assert.match(m.text, /Tick what you want to add\./, label);
      assert.doesNotMatch(m.text, /Untick|Skip/, label);
      assert.deepEqual(m.chips.map(({ text }) => text), ["All", "Chemical shop (over the counter)", "Beauty products and toiletries", "Repairs and fixing", "More categories"], label);
      checkChips(m, label);
      assert.equal(m.add.disabled, true, `${label}: Add 0 items is disabled`);

      await app.steps(["^Repairs and fixing$"]);
      await waitFor(() => app.evaluate(`!!document.querySelector("main [data-added]")`), "the Added row");
      await app.steps(["^Phone repair$"]);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      checkChips(m, `${label} Repairs`);
      assert.equal(m.added.length, 1, `${label}: one Added row`);
      const [{ row, name, tag }] = m.added;
      assert.equal(name.text, "Air conditioner service");
      assert.equal(tag.text, "Added");
      assert.ok(tag.left >= name.right - 0.5 && tag.right <= row.right + 0.5 && row.right <= width + 0.5, `${label}: the Added tag sits inside the row, right of the name`);
      assert.equal(tag.lines, 1, `${label}: Added is one line`);
      assert.match(m.add.text, /^Add 1 item$/, `${label}: one tick counted`);
      assert.equal(m.add.lines, 1, `${label}: Add 1 item is one line`);
      assert.ok(m.add.left >= -0.5 && m.add.right <= width + 0.5, `${label}: Add 1 item is inside the screen`);

      await app.steps(["^More categories$"]);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      assert.equal(m.chips.length, 5 + 34 - 3, `${label}: every other category is a chip under More categories`);
      checkChips(m, `${label} More categories`);
    }
  });
});

test("setup 35 -> 36 keeps its wording, and its categories are the chips when 36 is opened from 39", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    for (const width of WIDTHS) {
      const label = `setup ${width}px`;
      await app.open("fresh", width, 800);
      await app.steps(["^With items", "^Continue", "^Provisions shop", "^Hair and beauty", "^Continue"]);
      await app.shows(" Continue · 25 items$");
      let m = await app.evaluate(MEASURE);
      assert.equal(m.title, "Your starter list", label);
      assert.match(m.text, /Untick what you don’t sell\./, label);
      assert.doesNotMatch(m.text, /Tick what you want to add|Added|More categories/, label);
      assert.equal(m.chips.length, 0, `${label}: no chips in setup`);
      assert.ok(m.scrollWidth <= m.innerWidth, `${label}: no sideways scroll`);
      await app.steps(["^Skip, I’ll add items later$"]);
      await app.steps(["tab:Items", "Add from starter list"]);
      await app.shows(" Add 0 items$");
      await chipsShown(app);
      await sleep(300);
      m = await app.evaluate(MEASURE);
      assert.deepEqual(m.chips.map(({ text }) => text), ["All", "Provisions shop", "Hair and beauty", "More categories"], `${label}: the setup categories are the chips`);
      checkChips(m, `${label} from 39`);
    }
  });
});

// Medical accessories and equipment (owner, 26 Dec 2026): chosen under More categories (51), then its group on the
// grouped starter list (52), closed and with Show all pressed.
const MEDICAL = "Medical accessories and equipment";
const GROUP = `[...document.querySelectorAll("main section")].find((s) => s.textContent.trim().startsWith(${JSON.stringify(MEDICAL)}))`;
const MEASURE_GROUP = `(() => {
  const group = ${GROUP};
  const parts = [...document.querySelectorAll("main h1, main h2, main h3, main p, main span, main button")].filter((el) => el.offsetParent && !el.closest(".sr-only"));
  const showAll = group.querySelector("button[aria-expanded]");
  const r = showAll.getBoundingClientRect();
  return {
    innerWidth, scrollWidth: document.documentElement.scrollWidth,
    outside: parts.filter((el) => { const b = el.getBoundingClientRect(); return b.left < -0.5 || b.right > innerWidth + 0.5; }).map((el) => el.textContent.trim()),
    cut: parts.filter((el) => el.matches("button, h1, h2, h3") && el.scrollWidth > el.clientWidth + 1).map((el) => el.textContent.trim()),
    rows: [...group.querySelectorAll("button[aria-pressed]")].map((b) => ({ text: b.textContent.trim(), height: b.getBoundingClientRect().height })),
    showAll: { name: showAll.getAttribute("aria-label"), width: r.width, height: r.height }
  };
})()`;

test("setup 52 (grouped) with the medical category fits at 340 and 1280, closed and with all 18 items", { skip: browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: SEEDS, env: ENV }, async (app) => {
    const shoot = async (name) => {
      await app.evaluate(`(${GROUP}.scrollIntoView({ block: "start" }), true)`);
      await sleep(300);
      mkdirSync(SHOTS, { recursive: true });
      const { data } = await app.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(`${SHOTS}/starter-${name}.png`, Buffer.from(data, "base64"));
    };
    for (const width of [340, 1280]) {
      const label = `52 medical ${width}px`;
      await app.open("fresh", width, 800);
      await app.steps(["^With items", "^Continue$", "^Provisions shop$", "^More categories$", `^${MEDICAL}$`, "^Done$", "^Continue$"]);
      await app.shows(" Continue · 32 items$");
      await app.shows(`^Show all ${MEDICAL} `);
      const check = (m, state, count) => {
        const at = `${label} ${state}`;
        assert.ok(m.scrollWidth <= m.innerWidth, `${at}: no sideways scroll (${m.scrollWidth} > ${m.innerWidth})`);
        assert.deepEqual(m.outside, [], `${at}: everything is inside the screen`);
        assert.deepEqual(m.cut, [], `${at}: no text is cut`);
        assert.equal(m.rows.length, count, `${at}: item rows`);
        for (const row of m.rows) assert.ok(row.height >= 47.5, `${at}: ${row.text} is at least 48px high (${row.height})`);
        assert.ok(m.showAll.height >= 47.5, `${at}: the list button is at least 48px high (${m.showAll.height})`);
        if (width === 1280) assert.ok(m.showAll.width >= 159.5 && m.showAll.width <= 240.5, `${at}: the list button is 160 to 240px wide (${m.showAll.width})`);
      };
      let m = await app.evaluate(MEASURE_GROUP);
      assert.equal(m.showAll.name, `Show all ${MEDICAL}`, label);
      check(m, "closed", 3);
      await shoot(`medical-closed-${width}`);
      await app.steps([`^Show all ${MEDICAL}$`]);
      await waitFor(() => app.evaluate(`${GROUP}.querySelectorAll("button[aria-pressed]").length === 18`), "all 18 medical items");
      m = await app.evaluate(MEASURE_GROUP);
      check(m, "open", 18);
      await shoot(`medical-open-${width}`);
    }
  });
});
