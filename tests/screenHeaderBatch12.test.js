import "fake-indexeddb/auto";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { findBack, screenHeader } from "./helpers/screenHeader.js";
import { loadJsx, render, setLiveQuery, textOf, walk } from "./helpers/renderJsx.js";

globalThis.HTMLElement ??= class {};
setLiveQuery(() => []);

// rules_global.screen_hierarchy, roll-out batch 12: the start problem screen, the sign-in family (AuthPage) and the
// Setup screens draw the shared ScreenHeader (icon-only Back with the accessible name Back, the title centred and an
// h1) or have no Back where the bottom row or the first step has none. Position and size are checked in Edge
// (screenHeaderBatch12Edge).
const noop = () => {};
const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
const headerOf = (tree) => screenHeader(tree);

test("the start problem screen: shared header, no Back, same words", async () => {
  const module = await loadJsx("src/App.jsx");
  const header = headerOf(render({ type: module.StartProblem, props: { onTryAgain: noop } }).tree);
  assert.equal(header.title, "We couldn’t open your shop on this phone.");
  assert.equal(header.back, undefined, "no Back");
  assert.ok([...walk(header.bar)].some((node) => node.props?.["data-header-spacer"] === "left"), "a left spacer keeps the title centred");
});

test("the sign-in family (AuthPage): shared header, Back only when there is one, Back has the accessible name and no word", async () => {
  const module = await loadJsx("src/pos/AuthForm.jsx");
  const withBack = headerOf(render({ type: module.AuthPage, props: { title: "Sign in", onBack: noop, children: null } }).tree);
  assert.equal(withBack.title, "Sign in");
  assert.ok(findBack(withBack.bar), "Back found by its accessible name");
  assert.equal(textOf(findBack(withBack.bar)).trim(), "", "Back shows no word");
  const without = headerOf(render({ type: module.AuthPage, props: { title: "Choose a PIN", children: null } }).tree);
  assert.equal(without.back, undefined, "no Back");
  const action = headerOf(render({ type: module.AuthPage, props: { title: "Choose a PIN", action: "Sign out", children: null } }).tree);
  assert.ok([...walk(action.bar)].some((node) => node.props?.["data-header-right"] !== undefined), "the header action sits in the right slot");
});

test("the Setup screens use the shared header; the group names are section headings", async () => {
  const module = await loadJsx("src/pos/FirstRunScreens.jsx");
  const what = headerOf(render({ type: module.WhatDoYouSell, props: { selected: [], onSelectedChange: noop, onBack: noop, onNavigate: noop, onCompleteSetup: noop } }).tree);
  assert.equal(what.title, "What do you sell?");
  assert.ok(findBack(what.bar), "Back found by its accessible name");
  const more = render({ type: module.MoreCategories, props: { selected: [], onSelectedChange: noop, onBack: noop, onDone: noop } }).tree;
  assert.equal(headerOf(more).title, "More categories");
  assert.ok([...walk(more)].some((node) => node.props?.["data-section-heading"] !== undefined), "the group names are section headings");
});

test("the source: no Setup, sign-in or start screen draws its own Back or title", () => {
  for (const file of ["pos/SetupScreens.jsx", "pos/FirstRunScreens.jsx","pos/AuthForm.jsx", "App.jsx"]) {
    const source = read(file).replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(source, /<PosBackButton\b/, `${file}: no own Back button`);
    assert.doesNotMatch(source, /<h1\b/, `${file}: no own h1`);
    assert.doesNotMatch(source, /\bfont-title\b/, `${file}: no own title text`);
  }
  assert.match(read("pos/SignInScreens.jsx"), /<CardTitle as="h2" id="reconnect-offer-title">/);
});
