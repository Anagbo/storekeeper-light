import assert from "node:assert/strict";

// layout_v2 point 5 (V2-3b, five slots) in real Edge: the bar's slots, the Sell circle and what lies around it,
// read in one go. THE FLOAT NEVER COVERS ANYTHING: the circle's box (with its 3px mint ring when Sell is active)
// overlaps no visible button, link, field, radio, tile or text outside the bar, clipped to what really shows
// (a card scrolled out of the page area is not under the circle); a tap at the circle's centre lands on Sell.
export const CIRCLE_STATE = `(() => {
  document.getAnimations().forEach((a) => { try { a.finish(); } catch {} });
  const nav = document.querySelector("[data-tab-bar]");
  if (!nav || !nav.getClientRects().length) return { bar: false };
  const box = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height });
  const circleEl = nav.querySelector("[data-sell-circle]");
  const sell = nav.querySelector("[data-sell-slot]");
  const label = nav.querySelector("[data-sell-label]");
  const c = circleEl.getBoundingClientRect();
  const n = nav.getBoundingClientRect();
  const active = sell.getAttribute("aria-current") === "page";
  const ring = active ? 3 : 0;
  const zone = { left: c.left - ring, right: c.right + ring, top: c.top - ring, bottom: c.bottom + ring };
  // What of a box really shows: cut by every ancestor that clips (the page area's scroll box, a card's overflow).
  const shown = (el, r) => {
    let v = { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    for (let up = el.parentElement; up && up !== document.body; up = up.parentElement) {
      const cs = getComputedStyle(up);
      if (cs.overflowX === "visible" && cs.overflowY === "visible") continue;
      const u = up.getBoundingClientRect();
      v = { left: Math.max(v.left, u.left), right: Math.min(v.right, u.right), top: Math.max(v.top, u.top), bottom: Math.min(v.bottom, u.bottom) };
    }
    return v;
  };
  // A box meets the circle when part of it is inside the circle's zone AND, at some point of that part, it is what
  // shows there under the bar (a tile drawn behind the sticky Sell bar is not under the circle: the bar is).
  const meets = (v, el) => {
    const i = { left: Math.max(v.left, zone.left), right: Math.min(v.right, zone.right), top: Math.max(v.top, zone.top), bottom: Math.min(v.bottom, zone.bottom) };
    if (i.right - i.left <= 0.5 || i.bottom - i.top <= 0.5) return false;
    for (const fx of [0.1, 0.5, 0.9]) for (const fy of [0.1, 0.5, 0.9]) {
      const under = document.elementsFromPoint(i.left + (i.right - i.left) * fx, i.top + (i.bottom - i.top) * fy).find((x) => !nav.contains(x) && !x.matches("[data-tab-float-space]"));
      if (under && (el.contains(under) || under.contains(el))) return true;
    }
    return false;
  };
  const visible = (el) => el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest("[aria-hidden=true]");
  const covered = [];
  for (const el of document.querySelectorAll("button, a[href], input, select, textarea, [role=radio], [role=tab], [data-item-tile]")) {
    if (nav.contains(el) || !visible(el)) continue;
    if (meets(shown(el, el.getBoundingClientRect()), el)) covered.push((el.getAttribute("aria-label") || el.textContent).replace(/\\s+/g, " ").trim().slice(0, 60) || el.tagName);
  }
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (!node.textContent.trim() || !parent || nav.contains(parent) || !visible(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    for (const r of range.getClientRects()) if (meets(shown(parent, r), parent)) { covered.push("text: " + node.textContent.trim().slice(0, 60)); break; }
  }
  const cx = c.left + c.width / 2, cy = c.top + c.height / 2;
  const slots = [...nav.querySelectorAll("button")].map((b) => ({ tab: b.getAttribute("data-tab"), current: b.getAttribute("aria-current"), ...box(b.getBoundingClientRect()) }));
  const badge = nav.querySelector("[data-sell-badge]");
  const float = document.querySelector("[data-tab-float-space]");
  const page = document.querySelector("[data-page-area]");
  return {
    bar: true, width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    nav: box(n), circle: box(c), active, label: box(label.getBoundingClientRect()),
    // Bold in the bar is the button weight, 600 (styles.css --font-weight-button), as on the active tabs.
    labelBold: Number(getComputedStyle(label).fontWeight) >= 600, labelColour: getComputedStyle(label).color,
    ringShadow: getComputedStyle(circleEl).boxShadow, slots,
    centreHitsSell: sell.contains(document.elementFromPoint(cx, cy)),
    centreInSheet: Boolean(document.elementFromPoint(cx, cy)?.closest("[role=dialog]")),
    badge: badge ? { kind: badge.getAttribute("data-sell-badge"), inCircle: circleEl.contains(badge), ...box(badge.getBoundingClientRect()) } : null,
    floatTop: float ? float.getBoundingClientRect().top : null,
    pageBottom: page ? page.getBoundingClientRect().bottom : null,
    covered
  };
})()`;

