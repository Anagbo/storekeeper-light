import assert from "node:assert/strict";
import { test } from "node:test";
import { loadJsx, render, textOf, walk } from "./helpers/renderJsx.js";
import { hasRole } from "./helpers/themeColours.js";

// Wiring 74, rule “Wrong PIN, unknown number and locked user…”, COLOUR (phone test 1, 12 Dec 2026):
// after a wrong PIN only the first line is red with its icon; the helper lines ("If you were removed…",
// "If your shop’s server was reset…") are in the dark body colour, same size, 4px apart, no icon, inside
// the same alert region so every line is announced. Other failures keep their one red line.

const { AuthFailureLine } = await loadJsx("tests/helpers/signInParts.jsx");
const FIRST = "Check the number and PIN, or try again in 15 minutes.";
const REMOVED = "If you were removed from this shop, ask your owner.";
const RESET = "If your shop’s server was reset, ask your owner.";

function lines(props) {
  const view = render({ type: AuthFailureLine, props: { failure: { kind: "wrong" }, id: "sign-in-error", refused: "auth.refused.signIn", wrongNote: "auth.removedAskOwner", ...props } });
  const nodes = [...walk(view.tree)];
  const region = nodes.find((node) => node.props?.role === "alert");
  const inRegion = [...walk(region)];
  const first = inRegion.find((node) => node.props?.["data-auth-error-first"] !== undefined);
  const helpers = inRegion.filter((node) => node.props?.["data-auth-helper-note"] !== undefined);
  const icons = (node) => [...walk(node)].filter((child) => typeof child.type === "function" || typeof child.type === "object").filter((child) => child.props?.["aria-hidden"] === "true");
  return { view, nodes, region, first, helpers, icons };
}

test("a non-owner number: the first line red with its icon, two helper lines dark with no icon, all in one alert", () => {
  const { nodes, region, first, helpers, icons } = lines({ wrongExtraNote: "auth.resetAskOwner" });
  assert.equal(nodes.filter((node) => node.props?.role === "alert").length, 1, "one alert region");
  assert.equal(region.props.id, "sign-in-error", "the PIN boxes still point at the whole region");
  assert.equal(textOf(region), FIRST + REMOVED + RESET);
  assert.equal(textOf(first), FIRST);
  assert.ok(hasRole(first, "text-status-error"));
  assert.ok(icons(first).length >= 1, "the first line has its icon");
  assert.deepEqual(helpers.map(textOf), [REMOVED, RESET]);
  for (const helper of helpers) {
    assert.match(helper.props.className, /text-\[#0F172A\]/, "dark body text");
    assert.match(helper.props.className, /text-\[17px\]/, "same size");
    assert.match(helper.props.className, /\bfont-body\b/);
    assert.doesNotMatch(helper.props.className, /B91C1C|rose|status-red|status-error/, "not red");
    assert.equal(icons(helper).length, 0, "no icon");
  }
  assert.match(region.props.className, /\bgap-1\b/, "4px between lines");
});

test("the owner's number: one helper line (the reconnect block is the screen's own, unchanged)", () => {
  const { region, first, helpers } = lines({});
  assert.equal(textOf(region), FIRST + REMOVED);
  assert.ok(hasRole(first, "text-status-error"));
  assert.deepEqual(helpers.map(textOf), [REMOVED]);
});

test("other failures keep one red line with no helper lines", () => {
  const view = render({ type: AuthFailureLine, props: { failure: { kind: "tooManyAttempts" }, id: "x", refused: "auth.refused.signIn", wrongNote: "auth.removedAskOwner", wrongExtraNote: "auth.resetAskOwner" } });
  const alert = [...walk(view.tree)].find((node) => node.props?.role === "alert");
  assert.ok(hasRole(alert, "text-status-error"));
  assert.equal([...walk(view.tree)].some((node) => node.props?.["data-auth-helper-note"] !== undefined), false);
});
