import assert from "node:assert/strict";
import test from "node:test";
import { browser, sleep, waitFor, withEdgeApp } from "./helpers/edgeApp.js";
import { picture, shopItems } from "./helpers/uploadScreen.js";
import { atEverySize, SIZES } from "./helpers/uploadSizes.js";

// rules_global.sell_payment_tiles_wide (29 Dec 2026) in a real browser: in the sale panel on rail and wide the four payment
// tiles and Done are 56px high, two tiles per row, one icon at the left of the word, the tick whole on the corner.
// With $env:UPLOAD_PICTURES = "1" each state is also kept as a picture in agent-handoff/pictures/upload3.

const WIDE_SIZES = [...SIZES.filter(([name, width]) => width >= 768 && name !== "1280-folded"), ["1280x600", 1280, 600]];
const WORDS = ["Cash", "MoMo", "Owe", "Split payment"];

const READ = `(() => {
  const panel = document.querySelector("[data-sale-panel]");
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const tiles = [...panel.querySelectorAll("[data-payment-tile], [data-split-55]")];
  tiles.at(-1).scrollIntoView({ block: "nearest" });
  const done = [...panel.querySelectorAll("button[data-look=main]")].at(-1);
  const style = getComputedStyle(panel);
  return {
    inner: { left: panel.getBoundingClientRect().left + parseFloat(style.paddingLeft) + 1, right: panel.getBoundingClientRect().right - parseFloat(style.paddingRight) - 1 },
    panel: { ...box(panel), content: panel.scrollHeight, over: panel.scrollWidth - panel.clientWidth },
    tiles: tiles.map((tile) => {
      const word = [...tile.querySelectorAll("span")].find((el) => el.textContent.trim() && !el.querySelector("*"));
      const range = document.createRange();
      range.selectNodeContents(word);
      const tick = tile.querySelector("[data-tile-tick]"), at = tick && box(tick);
      const icons = [...tile.querySelectorAll("svg")].filter((el) => !el.closest("[data-tile-tick]"));
      return {
        ...box(tile), text: tile.textContent.trim(), size: parseFloat(getComputedStyle(tile).fontSize), pressed: tile.getAttribute("aria-pressed"), off: tile.disabled,
        lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, word: box(range), icons: icons.map(box),
        tick: at && { ...at, whole: [[at.left + at.width / 2, at.top + 1], [at.right - 2, at.top + at.height / 2]].every(([x, y]) => tick.contains(document.elementFromPoint(x, y))) }
      };
    }),
    done: { ...box(done), size: parseFloat(getComputedStyle(done).fontSize), off: done.disabled, text: done.textContent.trim() },
    greens: [...panel.querySelectorAll("button")].filter((el) => !el.disabled && getComputedStyle(el).backgroundColor === getComputedStyle(done).backgroundColor).length
  };
})()`;

const near = (a, b, by = 1) => Math.abs(a - b) <= by;

function assertPanel(seen, where, chosen = "Cash") {
  assert.ok(seen.panel.over <= 0, `${where}: the panel does not run over sideways`);
  assert.deepEqual(seen.tiles.map(({ text }) => text), WORDS, where);
  const [cash, momo, owe, split] = seen.tiles;
  assert.ok(near(cash.top, momo.top) && near(owe.top, split.top) && owe.top > cash.bottom, `${where}: two per row`);
  assert.ok(near(cash.left, seen.inner.left) && near(momo.right, seen.inner.right), `${where}: as wide as the panel`);
  for (const tile of seen.tiles) {
    const at = `${where}, ${tile.text}`;
    assert.ok(near(tile.height, 56, 0.5) && near(tile.width, cash.width), `${at}: 56px and one width (${tile.height}, ${tile.width})`);
    assert.equal(tile.lines, 1, `${at}: one line`);
    assert.ok(tile.size >= 17, `${at}: ${tile.size}px words`);
    assert.equal(tile.icons.length, 1, `${at}: one icon`);
    const [icon] = tile.icons;
    assert.ok(icon.right < tile.word.left && near((icon.top + icon.bottom) / 2, (tile.word.top + tile.word.bottom) / 2, 2), `${at}: the icon is at the left of the word, on its line`);
    assert.ok(icon.left >= tile.left + 4 && tile.word.right <= tile.right - 4, `${at}: inside the tile`);
    assert.ok(near(icon.left - tile.left, tile.right - tile.word.right, 3), `${at}: together in the middle`);
    assert.equal(tile.pressed, String(tile.text === chosen), `${at}: chosen or not`);
    if (tile.text === chosen) assert.ok(tile.tick?.whole && tile.tick.top < tile.top && tile.tick.right <= tile.right, `${at}: the whole tick on the corner (${JSON.stringify(tile.tick)})`);
    else assert.equal(tile.tick, null, `${at}: no tick`);
  }
  assert.ok(near(seen.done.height, 56, 0.5) && near(seen.done.left, seen.inner.left) && near(seen.done.right, seen.inner.right), `${where}: Done is 56px and as wide as the panel (${JSON.stringify(seen.done)})`);
  assert.equal(seen.done.size, 18, `${where}: Done has the text of the other main buttons`);
}

