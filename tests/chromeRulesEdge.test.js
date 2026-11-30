import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, waitFor, withEdgeApp } from "./helpers/edgeApp.js";

// rules_global.chrome_rules (28 Nov 2026), real Edge: the line under the shared header and the line above
// the bottom bar are 1px #E2E8F0 (no 3px dark bar) and nothing moves: header 75px and bottom bar 99px tall
// on the phone, as before, with the bar's content 7px below its top edge. The hide-amounts eye on Home (22) and My money (33) is at least 48 x 48 and
// never touches the Money left today amount, shown long (GH₵ 1,000,045.00) or hidden (GH₵ ••••), at 340,
// 360 and 390px. Wide screens (768, 1280) have no header or bottom bar (the sidebar replaces them).

const skip = browser ? false : "no Chrome or Edge found (set HEADER_TEST_BROWSER)";
const SETUP = `await setPreference("posSetupCompleted", true);`;
const seeds = {
  long: `${SETUP}\nawait recordCashSale({ amountPesewas: 100004500 });\nawait setPreference("hideAmounts", false);`,
  hidden: `${SETUP}\nawait recordCashSale({ amountPesewas: 100004500 });\nawait setPreference("hideAmounts", true);`,
  short: `${SETUP}\nawait recordCashSale({ amountPesewas: 25000 });\nawait setPreference("hideAmounts", false);`
};

// Before this change (3px #0F172A rules), measured in the same headless Edge.
const HEADER_HEIGHT = 75;
const BAR_HEIGHT = 99;

