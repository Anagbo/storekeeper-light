import assert from "node:assert/strict";
import { sleep, waitFor } from "./edgeApp.js";

// rules_global.screen_sizes: the sizes, and what is true of every state at every size. For Upload items (95) and the end
// of the Items list (39).

export const SIZES = [
  ["340", 340, 667], ["412", 412, 915], ["768", 768, 1024], ["1032", 1032, 1376],
  ["1280-open", 1280, 800], ["1280-folded", 1280, 800], ["1440", 1440, 900]
];
export const isTable = (size) => size.startsWith("1280") || size === "1440";

export const LAYOUT = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const area = document.querySelector("[data-page-area]");
  const main = document.querySelector("main");
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const seen = (el) => el.getClientRects().length > 0 && !el.closest(".sr-only") && getComputedStyle(el).visibility !== "hidden";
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
  // Words that are cut, or that stick out of the page area.
  const bounds = box(area);
  const cut = [...main.querySelectorAll("*")].filter((el) => seen(el) && [...el.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim())).filter((el) => {
    const style = getComputedStyle(el);
    // The names left out are on two lines at most (rules_global.upload_items): there a long name ends in "…".
    const shortened = style.textOverflow === "ellipsis" && el.closest("[data-left-out-names]");
    const hidden = !shortened && style.overflowX !== "visible" && style.display !== "inline" && el.scrollWidth > el.clientWidth + 1;
    const out = [...el.childNodes].some((node) => {
      if (node.nodeType !== 3 || !node.textContent.trim()) return false;
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = (shortened ? el : range).getBoundingClientRect();
      return r.left < bounds.left - 1 || r.right > bounds.right + 1;
    });
    return hidden || out;
  }).map((el) => el.textContent.trim().slice(0, 40));
  const small = [...main.querySelectorAll("button")].filter(seen).filter((el) => el.getBoundingClientRect().height < 47.5).map((el) => el.textContent.trim());
  // Not the count tiles (a number over a word), not the rows of the list of items and not the item tiles.
  const buttons = [...main.querySelectorAll("button")].filter((el) => seen(el) && el.textContent.trim() && !el.querySelector("[data-count-tile-label], [data-item-name], [data-tile-name]"));
  return {
    pageWide: document.documentElement.scrollWidth, innerWidth, areaOver: area.scrollWidth - area.clientWidth,
    cut, small,
    // Icon and words together, with 4px free at both sides.
    full: buttons.filter((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const inner = range.getBoundingClientRect();
      const outer = el.getBoundingClientRect();
      return inner.left < outer.left + 4 || inner.right > outer.right - 4;
    }).map((el) => el.textContent.trim()),
    twoLines: buttons.filter((el) => lines(el) > 1).map((el) => el.textContent.trim()),
    tiles: [...main.querySelectorAll("[data-upload-tile]")].map(box),
    columns: [...main.querySelectorAll("tr[data-strip]")].map((row) => [...row.children].map((cell) => { const r = box(cell); return [Math.round(r.left), Math.round(r.right)]; })),
    pinned: (() => { const bar = main.querySelector("[data-pinned-bar]"); return bar && { ...box(bar), buttons: [...bar.querySelectorAll("button")].map(box) }; })(),
    bottomOfPage: bounds.bottom
  };
})()`;

export function assertFits(layout, where) {
  assert.ok(layout.pageWide <= layout.innerWidth, `${where}: the page is ${layout.pageWide}px wide`);
  assert.ok(layout.areaOver <= 0, `${where}: the page area runs over by ${layout.areaOver}px`);
  assert.deepEqual(layout.cut, [], `${where}: words that are cut`);
  assert.deepEqual(layout.twoLines, [], `${where}: buttons on two lines`);
  assert.deepEqual(layout.full, [], `${where}: words that touch the edge of their button`);
  assert.deepEqual(layout.small, [], `${where}: buttons under 48px`);
}

// The check list of 95 and 96.
export async function assertCheck(app, where) {
  const top = await app.evaluate(LAYOUT);
  assertFits(top, where);
  assert.equal(top.tiles.length, 4, where);
  assert.equal(new Set(top.tiles.map(({ top: y }) => Math.round(y))).size, 1, `${where}: the four tiles are in one row`);
  assert.equal(new Set(top.tiles.map(({ height }) => Math.round(height))).size, 1, `${where}: the four tiles have one height`);
  for (const cells of top.columns) assert.deepEqual(cells, top.columns[0], `${where}: the columns are in line`);
  // At the start, in the middle and at the end of the list. A phone less than 700px high pins Save alone.
  const low = await app.evaluate("innerWidth < 768 && innerHeight < 700");
  for (const part of [0, 0.5, 1]) {
    const { pinned, bottomOfPage } = await app.evaluate(`(() => { const area = document.querySelector("[data-page-area]"); area.scrollTop = (area.scrollHeight - area.clientHeight) * ${part}; return ${LAYOUT}; })()`);
    assert.equal(pinned.buttons.length, low ? 1 : 2, where);
    for (const button of pinned.buttons) assert.ok(button.top >= 0 && button.bottom <= bottomOfPage + 0.5, `${where}: a button is out of view at ${part} of the list (${button.top} to ${button.bottom} of ${bottomOfPage})`);
  }
  // Choose another file is there once; on the low phone it stands after the list, free above Save at the end.
  const another = await app.evaluate(`(() => {
    const found = [...document.querySelectorAll("main button")].filter((el) => el.textContent.trim() === "Choose another file");
    const r = found[0].getBoundingClientRect();
    return { count: found.length, pinned: !!found[0].closest("[data-pinned-bar]"), top: r.top, bottom: r.bottom, list: document.querySelector("[data-upload-list]").getBoundingClientRect().bottom, bar: document.querySelector("main [data-pinned-bar]").getBoundingClientRect().top };
  })()`);
  assert.deepEqual([another.count, another.pinned], [1, !low], where);
  if (low) assert.ok(another.top >= another.list - 0.5 && another.bottom <= another.bar + 0.5, `${where}: after the list, above Save ${JSON.stringify(another)}`);
  await app.evaluate(`(document.querySelector("[data-page-area]").scrollTop = 0, true)`);
  return top;
}

// The open app at each size in turn, as a turned phone or a window that is made wider: what is open must stay open.
export async function atEverySize(app, check, sizes = SIZES) {
  for (const [size, width, height] of sizes) {
    const mode = width < 768 ? "phone" : width < 1280 ? "rail" : "sidebar";
    await app.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: true });
    await waitFor(() => app.evaluate(`innerWidth === ${width} && document.querySelector(".pos-app").dataset.layout === "${mode}"`), `the layout of ${size}`);
    // The sidebar open or folded as the size says; nothing on the phone and on the rail.
    await waitFor(() => app.evaluate(`(() => { const toggle = document.querySelector("[data-side-toggle]"); if (!toggle) return true; if ((toggle.getAttribute("aria-expanded") === "false") === ${size === "1280-folded"}) return true; toggle.click(); return false; })()`), "the sidebar");
    await sleep(150);
    await check(size, width);
  }
}
