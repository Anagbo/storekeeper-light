import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { findBack, screenHeader } from "./helpers/screenHeader.js";
import { weightRole } from "./helpers/weights.js";

// rules_global.screen_hierarchy: the shared header row, section heading and card title (src/pos/ScreenHeader.jsx).
// How the title sits (centred, left, wrapped) is measured in tests/screenHeaderEdge.test.js.
const classes = (node) => node.props.className.split(/\s+/);

test("ScreenHeader: Back is the arrow alone in a 48px box named Back, then the title, then the right slot", async () => {
  const { ScreenHeader } = await loadJsx("src/pos/ScreenHeader.jsx");
  let backs = 0;
  const view = render({ type: ScreenHeader, props: { title: "My money", onBack: () => { backs += 1; }, titleProps: { id: "the-title" } } });
  const { bar, title, heading, back } = screenHeader(view.tree);
  assert.equal(title, "My money");
  assert.equal(heading.props.id, "the-title");
  assert.equal(weightRole(heading), "title");
  assert.equal(textOf(back).trim(), "", "no visible word");
  assert.ok([...walk(back)].some((node) => node.type === "svg"), "the arrow");
  for (const cls of ["h-12", "w-12"]) assert.ok(classes(back).includes(cls), cls);
  for (const cls of ["h-[52px]", "px-4"]) assert.ok(!classes(back).includes(cls), `no ${cls}`);
  back.props.onClick();
  assert.equal(backs, 1);
  const spacers = [...walk(bar)].filter((node) => node.props?.["data-header-spacer"] !== undefined && typeof node.type === "string");
  assert.deepEqual(spacers.map((node) => node.props["data-header-spacer"]), ["right"], "an empty right slot is a spacer");
});

test("ScreenHeader: a right button replaces the spacer; with no onBack there is no Back and the title stays centred", async () => {
  const { ScreenHeader } = await loadJsx("src/pos/ScreenHeader.jsx");
  const view = render({ type: ScreenHeader, props: { title: "My money", right: { type: "button", props: { "data-eye": "" } } } });
  assert.equal(findBack(view.tree), undefined);
  const sides = [...walk(view.tree)].filter((node) => typeof node.type === "string" && node.props?.["data-header-spacer"]).map((node) => node.props["data-header-spacer"]);
  assert.deepEqual(sides, ["left"]);
  assert.ok([...walk(view.tree)].some((node) => node.props?.["data-eye"] !== undefined));
});

test("SectionHeading is a 22px h2 and CardTitle 18px, both the title weight", async () => {
  const { SectionHeading, CardTitle } = await loadJsx("src/pos/ScreenHeader.jsx");
  const host = (type, props) => [...walk(render({ type, props }).tree)].find((node) => typeof node.type === "string");
  const section = host(SectionHeading, { children: "Sales" });
  assert.equal(section.type, "h2");
  assert.ok(classes(section).includes("text-[22px]"));
  assert.equal(weightRole(section), "title");
  const card = host(CardTitle, { children: "Money in" });
  assert.equal(card.type, "h3");
  assert.ok(classes(card).includes("text-[18px]"));
  assert.equal(weightRole(card), "title");
  assert.equal(host(CardTitle, { as: "p", children: "Money in" }).type, "p");
});
