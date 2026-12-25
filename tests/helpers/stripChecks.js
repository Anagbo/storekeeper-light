import assert from "node:assert/strict";
import { stripeOf } from "./rowStripe.js";

// rules_global.strips point 6, on a real page in Edge: reads every strip card that shows (STRIPS, evaluated in the page)
// and checks its look, its sizes and its columns (checkStrips). The drawing is src/pos/Strips.jsx.

export const STRIPS = `(() => {
  if (document.fonts.status !== "loaded") return null;
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const pen = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  const paint = (value) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = value;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return a === 0 ? null : [r, g, b];
  };
  const back = (el) => paint(getComputedStyle(el).backgroundColor);
  const text = (el) => el.textContent.replace(/\\s+/g, " ").trim();
  const range = document.createRange();
  // Each word of an element: its lines, its sides and its size.
  const words = (el) => {
    const found = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) for (const match of walker.currentNode.data.matchAll(/\\S+/g)) {
      range.setStart(walker.currentNode, match.index);
      range.setEnd(walker.currentNode, match.index + match[0].length);
      const boxes = [...range.getClientRects()].filter((r) => r.width);
      if (!boxes.length) continue;
      const parent = walker.currentNode.parentElement;
      found.push({ word: match[0], lines: new Set(boxes.map((r) => Math.round(r.bottom))).size, left: Math.min(...boxes.map((r) => r.left)), right: Math.max(...boxes.map((r) => r.right)),
        size: getComputedStyle(parent).fontSize, helper: !!parent.closest("[data-strip-helper]"), tag: !!parent.closest("[data-status-tag]") });
    }
    return found;
  };
  const cards = [...document.querySelectorAll("[data-strip-card]")].filter((el) => el.getClientRects().length && !el.closest(".sr-only"));
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    cards: cards.map((card) => {
      const own = card.getBoundingClientRect();
      // The words, and the boxes (a button that is too wide has its words inside).
      const outside = (el) => [...words(el).filter(({ left, right }) => left < own.left || right > own.right).map(({ word }) => word),
        ...[...el.querySelectorAll("*")].filter((part) => { const r = part.getBoundingClientRect(); return r.width && !part.closest(".sr-only") && (r.left < own.left - 0.5 || r.right > own.right + 0.5); }).map((part) => part.outerHTML.slice(0, 90))];
      return {
        // A card without a title goes by its mark (data-stock-table: "stockTable").
        // So does a delivery, whose title is its date.
        name: card.dataset.delivery ? "delivery" : card.querySelector("[data-card-title]") ? text(card.querySelector("[data-card-title]")) : Object.keys(card.dataset).find((mark) => mark !== "stripCard"), colour: back(card), corner: getComputedStyle(card).borderTopLeftRadius, outside: outside(card),
        // Point 8: the title and the one figure of the card. first: the middle of the title's first line and of the figure.
        titleRow: ((row) => {
          if (!row) return null;
          const parts = [row.querySelector("[data-card-title]"), row.querySelector("[data-title-figure]")];
          const lines = parts.map((part) => { range.selectNodeContents(part); return [...range.getClientRects()].filter((r) => r.width); });
          // What both need on one line, 12px apart, and what there is.
          const look = getComputedStyle(parts[0]);
          pen.font = look.fontWeight + " " + look.fontSize + " " + look.fontFamily;
          const figureWide = Math.max(...lines[1].map((r) => r.right)) - Math.min(...lines[1].map((r) => r.left));
          const needed = pen.measureText(text(parts[0])).width + 12 + figureWide;
          // Point 9: the lines the title needs in the room beside the figure, word by word.
          const beside = row.getBoundingClientRect().width - 12 - figureWide;
          let needs = 1, line = "";
          for (const word of text(parts[0]).split(" ")) {
            const longer = line ? line + " " + word : word;
            if (line && pen.measureText(longer).width > beside) { needs += 1; line = word; } else line = longer;
          }
          return { needs, titleBottom: Math.max(...lines[0].map((r) => r.bottom)), figureTop: Math.min(...lines[1].map((r) => r.top)), room: row.getBoundingClientRect().width - needed, figure: text(parts[1]), sizes: parts.map((part) => getComputedStyle(part).fontSize), weights: parts.map((part) => getComputedStyle(part).fontWeight),
            // A part that starts below the end of another is on a second line (the dots of a hidden amount are smaller).
            oneLine: Math.max(...lines[1].map((r) => r.top)) < Math.min(...lines[1].map((r) => r.bottom)), titleLines: new Set(lines[0].map((r) => Math.round(r.bottom))).size,
            first: lines.map((rects) => (rects[0].top + rects[0].bottom) / 2), titleRight: Math.max(...lines[0].map((r) => r.right)), figureLeft: Math.min(...lines[1].map((r) => r.left)), fromRight: own.right - Math.max(...lines[1].map((r) => r.right)), cut: parts[1].scrollWidth > parts[1].clientWidth + 1 };
        })(card.querySelector("[data-title-row]")),
        // A summary row is on the tint, not in a table.
        totals: [...card.querySelectorAll("[data-strip-total]")].map((total) => ({ colour: back(total), inTable: !!total.closest("table"), sizes: words(total).map(({ size }) => size) })),
        tables: [...card.querySelectorAll("table[data-strips]")].map((table) => {
          const place = table.getBoundingClientRect();
          // A part of a card (StripPart) starts 8px in from the card, and its strips are as wide as it is.
          const part = table.closest("[data-strip-part]")?.getBoundingClientRect();
          return {
            sides: part ? [place.left - part.left + 8, part.right - place.right + 8] : [place.left - own.left, own.right - place.right],
            heads: [...table.querySelectorAll("thead th")].map((head) => ({ word: text(head), scope: head.scope, lines: Math.max(1, ...words(head).map(({ lines }) => lines)), sizes: words(head).map(({ size }) => size), colours: [head, head.parentElement, head.closest("thead")].map(back), line: getComputedStyle(head).borderBottomWidth, right: Math.max(...words(head).map(({ right }) => right)) })),
            strips: [...table.querySelectorAll("tbody > tr")].map((strip) => {
              const box = strip.getBoundingClientRect();
              const cells = [...strip.cells];
              const [first, last] = [getComputedStyle(cells[0]), getComputedStyle(cells.at(-1))];
              return {
                text: text(strip), kind: strip.dataset.strip, head: !!strip.closest("tbody").querySelector("th[scope=col]"),
                top: box.top, bottom: box.bottom, controls: strip.querySelectorAll("button, a[href]").length, arrow: strip.querySelectorAll("svg").length,
                whites: cells.map(back), row: back(strip), edge: paint(first.borderTopColor), edgeWidth: first.borderTopWidth,
                corners: [first.borderTopLeftRadius, first.borderBottomLeftRadius, last.borderTopRightRadius, last.borderBottomRightRadius],
                ends: cells.map((cell) => cell.getBoundingClientRect().right), spans: cells.some((cell) => cell.colSpan > 1),
                words: words(strip), cut: cells.some((cell) => cell.scrollWidth > cell.clientWidth + 1)
              };
            })
          };
        })
      };
    })
  };
})()`;

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const near = (a, b) => a !== null && b !== null && a.every((value, i) => Math.abs(value - b[i]) <= 1);
const WHITE = [255, 255, 255];

