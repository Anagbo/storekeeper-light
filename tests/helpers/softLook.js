import assert from "node:assert/strict";

// The soft look (rules_global.visual_system, 17 Dec 2026), asserted through computed style in real Edge:
//   1. no 2px dark border at rest on a control (a transparent border is fine: it keeps the size when the
//      control is selected and gets its 2px dark-green border);
//   2. a secondary control is the secondary tint #EEF5F0 with #064E3B text;
//   3. a focus ring is present on focus.
// Tests that used to assert "border-2 border-[#0F172A]" on a button, chip or tile call these instead.

export const TINT_BG = "rgb(238, 245, 240)";
export const TINT_TEXT = "rgb(6, 78, 59)";
export const READ_ONLY_TILE_BG = "rgb(241, 245, 249)";
export const DISABLED_BG = "rgb(226, 232, 240)";
export const DISABLED_TEXT = "rgb(100, 116, 139)";

const SIDES = ["Top", "Right", "Bottom", "Left"];

// Evaluates in the page: the computed look of the first element matching `selector` (or of the element
// `pick` returns, as a function source), at rest (it takes no focus).
export const lookOf = (selector) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return null;
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const side = (s) => ({ width: parseFloat(cs["border" + s + "Width"]), style: cs["border" + s + "Style"], color: cs["border" + s + "Color"] });
  return { bg: cs.backgroundColor, color: cs.color, top: side("Top"), right: side("Right"), bottom: side("Bottom"), left: side("Left"), radius: cs.borderTopLeftRadius, padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft], height: r.height, width: r.width };
})()`;

// The same for a list of elements: `selector` matches many; returns the looks in document order (visible ones).
export const looksOf = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.offsetParent).map((el) => {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const side = (s) => ({ width: parseFloat(cs["border" + s + "Width"]), style: cs["border" + s + "Style"], color: cs["border" + s + "Color"] });
  return { text: (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim(), bg: cs.backgroundColor, color: cs.color, top: side("Top"), right: side("Right"), bottom: side("Bottom"), left: side("Left"), radius: cs.borderTopLeftRadius, padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft], height: r.height, width: r.width };
})`;

const channels = (color) => (color.match(/[\d.]+/g) ?? []).map(Number);
const luminance = (color) => {
  const [r, g, b] = channels(color).slice(0, 3).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const invisible = (side) => side.width === 0 || side.style === "none" || channels(side.color)[3] === 0;

// A dark border is one with a relative luminance under 0.25 (#0F172A, slate-600, emerald-950, #64748B).
export function darkBorderWidth(look) {
  return Math.max(0, ...SIDES.map((s) => look[s.toLowerCase()]).map((side) => (invisible(side) || luminance(side.color) >= 0.25 ? 0 : side.width)));
}

export function assertNoDarkBorderAtRest(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.ok(darkBorderWidth(look) < 2, `${label}: no 2px dark border at rest (border ${JSON.stringify(look.top)})`);
}

export function assertSecondaryTint(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.equal(look.bg, TINT_BG, `${label}: the secondary tint fill`);
  assert.equal(look.color, TINT_TEXT, `${label}: dark-green text on the tint`);
  assertNoDarkBorderAtRest(look, label);
}

// For tests that read one flat record ({ bg, color, border: borderTopColor, borderWidth: borderTopWidth }):
// the same rule as assertSecondaryTint, without the four-side look.
export function assertTintFlat(flat, label) {
  const side = { width: parseFloat(flat.borderWidth), style: "solid", color: flat.border };
  assertSecondaryTint({ bg: flat.bg, color: flat.color, top: side, right: side, bottom: side, left: side }, label);
}

// A secondary control that is disabled is the disabled grey, clearly not the tint.
export function assertDisabledGrey(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.notEqual(look.bg, TINT_BG, `${label}: disabled is not the tint`);
  assert.equal(look.bg, DISABLED_BG, `${label}: the disabled grey fill`);
  assert.equal(look.color, DISABLED_TEXT, `${label}: the disabled muted text`);
}

// The tint must not be the read-only soft tile colour (#F1F5F9).
export function assertTintIsNotReadOnlyTile() {
  assert.notEqual(TINT_BG, READ_ONLY_TILE_BG);
  const [a, b] = [channels(TINT_BG), channels(READ_ONLY_TILE_BG)];
  assert.ok(a[1] - a[0] >= 6 && a[1] - a[2] >= 4, "the tint stays visibly green");
  assert.ok(b[2] > b[1] && b[1] > b[0], "the read-only tile stays grey-blue");
}

// A selected chip or tile: 2px dark-green border, never colour alone.
export function assertSelectedLook(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.ok(look.top.width >= 2, `${label}: selected keeps its 2px border`);
  assert.equal(look.top.color, "rgb(3, 84, 63)", `${label}: the dark-green border`);
}

// Focus ring: reaches the element with real Tab key presses (so :focus-visible applies, as for a keyboard
// user), then reads its outline.
export async function readFocusRing(app, selector) {
  const target = JSON.stringify(selector);
  await app.evaluate(`(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); return true; })()`);
  for (let press = 0; press < 80; press += 1) {
    await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const ring = await app.evaluate(`(() => {
      const el = document.querySelector(${target});
      if (!el || document.activeElement !== el) return null;
      const cs = getComputedStyle(el);
      return { width: parseFloat(cs.outlineWidth), style: cs.outlineStyle, color: cs.outlineColor, focused: true };
    })()`);
    if (ring) return ring;
  }
  return { focused: false };
}

export function assertFocusRing(ring, label) {
  assert.ok(ring && ring.focused, `${label}: the control took focus`);
  assert.ok(ring.width >= 2 && ring.style !== "none", `${label}: a focus ring of 2px or more is present (${ring.width}px ${ring.style})`);
}
