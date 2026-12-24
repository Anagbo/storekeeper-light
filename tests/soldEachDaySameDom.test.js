import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { buildMyMoneyPeriod } from "../src/pos/myMoneyPeriod.js";
import { salesByDay } from "../src/pos/myMoneyBreakdowns.js";
import { loadJsx, render, walk } from "./helpers/renderJsx.js";

// rules_global.busiest_times point 5: Sold each day draws through the shared column chart and its DOM is the
// one it had before. The fixture was written from the component as it stood before the move; write it again
// (SAVE_DOM=1) only when Sold each day itself is changed on purpose.
const FIXTURE = "tests/fixtures/soldEachDayDom.json";
const NOW = new Date("2026-11-18T15:00:00"); // Wednesday
const AMOUNTS = { "2026-11-01": 400, "2026-11-16": 3000, "2026-11-17": 148000, "2026-11-18": 1500, "2026-11-30": 900 };

// Every host element as one line: its depth, name, attributes and own text. No handlers and no React keys.
function domOf(node, depth = 0) {
  if (node == null || typeof node === "boolean" || node === "") return [];
  if (typeof node === "string" || typeof node === "number") return [`${" ".repeat(depth)}${JSON.stringify(String(node))}`];
  if (Array.isArray(node)) return node.flatMap((child) => domOf(child, depth));
  if ("rendered" in node) return domOf(node.rendered, depth);
  if (typeof node.type !== "string") return domOf(node.props?.children, depth);
  const attributes = Object.entries(node.props ?? {})
    .filter(([name, value]) => name !== "children" && value !== undefined && typeof value !== "function")
    .sort(([left], [right]) => (left < right ? -1 : 1))
    .map(([name, value]) => ` ${name}=${JSON.stringify(value)}`);
  return [`${" ".repeat(depth)}<${node.type}${attributes.join("")}>`, ...domOf(node.props?.children, depth + 1)];
}

const one = (view, attribute) => [...walk(view.tree)].find((node) => typeof node.type === "string" && node.props?.[attribute] !== undefined);

async function states() {
  const { SoldEachDay } = await loadJsx("src/pos/MyMoneyBreakdowns.jsx");
  const result = {};
  const show = (name, kind, { props = {}, custom, act } = {}) => {
    const days = salesByDay([], buildMyMoneyPeriod(kind, NOW, custom)).map((day) => ({ ...day, pesewas: AMOUNTS[day.day] ?? 0 }));
    const view = render({ type: SoldEachDay, props: { daily: { days }, hidden: false, ...props } });
    if (act) {
      act(view);
      view.rerender();
    }
    result[name] = domOf(view.tree);
  };
  const arrow = (view) => one(view, "data-chart").props.onKeyDown({ key: "ArrowRight", preventDefault() {} });
  const toggle = (view) => one(view, "data-list-toggle").props.onClick();
  show("month", "month");
  show("month, a day picked", "month", { act: arrow });
  show("week", "week");
  show("week, wide, a day picked", "week", { props: { wide: true, className: "flex-1" }, act: arrow });
  show("week, as a list", "week", { act: toggle });
  show("one day", "day");
  show("one day, as a list", "day", { act: toggle });
  show("15 days", "custom", { custom: { from: "2026-11-01", to: "2026-11-15" } });
  show("16 days", "custom", { custom: { from: "2026-11-01", to: "2026-11-16" } });
  show("32 days", "custom", { custom: { from: "2026-10-18", to: "2026-11-18" } });
  show("Hide amounts", "week", { props: { hidden: true } });
  return result;
}

test("Sold each day: the same DOM as before the move, for a month, a week and a single day", async () => {
  const now = await states();
  if (process.env.SAVE_DOM) writeFileSync(FIXTURE, `${JSON.stringify(now, null, 1)}\n`);
  // Palette runs 1 and 3 (20 Dec 2026): bar, edge and focus ring colours got names (the same colours). Only these
  // classes may differ from the saved DOM.
  const before = JSON.parse(readFileSync(FIXTURE, "utf8").replaceAll(" bg-[#03543F]", " bg-chart-main").replaceAll(" bg-[#94A3B8]", " bg-chart-empty").replaceAll("border-[#E2E8F0]", "border-edge").replaceAll("border-[#CBD5E1]", "border-edge-strong").replaceAll("outline-emerald-800", "outline-primary-ring").replaceAll("ring-[#03543F]/40", "ring-primary-alt/40")
    // sweep_30b (23 Dec 2026): point 1, the outline of Show more is #94A3B8; point 43, its row is the shared ListButtons
    // (the same classes in another order).
    .replaceAll("border! border-edge-strong!", "border! border-edge-deep!").replaceAll("mt-3 flex w-full min-w-0 flex-wrap gap-2", "flex w-full min-w-0 flex-wrap gap-2 mt-3")
    // row_stripes (24 Dec 2026): every second row of the list is tinted.
    .replaceAll('<ul className=\\"flex min-w-0 flex-col', '<ul className=\\"row-stripes flex min-w-0 flex-col'));
  assert.deepEqual(Object.keys(now), Object.keys(before));
  for (const name of Object.keys(before)) assert.deepEqual(now[name], before[name], name);
});

test("Sold each day: what was picked and the open list are still there after Hide amounts is turned on and off", async () => {
  const { SoldEachDay } = await loadJsx("src/pos/MyMoneyBreakdowns.jsx");
  const props = { daily: { days: [{ day: "2026-11-16", pesewas: 100 }, { day: "2026-11-17", pesewas: 200 }] }, hidden: false };
  const view = render({ type: SoldEachDay, props });
  one(view, "data-list-toggle").props.onClick();
  view.rerender();
  const listed = domOf(view.tree);
  props.hidden = true;
  view.rerender();
  assert.equal(one(view, "data-day-list"), undefined);
  props.hidden = false;
  view.rerender();
  assert.deepEqual(domOf(view.tree), listed);
});