// The names ordinary people and goods have here: none of their words may break (column_headings point 11). A word of more
// than 12 letters may.
const breaks = ({ word, lines }) => lines > 1 && word.length <= 12;

// at: the words before every message. palette, percent: what the page is drawn in. ordinary: the amounts are up to
// 99,999.00, so no word of an ordinary name may split.
export function checkStrips(at, page, { palette = "default", percent = 7, ordinary = true } = {}) {
  assert.ok(page.sideways <= 0, `${at}: no sideways scroll`);
  const tint = percent === 0 ? WHITE : rgb(stripeOf(palette, percent));
  for (const card of page.cards) {
    const where = `${at}, ${card.name}`;
    assert.ok(near(card.colour, tint), `${where}: the card is ${card.colour}, wanted ${tint}`);
    assert.equal(card.corner, "22px", where);
    assert.deepEqual(card.outside, [], `${where}: every word is inside the card`);
    if (card.titleRow) {
      const { needs, titleBottom, figureTop, room, titleLines, figure, sizes, weights, oneLine, cut, first, titleRight, figureLeft, fromRight } = card.titleRow;
      assert.ok(titleLines <= 2, `${where}: the title has ${titleLines} lines beside ${figure}, two at most (point 9)`);
      assert.deepEqual([sizes, weights], [["19px", "19px"], ["700", "700"]], `${where}: title and figure are 19px bold`);
      assert.ok(oneLine && !cut, `${where}: ${figure} is whole, on one line`);
      if (needs > 2) {
        assert.ok(figureTop >= titleBottom - 4 && figureTop <= titleBottom + 8, `${where}: ${figure} has a row of its own under the title, which needs ${needs} lines beside it (${titleBottom}, ${figureTop})`);
      } else {
        if (Math.abs(room) > 2) assert.equal(titleLines === 1, room > 0, `${where}: beside ${figure} there is ${room}px left, and the title has ${titleLines} lines`);
        assert.ok(Math.abs(first[0] - first[1]) <= 4, `${where}: ${figure} is on the first line of the title (${first})`);
        assert.ok(titleRight < figureLeft, `${where}: the title ends before ${figure}`);
      }
      assert.ok(Math.abs(fromRight - 18) <= 1, `${where}: ${figure} ends where the amounts in the strips end (${fromRight})`);
    }
    for (const { colour, inTable, sizes } of card.totals) {
      assert.deepEqual([colour, inTable], [null, false], `${where}: a summary row is on the tint, outside the strips`);
      for (const size of sizes) assert.equal(size, "17px", `${where}: a summary row`);
    }
    for (const { sides, heads, strips } of card.tables) {
      for (const side of sides) assert.ok(Math.abs(side - 8) <= 1, `${where}: 8px beside the strips (${sides})`);
      for (const head of heads) {
        assert.deepEqual([head.scope, head.lines, head.line], ["col", 1, "0px"], `${where}, ${head.word}: a column header on one line, with no line under it`);
        assert.deepEqual(head.colours, [null, null, null], `${where}, ${head.word}: not tinted, no strip`);
        for (const size of head.sizes) assert.equal(size, "15px", `${where}, ${head.word}`);
      }
      strips.forEach((strip, index) => {
        const row = `${where}, strip ${index + 1} (${strip.text})`;
        assert.equal(strip.head, false, `${row}: the heading is not among the strips`);
        for (const colour of strip.whites) assert.ok(near(colour, WHITE), `${row}: white, not ${colour}`);
        assert.equal(strip.row, null, `${row}: no colour of its own`);
        assert.equal(strip.edgeWidth, "1px", row);
        if (percent === 0) assert.ok(!near(strip.edge, WHITE), `${row}: a line that shows`);
        else assert.ok(near(strip.edge, WHITE), `${row}: its line is white, not ${strip.edge}`);
        assert.deepEqual(strip.corners, ["14px", "14px", "14px", "14px"], `${row}: its corners`);
        const open = strip.kind === "open";
        assert.deepEqual([strip.controls, strip.arrow], open ? [1, 1] : [0, 0], `${row}: a button and an arrow only when it opens something`);
        const height = strip.bottom - strip.top;
        assert.ok(height >= (open ? 55.5 : 43.5), `${row}: ${height}px high`);
        if (index) assert.ok(Math.abs(strip.top - strips[index - 1].bottom - 6) <= 0.6, `${row}: 6px above it, not ${strip.top - strips[index - 1].bottom}`);
        for (const { word, size, helper, tag } of strip.words) assert.equal(size, helper && !tag ? "13px" : tag ? "17px" : "15px", `${row}: ${word}`);
        assert.equal(strip.cut, false, `${row}: nothing is cut`);
        if (ordinary) assert.deepEqual(strip.words.filter(breaks).map(({ word }) => word), [], `${row}: no word is split`);
      });
      // A column ends at one place in all its rows (a row with a reason has other cells).
      const whole = strips.filter(({ spans }) => !spans);
      whole[0]?.ends.forEach((_, column) => {
        const ends = whole.map((strip) => strip.ends[column]);
        assert.ok(Math.max(...ends) - Math.min(...ends) <= 1, `${where}, column ${column + 1}: its strips end at one place (${ends.join(", ")})`);
      });
    }
  }
}

// The strip cards of a page by their title: { title: how many strips }; cards of the same name are counted together.
export function stripCounts(page) {
  const counts = {};
  for (const { name, tables } of page.cards) counts[name] = (counts[name] ?? 0) + tables.reduce((sum, { strips }) => sum + strips.length, 0);
  return counts;
}
