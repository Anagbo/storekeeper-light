import { createContext, useContext } from "react";

// Wide Settings (D13, wide_layout.screens["47 Settings"]): 63, 64 and 71 are drawn in the right pane of
// Settings instead of a screen of their own. Settings says which mode the pane is in (the layout mode);
// null everywhere else, so the phone screens and their task columns stay as they are.
export const SettingsPaneContext = createContext(null);
export function useSettingsPane() {
  return useContext(SettingsPaneContext);
}

// Wide type (text 17px+, helper and tags 15px+): the phone components keep their classes; inside the pane
// their small text is drawn at 17px.
export const WIDE_PANE_TEXT = "[&_.text-xs]:text-[15px] [&_.text-sm]:text-[17px] [&_.text-base]:text-[17px]";

// Buttons in the pane are not stretched to its width (design_principles: 160 to 240px).
// The look of a Settings list card (main Settings screen): the phone boxes in 63 and 71 reuse it.
// Soft look run 3 (rules_global.visual_system point 4): cards and the pane are the 1px #E2E8F0 hairline.
export const SETTINGS_CARD = "rounded-[18px] border border-[#E2E8F0] bg-white";
export const PANE_BUTTON = "w-full max-w-[240px]";

// The pane: the section title, the section's content (scrolls by itself), and an optional footer pinned at
// the bottom of the pane (63's Save). The pane is as tall as its content, at most the column.
// grow: the card takes the height of its content (the column scrolls, not the card), so the heading is never cut.
export function SettingsPane({ id, title, footer, grow = false, children }) {
  const side = "px-6";
  return (
    <section data-settings-pane={id} aria-labelledby={`settings-pane-${id}`} className={`flex min-w-0 flex-col rounded-[20px] border border-[#E2E8F0] bg-white ${grow ? "shrink-0" : "max-h-full min-h-0"}`}>
      <div data-settings-pane-body="" className={`flex min-w-0 flex-col gap-4 ${grow ? "" : "min-h-0 flex-1 overflow-y-auto"} ${side} py-5 ${WIDE_PANE_TEXT}`}>
        <h2 id={`settings-pane-${id}`} className="text-[24px] font-title leading-tight text-[#0F172A]">{title}</h2>
        {children}
      </div>
      {footer && <div data-settings-pane-footer="" className={`flex shrink-0 flex-col items-end gap-2 border-t-2 border-slate-200 ${side} py-4 ${WIDE_PANE_TEXT}`}>{footer}</div>}
    </section>
  );
}