// The hard checks of the five-slot bar on one screen (layout_v2 points 5 and 14). `tabs`: the data-tab values the
// bar must show, in order; `current`: the slot that must carry aria-current (or null). `underSheet` (25, the
// Collect sheet over Home): the sheet lies over the bar, so the circle is under it and covers nothing there.
export function checkCircle(s, at, { tabs, current, underSheet = false }) {
  assert.ok(s.bar, `${at}: the bar shows`);
  // First what the circle covers (its own rule, whatever its size or float).
  if (underSheet) {
    assert.ok(s.centreInSheet && !s.centreHitsSell, `${at}: the sheet lies over the circle (a tap there is the sheet's)`);
  } else {
    assert.ok(s.centreHitsSell, `${at}: a tap at the circle's centre lands on Sell`);
    assert.deepEqual(s.covered, [], `${at}: the circle covers nothing`);
  }
  assert.deepEqual(s.slots.map((slot) => slot.tab), tabs, `${at}: the slots, in order`);
  assert.deepEqual(s.slots.filter((slot) => slot.current === "page").map((slot) => slot.tab), current ? [current] : [], `${at}: aria-current on ${current}`);
  for (const slot of s.slots) assert.ok(slot.width >= 48 && slot.height >= 48, `${at}: ${slot.tab} is 48px or more (${slot.width}x${slot.height})`);
  const sell = s.slots.find((slot) => slot.tab === "Sell");
  const centre = (r) => r.left + r.width / 2;
  assert.ok(Math.abs(centre(sell) - s.width / 2) < 0.6, `${at}: Sell is exactly in the centre (${centre(sell)} vs ${s.width / 2})`);
  assert.ok(Math.abs(centre(s.circle) - s.width / 2) < 0.6, `${at}: the circle is exactly in the centre (${centre(s.circle)})`);
  assert.ok(Math.abs(sell.width - s.width / 5) < 0.6, `${at}: Sell takes a fifth of the bar (${sell.width})`);
  for (const side of [s.slots.filter((slot) => slot.right <= sell.left + 0.5), s.slots.filter((slot) => slot.left >= sell.right - 0.5)]) {
    for (const slot of side) assert.ok(Math.abs(slot.width - side[0].width) < 0.6, `${at}: the tabs on one side of Sell share it equally (${side.map((t) => t.width)})`);
  }
  assert.ok(Math.abs(s.circle.width - 44) < 0.6 && Math.abs(s.circle.height - 44) < 0.6, `${at}: the circle is 44px across (${s.circle.width}x${s.circle.height})`);
  assert.ok(Math.abs(s.nav.top - s.circle.top - 8) < 0.6, `${at}: the circle floats 8px above the bar (${s.nav.top - s.circle.top})`);
  assert.ok(s.nav.bottom - s.label.bottom >= 5.5, `${at}: 6px or more under the Sell label (${s.nav.bottom - s.label.bottom})`);
  assert.ok(s.label.top >= s.circle.bottom - 0.5, `${at}: the Sell label is under the circle`);
  assert.ok(s.floatTop !== null && s.pageBottom <= s.floatTop + 0.5 && s.floatTop <= s.circle.top + 0.5, `${at}: the page area ends above the circle (${s.pageBottom}, ${s.floatTop}, ${s.circle.top})`);
  assert.ok(s.scrollWidth <= s.width, `${at}: nothing scrolls sideways (${s.scrollWidth})`);
  if (s.active) {
    assert.match(s.ringShadow, /rgb\(209, 250, 229\) 0px 0px 0px 3px/, `${at}: the active circle has the 3px mint ring`);
    assert.ok(s.labelBold && s.labelColour === "rgb(6, 78, 59)", `${at}: the active Sell label is bold dark green (${s.labelColour})`);
  } else assert.equal(s.ringShadow, "none", `${at}: no mint ring when Sell is not active`);
}
