import assert from "node:assert/strict";

// The soft look (rules_global.visual_system, 17 Dec 2026), asserted through computed style in real Edge:
//   1. no 2px dark border at rest on a control (a transparent border is fine: it keeps the size when the
//      control is selected and gets its 2px dark-green border);
//   2. a secondary control is white with a 1px #94A3B8 line and #064E3B text (16b a, 17 Dec 2026: the
//      owner chose white over the earlier pale green tint #EEF5F0, which is no longer used for any control);
//   3. a focus ring is present on focus.
// Tests that used to assert "border-2 border-[#0F172A]" on a button, chip or tile call these instead.
// The names keep "tint" (TINT_BG, assertSecondaryTint): they mean "the secondary look", now white.

export const TINT_BG = "rgb(255, 255, 255)";
export const TINT_TEXT = "rgb(6, 78, 59)";
export const SECONDARY_LINE = "rgb(148, 163, 184)"; // sweep_30b point 1 (23 Dec 2026); was #CBD5E1
export const OLD_TINT_BG = "rgb(238, 245, 240)";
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
  return { bg: cs.backgroundColor, color: cs.color, shadow: cs.boxShadow, top: side("Top"), right: side("Right"), bottom: side("Bottom"), left: side("Left"), radius: cs.borderTopLeftRadius, padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft], height: r.height, width: r.width };
})()`;

// The same for a list of elements: `selector` matches many; returns the looks in document order (visible ones).
export const looksOf = (selector) => `[...document.querySelectorAll(${JSON.stringify(selector)})].filter((el) => el.offsetParent).map((el) => {
  const cs = getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const side = (s) => ({ width: parseFloat(cs["border" + s + "Width"]), style: cs["border" + s + "Style"], color: cs["border" + s + "Color"] });
  return { text: (el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim(), bg: cs.backgroundColor, color: cs.color, shadow: cs.boxShadow, top: side("Top"), right: side("Right"), bottom: side("Bottom"), left: side("Left"), radius: cs.borderTopLeftRadius, padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft], height: r.height, width: r.width };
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
  assert.equal(look.bg, TINT_BG, `${label}: the secondary fill is white`);
  assert.equal(look.color, TINT_TEXT, `${label}: dark-green text`);
  for (const s of SIDES) {
    const side = look[s.toLowerCase()];
    assert.equal(side.width, 1, `${label}: a 1px hairline (${s} ${side.width}px)`);
    assert.equal(side.color, SECONDARY_LINE, `${label}: the #94A3B8 line (${s} ${side.color})`);
  }
  assertNoDarkBorderAtRest(look, label);
}

// For tests that read one flat record ({ bg, color, border: borderTopColor, borderWidth: borderTopWidth }):
// the same rule as assertSecondaryTint, without the four-side look.
export function assertTintFlat(flat, label) {
  const side = { width: parseFloat(flat.borderWidth), style: flat.borderStyle ?? "solid", color: flat.border };
  assertSecondaryTint({ bg: flat.bg, color: flat.color, top: side, right: side, bottom: side, left: side }, label);
}

// A secondary control that is disabled is the disabled grey, clearly not the tint.
export function assertDisabledGrey(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.notEqual(look.bg, TINT_BG, `${label}: disabled is not the tint`);
  assert.equal(look.bg, DISABLED_BG, `${label}: the disabled grey fill`);
  assert.equal(look.color, DISABLED_TEXT, `${label}: the disabled muted text`);
}

// The secondary fill must not be the read-only soft tile colour (#F1F5F9), and the old pale tint is gone.
export function assertTintIsNotReadOnlyTile() {
  assert.notEqual(TINT_BG, READ_ONLY_TILE_BG);
  assert.notEqual(TINT_BG, OLD_TINT_BG);
  const b = channels(READ_ONLY_TILE_BG);
  assert.ok(b[2] > b[1] && b[1] > b[0], "the read-only tile stays grey-blue");
}

// The px of a line drawn just inside the border (Tailwind inset-ring), read from a computed box-shadow.
export const insetLine = (shadow) => Number(/0px 0px 0px (\d+)px inset/.exec(shadow ?? "")?.[1] ?? 0);

// A selected chip or tile: a 2px dark-green line, never colour alone. sweep_30b point 3 (23 Dec 2026): a chip draws
// it as the 1px border plus 1px inside it, so its words do not move; a payment tile keeps the 2px border.
export function assertSelectedLook(look, label) {
  assert.ok(look, `${label}: the control is on the page`);
  assert.ok(look.top.width + insetLine(look.shadow) >= 2, `${label}: selected keeps its 2px line`);
  assert.equal(look.top.color, "rgb(3, 84, 63)", `${label}: the dark-green border`);
}

// Focus ring: reaches the element with real Tab key presses (so :focus-visible applies, as for a keyboard
// user), then reads its outline.
export async function readFocusRing(app, selector, { onParent = false } = {}) {
  const target = JSON.stringify(selector);
  await app.evaluate(`(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); return true; })()`);
  for (let press = 0; press < 80; press += 1) {
    await app.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await app.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    const ring = await app.evaluate(`(() => {
      const el = document.querySelector(${target});
      if (!el || document.activeElement !== el) return null;
      const cs = getComputedStyle(${onParent} ? el.parentElement : el);
      return { width: parseFloat(cs.outlineWidth), style: cs.outlineStyle, color: cs.outlineColor, shadow: cs.boxShadow, focused: true };
    })()`);
    if (ring) return ring;
  }
  return { focused: false };
}

export function assertFocusRing(ring, label) {
  assert.ok(ring && ring.focused, `${label}: the control took focus`);
  assert.ok(ring.width >= 2 && ring.style !== "none", `${label}: a focus ring of 2px or more is present (${ring.width}px ${ring.style})`);
}

// ---- Run 2 (17 Dec 2026): item tiles, fields, chips ----

export const AVATAR_BG = "rgb(227, 244, 234)";
export const HAIRLINE = "rgb(226, 232, 240)";
export const FIELD_BORDER = "rgb(100, 116, 139)";

// An item tile read in the page (data-item-tile): its box, border, avatar, price, name lines and stock chip.
export const TILE_PROBE = `[...document.querySelectorAll("[data-item-tile]")].filter((t) => t.offsetParent).map((t) => {
  const cs = getComputedStyle(t); const r = t.getBoundingClientRect();
  const av = [t.querySelector("[data-tile-avatar]")].find((el) => el?.getClientRects().length); const avs = av && getComputedStyle(av); const avr = av?.getBoundingClientRect();
  const name = t.querySelector("[data-tile-name]"); const chip = t.querySelector("[data-stock-chip]"); const price = t.querySelector("[data-tile-price]");
  // The lines shown, whether a longer name ends in … (a clamp that hides the rest), and the lines the whole name needs.
  const ns = getComputedStyle(name); const lineOf = () => Math.round(name.getBoundingClientRect().height / parseFloat(getComputedStyle(name).lineHeight));
  const nameLines = lineOf(); const nameEllipsis = ns.webkitLineClamp !== "none" && ns.overflowY === "hidden";
  const kept = name.getAttribute("style"); name.style.webkitLineClamp = "none"; name.style.display = "block"; const nameNeeds = lineOf();
  if (kept === null) name.removeAttribute("style"); else name.setAttribute("style", kept);
  return { nameLines, nameEllipsis, nameNeeds, name: t.dataset.itemTile, left: Math.round(r.left), top: r.top, bottom: r.bottom, height: r.height, width: r.width,
    borderWidth: parseFloat(cs.borderTopWidth), borderColor: cs.borderTopColor, bg: cs.backgroundColor, radius: cs.borderTopLeftRadius,
    screen: innerWidth,
    avatar: av ? { w: avr.width, h: avr.height, radius: avs.borderTopLeftRadius, bg: avs.backgroundColor, color: avs.color } : null,
    priceColor: getComputedStyle(price).color,
    nameCut: name.scrollHeight > name.clientHeight + 1, nameOverflow: name.scrollWidth > name.clientWidth + 0.5,
    chip: chip ? { h: chip.getBoundingClientRect().height, whiteSpace: getComputedStyle(chip).whiteSpace, lineH: parseFloat(getComputedStyle(chip).lineHeight), cut: chip.scrollWidth > chip.clientWidth + 0.5 } : null,
    badge: Boolean(t.querySelector("[data-count-badge]")), overflowX: t.scrollWidth > t.clientWidth + 0.5 };
})`;

// An unselected Sell tile: a 1px #E2E8F0 hairline (never a 2px dark border), no avatar on the phone and the 34px
// tinted one on wide, the price in dark green, a stock chip that never wraps, nothing cut, at least 48px high (62px or more by design).
// sellName: the name of a Sell tile, which sweep_30b point 23 lets end in … after two lines ("Sell tile names at most
// two lines then …"). Every other tile (Stock arrived) keeps the whole name.
export function assertSoftTile(tile, label, { sellName = false } = {}) {
  assert.equal(tile.borderWidth, 1, `${label}: a 1px border`);
  assert.equal(tile.borderColor, HAIRLINE, `${label}: the #E2E8F0 hairline`);
  // The phone Sell grid (below 768px) has no avatar at any width (owner, 22 Dec 2026); wide Sell keeps the 34px one.
  if (tile.screen < 768) {
    assert.equal(tile.avatar, null, `${label}: no avatar on the phone`);
  } else {
    assert.deepEqual([tile.avatar?.w, tile.avatar?.h], [34, 34], `${label}: the avatar is 34px`);
    assert.equal(tile.avatar.bg, AVATAR_BG, `${label}: the avatar tint #E3F4EA`);
    assert.equal(tile.avatar.color, TINT_TEXT, `${label}: the letter is #064E3B`);
    assert.ok(parseFloat(tile.avatar.radius) >= tile.avatar.w / 2, `${label}: the avatar is a circle`);
  }
  assert.equal(tile.priceColor, TINT_TEXT, `${label}: the price is dark green`);
  assert.ok(tile.height >= 62, `${label}: at least 62px high (${tile.height})`);
  if (sellName) {
    assert.ok(tile.nameLines <= 2, `${label}: the name takes at most two lines (${tile.nameLines})`);
    assert.equal(tile.nameCut, tile.nameNeeds > 2, `${label}: the name is cut only when it needs more than two lines (needs ${tile.nameNeeds}, cut ${tile.nameCut})`);
    if (tile.nameCut) assert.equal(tile.nameEllipsis, true, `${label}: a longer name ends in …`);
  } else {
    assert.equal(tile.nameCut, false, `${label}: the name is never cut`);
  }
  assert.equal(tile.overflowX, false, `${label}: nothing past the tile`);
  if (tile.chip) {
    assert.equal(tile.chip.whiteSpace, "nowrap", `${label}: the stock chip never wraps`);
    assert.ok(tile.chip.h < tile.chip.lineH * 1.6 + 8, `${label}: the stock chip is one line (${tile.chip.h}px)`);
    assert.equal(tile.chip.cut, false, `${label}: the stock chip is whole`);
  }
}

// ---- Run 3 (17 Dec 2026): every inline outline ----

// Evaluates in the page: every visible element inside `rootSelector` (default: main and open dialogs) with a
// DARK border of 2px or more AT REST. Colours are read through a canvas (Tailwind gives oklch), dark = relative
// luminance under 0.25. Left out, because the rule keeps them: red (danger, errors) and amber (warnings), and a
// SELECTED control (itself or inside one: aria-pressed, aria-checked, data-selected, aria-current, an item tile
// with its ×N badge), whose 2px
// dark-green border is the selected look. Each hit carries its tag, text, border and data attributes.
export const HEAVY_BORDERS = (rootSelector = "main, [role=dialog], [role=alertdialog]") => `(() => {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgb = (color) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = color; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
  const lum = ([r, g, b]) => [r, g, b].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const warm = ([r, g, b]) => r > g + 30 && r > b + 30;
  const selected = (el) => Boolean(el.closest('[aria-pressed="true"], [aria-checked="true"], [data-selected="true"], [aria-current]') || el.closest("[data-item-tile]")?.querySelector("[data-count-badge]"));
  const roots = [...document.querySelectorAll(${JSON.stringify(rootSelector)})];
  const hits = [];
  for (const el of new Set(roots.flatMap((root) => [root, ...root.querySelectorAll("*")]))) {
    if (!el.getClientRects().length) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === "hidden") continue;
    for (const side of ["Top", "Right", "Bottom", "Left"]) {
      const width = parseFloat(cs["border" + side + "Width"]);
      if (width < 2 || cs["border" + side + "Style"] === "none") continue;
      const c = rgb(cs["border" + side + "Color"]);
      if (c[3] === 0 || lum(c) >= 0.25 || warm(c) || selected(el)) continue;
      const data = Object.fromEntries([...el.attributes].filter((a) => a.name.startsWith("data-")).map((a) => [a.name, a.value]));
      hits.push({ tag: el.tagName.toLowerCase(), text: (el.getAttribute("aria-label") || el.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 50), side, width, color: "rgb(" + c.slice(0, 3).join(", ") + ")", data });
      break;
    }
  }
  return hits;
})()`;

// No dark 2px border at rest on the screen, except the hits `allowed(hit)` names (each allowance is a listed
// exception of the report, for example the tick box of a starter row).
export function assertNoHeavyBorders(hits, label, allowed = () => false) {
  const left = hits.filter((hit) => !allowed(hit));
  assert.deepEqual(left, [], `${label}: no 2px dark border at rest (${left.length} found)`);
}

// A card, row or panel: a 1px #E2E8F0 hairline.
export function assertHairline(look, label) {
  assert.ok(look, `${label}: on the page`);
  assert.equal(look.top.width, 1, `${label}: a 1px border (${look.top.width}px)`);
  assert.equal(look.top.color, HAIRLINE, `${label}: the #E2E8F0 hairline (${look.top.color})`);
}

// A field box: a 1px #64748B border (4.76:1 on white), never 2px or 3px.
export function assertFieldBorder(look, label) {
  assert.ok(look, `${label}: the field is on the page`);
  assert.equal(look.top.width, 1, `${label}: a 1px border (${look.top.width}px)`);
  // slate-500 (#64748B) is computed as oklch(0.554 0.046 257.4) by Tailwind; the hex form is accepted too.
  assert.ok(look.top.color === FIELD_BORDER || /^oklch\(0\.554 0\.046 257/.test(look.top.color), `${label}: the #64748B border (${look.top.color})`);
}
