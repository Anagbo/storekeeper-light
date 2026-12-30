import { createContext, useContext } from "react";
import { X } from "lucide-react";
import { PosBackButton } from "./PosComponents.jsx";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

// rules_global.screen_hierarchy (20 Dec 2026): the header row and the two heading levels of every screen, in this
// one file. tests/screenHeaderScan.test.js fails when a screen draws its own (tests/screenHeaderAllowList.js names
// the screens not converted yet).

// An empty slot as wide as a 48px button and its 12px gap. Its huge shrink makes it give up its room before the
// title loses any, so a title too long to be centred moves left over it and stays on one line.
function Spacer({ side }) {
  return <span data-header-spacer={side} aria-hidden="true" className="h-12 w-[60px] min-w-0 shrink-[1000000]" />;
}

// rules_global.wide_v2 H: false on a wide page opened from the sidebar (routes.js wideBackShown decides, PosApp gives
// it). A screen hands over its onBack and never decides by itself. Always true on the phone.
export const PageBackContext = createContext(true);

/**
 * Back (icon only, 48px, accessible name Back) | title | right slot (a 48px button, or an empty spacer).
 * The title is centred in the bar when it fits on one line; a longer one starts right after Back and uses the empty
 * spacer too; only one that still does not fit wraps, from the left, never cut off. No measuring: the h1 grows and
 * centres its words, and is never wider than it needs once the room runs out. With neither Back nor a right button
 * (18 on the phone) the lines of a title that wraps are centred too (sweep_30b point 43).
 * onBack: left out on a screen that has no Back (a tab); not drawn where PageBackContext is false.
 * titleProps: id, ref or tabIndex for the h1.
 * rightWidth: the width in px of a right slot wider than the 48px button (Excel and CSV on wide). The same room is kept
 * empty at the left, so the title is still centred in the bar; a title that needs it takes it, as with the spacers.
 * atLeft: the title starts at the left edge, as on a sheet, with neither Back nor a right button (92, sweep_30b point U24).
 */
export function ScreenHeader({ title, onBack, backProps, right = null, rightWidth = 48, wide = false, atLeft = false, titleProps, className = "" }) {
  const pageBack = useContext(PageBackContext);
  const back = Boolean(onBack) && pageBack;
  const choice = useContext(ShopChoiceContext);
  const size = wide ? "text-[30px]" : "text-2xl";
  if (atLeft) {
    return (
      <div data-header-bar="" className={`flex min-w-0 items-center ${className}`}>
        <h1 {...titleProps} className={`flex min-h-12 min-w-0 grow items-center font-title leading-tight text-[#0F172A] outline-none ${size}`}>
          <span data-header-title="" className="min-w-0 text-left [overflow-wrap:anywhere]">{title}</span>
        </h1>
      </div>
    );
  }
  const bar = (
    <div data-header-bar="" className={`flex min-w-0 items-center ${choice && wide ? "flex-1 basis-80" : ""} ${className}`}>
      {back ?<PosBackButton iconOnly onClick={onBack} {...backProps} className="mr-3" /> : <Spacer side="left" />}
      {right && rightWidth > 48 && <span aria-hidden="true" className="h-12 min-w-0 shrink-[1000000]" style={{ width: rightWidth - 48 }} />}
      <h1 {...titleProps} className={`flex min-w-0 grow justify-center font-title leading-tight text-[#0F172A] outline-none ${size}`}>
        <span data-header-title="" className={`min-w-0 ${back || right ? "text-left" : "text-center"} [overflow-wrap:anywhere]`}>{title}</span>
      </h1>
      {right ? <div data-header-right="" className="ml-3 flex shrink-0 items-center">{right}</div> : <Spacer side="right" />}
    </div>
  );
  if (!choice) return bar;
  return <div data-header-choice="" className={`flex min-w-0 ${wide ? "flex-wrap items-center justify-end gap-x-4 gap-y-3" : "flex-col gap-2.5"}`}>{bar}{choice}</div>;
}

// The shop dropdown of the owner who may only look, on a page of one shop (PosApp.jsx gives it); null for everybody else.
export const ShopChoiceContext = createContext(null);

// sweep_30b point 43: the grab handle at the top of every sheet that rises from the bottom of the phone (edge:
// SHEET_EDGE in softTile.js). It lies on the sheet's own top padding, so nothing moves; the sheet is positioned.
// phoneOnly: a sheet that becomes a centred dialog on a wider window has no handle there.
export function SheetHandle({ phoneOnly = false }) {
  return <span data-sheet-handle="" aria-hidden="true" className={`pointer-events-none absolute left-1/2 top-1.5 h-1.5 w-12 -translate-x-1/2 rounded-full bg-slate-500 ${phoneOnly ? "sm:hidden" : ""}`} />;
}

/**
 * rules_global.screen_hierarchy (d): the one header of a sheet or dialog. Title on the left (20px, an h2, wraps and is
 * never cut off), a 48px Close on the right (icon only; closeLabel is its accessible name). Not the centred header.
 * titleId / titleRef: for aria-labelledby and focus. titleProps: data attributes for the h2. closeRef: focus starts on Close. closeProps: data attributes.
 */
export function SheetHeader({ title, onClose, closeLabel, titleId, titleRef, titleProps, closeRef, closeProps, className = "" }) {
  return (
    <div data-sheet-header="" className={`flex min-w-0 items-center gap-3 ${className}`}>
      <h2 {...titleProps} id={titleId} ref={titleRef} tabIndex={titleRef ? -1 : undefined} className="min-w-0 flex-1 text-[20px] font-title leading-tight text-[#0F172A] outline-none [overflow-wrap:anywhere]">{title}</h2>
      <button ref={closeRef} type="button" data-look="other" onClick={onClose} aria-label={closeLabel} {...closeProps} className={`grid h-12 w-12 shrink-0 place-items-center rounded-[14px] ${SECONDARY_TINT} text-[17px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${SECONDARY_DISABLED}`}>
        <X size={24} strokeWidth={2.2} aria-hidden="true" />
      </button>
    </div>
  );
}

// Level (a): outside and above the cards. The padding and the page's own gap (10 to 12px) make about 20px above.
export function SectionHeading({ children, className = "", ...props }) {
  return <h2 data-section-heading="" {...props} className={`px-1 pb-2 pt-2.5 text-[22px] font-title leading-tight text-[#0F172A] ${className}`}>{children}</h2>;
}

// Level (b): inside a card, heavier than the rows under it. `as`: h3 under a section heading, h2 where there is none.
// tight: 17px and a little closer, for a narrow card in a row (it still wraps when it must, never cut off).
export function CardTitle({ as: Tag = "h3", tone = "text-[#0F172A]", tight = false, children, className = "", ...props }) {
  return <Tag data-card-title="" {...props} className={`min-w-0 ${tight ? "text-[17px] tracking-tight" : "text-[18px]"} font-title leading-snug ${tone} ${className}`}>{children}</Tag>;
}