const CHROME = `(() => {
  const box = (el) => el && el.getBoundingClientRect();
  const header = document.querySelector("header");
  const nav = document.querySelector("nav[aria-label]:not([data-side-nav])");
  const bar = nav && getComputedStyle(nav).position === "fixed" ? nav : null;
  const eye = document.querySelector("[data-hide-amounts]");
  const hero = document.querySelector('[data-block="money-left"]');
  const amount = hero && [...hero.querySelectorAll("p")][1];
  // The amount's ink: its text box, from the top of the glyphs (font ascent minus the glyphs' own ascent,
  // measured on a canvas in the same font) and cut at the element's right edge (overflow hidden).
  const textBox = (el) => {
    if (!el) return null;
    const r = document.createRange();
    r.selectNodeContents(el);
    const rects = [...r.getClientRects()].filter((x) => x.width > 0);
    if (!rects.length) return null;
    const cs = getComputedStyle(el);
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.font = cs.fontWeight + " " + cs.fontSize + " " + cs.fontFamily;
    const m = ctx.measureText(el.textContent);
    const top = Math.min(...rects.map((x) => x.top));
    return { top: top + m.fontBoundingBoxAscent - m.actualBoundingBoxAscent, bottom: Math.max(...rects.map((x) => x.bottom)), left: Math.min(...rects.map((x) => x.left)), right: Math.min(Math.max(...rects.map((x) => x.right)), el.getBoundingClientRect().right), lines: Math.round(el.getBoundingClientRect().height / parseFloat(cs.lineHeight)) };
  };
  const hs = header && getComputedStyle(header);
  const bs = bar && getComputedStyle(bar);
  return {
    header: header && { height: box(header).height, width: hs.borderBottomWidth, color: hs.borderBottomColor, inner: box(header.firstElementChild).top },
    bar: bar && { height: box(bar).height, width: bs.borderTopWidth, color: bs.borderTopColor, inner: box(bar.firstElementChild).top - box(bar).top },
    eye: eye && { width: box(eye).width, height: box(eye).height, top: box(eye).top, bottom: box(eye).bottom, left: box(eye).left, right: box(eye).right, border: getComputedStyle(eye).borderTopWidth + " " + getComputedStyle(eye).borderTopColor },
    amount: textBox(amount),
    amountText: amount && amount.textContent,
    amountClipped: !!amount && amount.scrollWidth > amount.clientWidth + 0.5,
    amountSize: amount && parseFloat(getComputedStyle(amount).fontSize),
    overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

const intersects = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test("chrome rules: 1px #E2E8F0 lines, same heights, 48px eye clear of the amount (real Edge)", { skip, timeout: 240_000 }, async () => {
  const report = [];
  await withEdgeApp({ seeds }, async (app) => {
    for (const width of [340, 360, 390, 768, 1280]) {
      for (const seed of ["long", "hidden"]) {
        await app.open(seed, width, width < 700 ? 760 : 900);
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-hide-amounts]:not(:disabled)") && /GH/.test(document.querySelector('[data-block="money-left"]')?.textContent ?? "")`), "Home");
        const m = await app.evaluate(CHROME);
        report.push({ width, seed, m });
        const where = `Home ${seed} at ${width}px`;
        if (width < 700) {
          assert.equal(m.header.height, HEADER_HEIGHT, `${where}: header height unchanged`);
          assert.equal(m.bar.height, BAR_HEIGHT, `${where}: bottom bar height unchanged`);
          assert.equal(m.header.width, "1px", `${where}: header rule 1px`);
          assert.equal(m.header.color, "rgb(226, 232, 240)", `${where}: header rule #E2E8F0`);
          assert.equal(m.bar.width, "1px", `${where}: bar rule 1px`);
          assert.equal(m.bar.color, "rgb(226, 232, 240)", `${where}: bar rule #E2E8F0`);
          assert.equal(m.bar.inner, 7, `${where}: bar content where it was`);
        } else {
          assert.equal(m.header, null, `${where}: no phone header on wide`);
          assert.equal(m.bar, null, `${where}: no bottom bar on wide`);
        }
        assert.ok(m.eye.width >= 48 && m.eye.height >= 48, `${where}: eye ${m.eye.width} x ${m.eye.height}`);
        assert.equal(m.eye.border, "2px rgb(148, 163, 184)", `${where}: eye border 2px #94A3B8`);
        assert.match(m.amountText, seed === "hidden" ? /GH₵ ••••/ : /1,000,045\.00/, where);
        assert.equal(m.amount.lines, 1, `${where}: amount on one line`);
        assert.ok(!intersects(m.eye, m.amount), `${where}: eye clear of the amount`);
        assert.equal(m.amountClipped, false, `${where}: the amount is never cut off`);
        assert.equal(m.overflow, false, `${where}: no sideways scroll`);
      }
    }
    // A short figure keeps the hero size (14cqi of the tile, 44px at most); only long ones shrink.
    for (const width of [340, 390]) {
      await app.open("short", width, 760);
      await waitFor(() => app.evaluate(`/250\\.00/.test(document.querySelector('[data-block="money-left"]')?.textContent ?? "")`), "Home short");
      const m = await app.evaluate(CHROME);
      report.push({ width, seed: "short", m });
      const tile = width - 32 - 36;
      assert.ok(Math.abs(m.amountSize - Math.min(44, tile * 0.14)) < 0.5, `short at ${width}px: ${m.amountSize}px, hero size unchanged`);
      assert.equal(m.amountClipped, false);
    }
    // My money (33): the same eye, at least 48 x 48, and the money-left amount, long or short, is never
    // cut off; a short figure keeps the phone hero size.
    for (const width of [340, 360, 390, 768, 1280]) {
      for (const seed of ["long", "short"]) {
        await app.open(seed, width, width < 700 ? 760 : 900);
        if (width < 700) await app.click("^Menu$");
        await app.click("^My money");
        await waitFor(() => app.evaluate(`!!document.querySelector("[data-hide-amounts]:not(:disabled)") && /\\d\\.\\d\\d/.test(document.querySelector('[data-block="money-left"]')?.textContent ?? "")`), "My money");
        const m = await app.evaluate(`(() => {
          const eye = document.querySelector("[data-hide-amounts]").getBoundingClientRect();
          const amount = document.querySelector('[data-block="money-left"]').querySelectorAll("p")[1];
          const tile = amount.parentElement;
          const ts = getComputedStyle(tile);
          return { eye: { width: eye.width, height: eye.height }, text: amount.textContent, size: parseFloat(getComputedStyle(amount).fontSize),
            clipped: amount.scrollWidth > amount.clientWidth + 0.5 || amount.getBoundingClientRect().right > tile.getBoundingClientRect().right - parseFloat(ts.paddingRight) + 0.5,
            tile: tile.clientWidth - parseFloat(ts.paddingLeft) - parseFloat(ts.paddingRight), overflow: document.documentElement.scrollWidth > innerWidth };
        })()`);
        report.push({ width, screen: "33", seed, m });
        const where = `33 ${seed} at ${width}px`;
        assert.ok(m.eye.width >= 48 && m.eye.height >= 48, `${where}: eye ${m.eye.width} x ${m.eye.height}`);
        assert.match(m.text, seed === "long" ? /1,000,045\.00/ : /250\.00/, where);
        assert.equal(m.clipped, false, `${where}: the amount is never cut off`);
        assert.equal(m.overflow, false, `${where}: no sideways scroll`);
        if (seed === "short" && width < 700) assert.ok(Math.abs(m.size - Math.min(44, m.tile * 0.14)) < 0.5, `${where}: ${m.size}px, hero size unchanged`);
        if (seed === "short" && width === 1280) assert.equal(m.size, 56, `${where}: wide hero 56px`);
      }
    }
  }).finally(() => { if (process.env.CHROME_RULES_REPORT) console.log(JSON.stringify(report)); });
});
