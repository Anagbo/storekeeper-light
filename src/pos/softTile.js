import { formatGhs } from "../lib/money.js";

// The one soft tile look (rules_global.soft_tiles, 23 Nov 2026): fill #F1F5F9, 20px radius.
// For blocks the owner only reads. Row dividers inside are #E2E8F0 and tags are white. Things the owner
// presses keep a white fill and a border.
// 16b b (17 Dec 2026): the page is the same grey, so a soft tile on the page gains the 1px #E2E8F0 hairline
// (the same edge as the read-only cards of point 15c, CARD_LOOK); its content and inside look are unchanged.
// A soft tile that sits on a white card, sheet or dashed frame uses SOFT_TILE_FILL (no hairline).
export const SOFT_TILE_EDGE = "border border-edge";
export const SOFT_TILE_FILL = "rounded-[20px] bg-light-tile";
export const SOFT_TILE = `${SOFT_TILE_FILL} ${SOFT_TILE_EDGE}`;
export const SOFT_TILE_DIVIDERS = "[&>div]:border-edge";
export const SOFT_TILE_CHIP = "bg-light-tile";
// The secondary look (rules_global.visual_system 16b a, 17 Dec 2026, the owner chose white): the fill,
// line and text of every tappable secondary control (secondary and Back buttons, Menu, unselected chips and
// payment tiles). White #FFFFFF with a 1px #94A3B8 line (sweep_30b point 1; was #CBD5E1), so it shows on the grey page and on a white
// card alike; text #064E3B, bold as before. No dark outline. The one place this look is written.
// The hairline is important (!) on purpose: many controls keep a 2px or 3px transparent frame so the
// selected state (2px dark-green border) does not move them; at rest the 1px line wins over that frame
// without each call site restructuring its widths. With border-box the outer size is unchanged.
export const SECONDARY_FILL = "border! border-edge-deep! bg-white";
export const SECONDARY_TINT = `${SECONDARY_FILL} text-primary-ink`;
// The Sell item tile avatar (rules_global.visual_system point 7, 17 Dec 2026): a 34px circle in a light
// green tint with the item's letter in #064E3B. The only colour added in run 2.
export const AVATAR_TINT = "bg-light-avatar text-on-light";
// A disabled tinted control: the disabled grey with its muted text, clearly not the tint. Its reason line
// (rules_global.disabled_control_reason) stays beside it. No hairline when disabled (the grey as before).
// sweep_30b point 6 (23 Dec 2026): the ONE disabled look, filled grey, on every control (buttons, chips, tiles, keys,
// rows, switches); nothing is faded any more. DISABLED_LOOK is the same look for a component that knows it is off;
// DISABLED_ROW also greys the words inside a row or tile that have a colour of their own.
export const SECONDARY_DISABLED = "disabled:cursor-not-allowed disabled:border-transparent! disabled:bg-[#E2E8F0] disabled:text-[#64748B]";
export const DISABLED_LOOK = "border-transparent bg-[#E2E8F0] text-[#64748B]";
export const DISABLED_ROW = `${SECONDARY_DISABLED} disabled:[&_*]:text-[#64748B]`;
export const DISABLED_FILL = "bg-[#E2E8F0]";

// sweep_30b point 43 (23 Dec 2026): the ONE edge of every sheet that rises from the bottom of the phone (with the grab
// handle, SheetHandle in ScreenHeader.jsx), and the one thin frame of every question laid over a page.
export const SHEET_EDGE = "rounded-t-[28px] border-t border-edge";
export const QUESTION_EDGE = "rounded-[24px] border border-edge";
// The soft hero (rules_global.soft_tiles, Home hero, 24 Nov 2026): Money left today on Home (22) and
// My money (33). Fill #F1F5F9, 24px radius, dark text; label #334155; chips inside are white;
// the eye button is white with a 2px #94A3B8 border. 16b b: on the grey page it has the 1px #E2E8F0 hairline.
export const SOFT_HERO = `rounded-[24px] bg-light-tile ${SOFT_TILE_EDGE} text-[#0F172A]`;
export const SOFT_HERO_LABEL = "text-[#334155]";
export const SOFT_HERO_EYE = "border-edge-deep bg-white text-[#0F172A]";
// The soft hero amount on the phone (Home 22, My money 33): the .amount-fit-hero size (14cqi, 44px at
// most), smaller when a long figure (GH₵1,000,045.00) would not fit the tile width, so it is never cut
// off. Short figures are unchanged. Takes the pesewas; the size comes from the formatted length.
const fitCqi = (pesewas) => `${(100 / (formatGhs(pesewas).length * 0.66)).toFixed(1)}cqi`;
export function phoneHeroSize(pesewas) {
  return `clamp(1.0625rem, min(14cqi, ${fitCqi(pesewas)}), 2.75rem)`;
}
// The wide hero amount: 56px (the one hero number), smaller only when a long figure would run past
// a narrow card (wide My money beside the profit card).
export function wideHeroSize(pesewas) {
  return fittedAmountSize(pesewas, 56);
}
// An amount of `px` pixels that gets smaller only when it would not fit its .amount-fit-container, so it is never cut
// (the balance on 29/43).
export function fittedAmountSize(pesewas, px) {
  return `min(${px}px, ${fitCqi(pesewas)})`;
}
// Wide Home hero (rules_global.soft_tiles, 24 Nov 2026): on the grey wide page the hero is a white card
// with a 2px #CBD5E1 border and 20px radius; the Money in and Spent chips inside are #F1F5F9.
export const WIDE_HERO = "flex flex-col rounded-[20px] border-2 border-edge-strong bg-white p-4 text-[#0F172A]";
// The soft amber notice (sync notices: Home 22 "Your shop is only on this phone.", the sign-in
// "Could not reach the server." line): fill status-amber-soft, 2px status-amber border, 20px radius, text status-brown.
// Amber is a notice, never an error (errors are red).
export const AMBER_NOTICE = "rounded-[20px] border-2 border-status-amber bg-status-amber-soft";
export const AMBER_NOTICE_TEXT = "text-status-brown";
