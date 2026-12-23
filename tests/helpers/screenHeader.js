// rules_global.screen_hierarchy (20 Dec 2026): what every converted screen's tests share.
import assert from "node:assert/strict";
import { textOf, walk } from "./renderJsx.js";

// Back is icon only: it is found by its accessible name, never by a visible word.
export const isBack = (node) => node?.type === "button" && node.props?.["aria-label"] === "Back";
export const findBack = (tree) => [...walk(tree)].find(isBack);

// The shared header of a rendered screen: { title, back, right } (back undefined where the screen has none).
export function screenHeader(tree) {
  const bar = [...walk(tree)].find((node) => typeof node.type === "string" && node.props?.["data-header-bar"] !== undefined);
  assert.ok(bar, "the screen draws the shared ScreenHeader");
  const title = [...walk(bar)].find((node) => node.type === "h1");
  return { bar, title: textOf(title).trim(), heading: title, back: findBack(bar) };
}

// Real browser: the header's boxes. `natural` is the width of the title on one line.
export const HEADER_STATE = `(() => {
  const bar = document.querySelector("[data-header-bar]");
  if (!bar) return null;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
  const h1 = bar.querySelector("h1");
  const words = h1.querySelector("[data-header-title]") ?? h1;
  const range = document.createRange();
  range.selectNodeContents(words);
  const rects = [...range.getClientRects()].filter((r) => r.width > 0);
  const space = words.style.whiteSpace;
  words.style.whiteSpace = "nowrap";
  const one = document.createRange();
  one.selectNodeContents(words);
  const natural = one.getBoundingClientRect().width;
  words.style.whiteSpace = space;
  const back = bar.querySelector('button[aria-label="Back"]');
  const spacer = bar.querySelector("[data-header-spacer=right]");
  const right = spacer ? null : bar.lastElementChild;
  const s = getComputedStyle(h1);
  return {
    title: h1.textContent.trim(), bar: box(bar), back: back && { ...box(back), words: back.textContent.trim() }, right: box(right), natural,
    text: { left: Math.min(...rects.map((r) => r.left)), right: Math.max(...rects.map((r) => r.right)), lefts: rects.map((r) => r.left), middles: rects.map((r) => (r.left + r.right) / 2) },
    lines: new Set(rects.map((r) => Math.round(r.top))).size,
    cut: words.scrollWidth > words.clientWidth + 1 || ["hidden", "clip"].includes(s.overflowX) || s.webkitLineClamp !== "none",
    size: parseFloat(s.fontSize), weight: Number(s.fontWeight), overflow: document.documentElement.scrollWidth > innerWidth
  };
})()`;

const SLOT = 48;
const GAP = 12;

/**
 * Asserts the header rule on HEADER_STATE and returns how the title sits: "centred", "left" or "wrapped". With Excel and
 * CSV in the right slot (rules_global.wide_v2 F) a title too long to be centred stands right before them: "beside".
 */
export function checkHeader(state, at, { back = true } = {}) {
  assert.ok(state, `${at}: the shared header`);
  assert.equal(state.overflow, false, `${at}: nothing overflows`);
  assert.equal(state.cut, false, `${at}: the title is not cut off`);
  assert.equal(Boolean(state.back), back, `${at}: Back ${back ? "is there" : "is not shown"}`);
  if (back) {
    assert.equal(state.back.words, "", `${at}: Back shows no word`);
    assert.ok(Math.abs(state.back.width - SLOT) <= 0.5 && Math.abs(state.back.height - SLOT) <= 0.5, `${at}: Back is a 48px box (${state.back.width} x ${state.back.height})`);
    assert.ok(Math.abs(state.back.left - state.bar.left) <= 0.5, `${at}: Back at the left`);
  }
  if (state.right) {
    assert.ok(state.right.width >= SLOT && state.right.height >= SLOT, `${at}: the right button is 48px or more`);
    assert.ok(Math.abs(state.right.right - state.bar.right) <= 0.5, `${at}: the right button at the right`);
    assert.ok(state.text.right <= state.right.left + 0.5, `${at}: the title does not touch the right button`);
  }
  // With neither Back nor a right button both spacers give way equally, so a title stays centred up to the full bar.
  const files = state.right?.width > 200;
  const slot = files ? state.right.width : SLOT;
  const centredRoom = back || state.right ? state.bar.width - 2 * (slot + GAP) : state.bar.width;
  // The empty right spacer gives its room to a long title; a real button does not (nor does its gap).
  const leftRoom = state.bar.width - (back ? SLOT + GAP : 0) - (state.right ? slot + GAP : 0);
  if (state.natural <= centredRoom) {
    assert.equal(state.lines, 1, `${at}: one line`);
    const off = (state.text.left + state.text.right) / 2 - (state.bar.left + state.bar.right) / 2;
    assert.ok(Math.abs(off) <= 1, `${at}: centred in the bar (${off}px off)`);
    return "centred";
  }
  if (files && state.natural <= leftRoom) {
    assert.equal(state.lines, 1, `${at}: one line beside the files`);
    assert.ok(Math.abs(state.text.right - (state.right.left - GAP)) <= 1, `${at}: as near the middle as it can`);
    return "beside";
  }
  // sweep_30b point 43 (23 Dec 2026): with neither Back nor a right button the lines of a wrapped title are centred.
  if (!back && !state.right) {
    const middle = (state.bar.left + state.bar.right) / 2;
    for (const at50 of state.text.middles) assert.ok(Math.abs(at50 - middle) <= 1, `${at}: each line is centred (${at50}, not ${middle})`);
    assert.ok(state.lines >= 2, `${at}: wraps`);
    return "wrapped";
  }
  const start = back ? state.back.right + GAP : state.bar.left;
  for (const left of state.text.lefts) assert.ok(Math.abs(left - start) <= 1, `${at}: starts right after Back (${left}, not ${start})`);
  if (state.natural <= leftRoom) {
    assert.equal(state.lines, 1, `${at}: a title that fits from the left stays on one line (${state.natural}px of ${leftRoom}px)`);
    return "left";
  }
  assert.ok(state.lines >= 2, `${at}: wraps`);
  return "wrapped";
}