test("the payment tiles of Sell on rail and wide: an empty sale, 3 lines with each choice, 15 lines", { skip: browser ? false : "no browser", timeout: 600_000 }, async () => {
  await withEdgeApp({ seeds: { many: shopItems(60) } }, async (app) => {
    await app.open("many", 768, 1024);
    await app.tab("Sell");
    await waitFor(() => app.evaluate(`!!document.querySelector("[data-sale-panel]") && !!document.querySelector("[data-item-tile]")`), "Sell");
    const linesAre = async (count) => {
      while (await app.evaluate(`document.querySelectorAll("[data-item-tile]").length`) < count) {
        const before = await app.evaluate(`document.querySelectorAll("[data-item-tile]").length`);
        await app.evaluate(`(document.querySelector("[data-sell-tiles-toggle]").click(), true)`);
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-item-tile]").length > ${before}`), "more tiles");
      }
      for (let at = await app.evaluate(`document.querySelectorAll("[data-tile-less]").length`); at < count; at += 1) {
        await app.evaluate(`([...document.querySelectorAll("[data-item-tile]")].find((tile) => !tile.querySelector("[data-count-badge]")).click(), true)`);
        await waitFor(() => app.evaluate(`document.querySelectorAll("[data-tile-less]").length === ${at + 1}`), `line ${at + 1}`);
      }
    };

    for (const count of [0, 3, 15]) {
      await linesAre(count);
      await atEverySize(app, async (size) => {
        const where = `${count} lines ${size}`;
        await sleep(100);
        const seen = await app.evaluate(READ);
        assertPanel(seen, where);
        assert.deepEqual(seen.tiles.map(({ off }) => off), count ? [false, false, false, false] : [false, true, true, true], `${where}: what is off`);
        assert.equal(seen.done.off, count === 0, where);
        if (count) assert.equal(seen.greens, 1, `${where}: Done is the only filled green button`);
        console.log(`${where}: the panel is ${Math.round(seen.panel.height)}px high, its content ${seen.panel.content}px`);
        await picture(app, `sell-pay-${count}-${size}`);
        if (count !== 3) return;
        for (const word of ["MoMo", "Owe", "Split payment", "Cash"]) {
          await app.evaluate(`([...document.querySelectorAll("[data-sale-panel] [data-payment-tile], [data-split-55]")].find((tile) => tile.textContent.trim() === ${JSON.stringify(word)}).click(), true)`);
          await waitFor(async () => (await app.evaluate(READ)).tiles.find(({ text }) => text === word).pressed === "true", `${where}: ${word}`);
          const chosen = await app.evaluate(READ);
          assertPanel(chosen, `${where}, chosen ${word}`, word);
          assert.equal(chosen.done.text, word === "Cash" ? "Done" : "Next", `${where}: ${word}`);
          if (word !== "Cash") await picture(app, `sell-pay-${word.split(" ")[0].toLowerCase()}-${size}`);
        }
      }, WIDE_SIZES);
    }
  });
});
