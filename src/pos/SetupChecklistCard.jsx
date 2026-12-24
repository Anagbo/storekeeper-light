// rules_global.setup_checklist: the owner's setup card at the top of Home (22), phone and wide. A file of its own
// (lazyScreens.jsx), asked for only when setupChecklist.js says there is a row left to do.
import { ChevronRight } from "lucide-react";
import { posText as t } from "./i18n.js";
import { TickBadge } from "./PosComponents.jsx";
import { FROM_SETUP } from "./routes.js";
import { CardTitle } from "./ScreenHeader.jsx";
import { skipSetupChecklist } from "./setupChecklist.js";

const LABELS = {
  items: () => t("sell.addItems"),
  prices: ({ n }) => (n === 1 ? t("setupCard.setPriceOne") : t("setupCard.setPrices", { n })),
  momo: () => t("setupCard.receiveMomo"),
  connect: () => t("auth.connect"),
  staff: () => t("staff.add")
};

// The opened screen shows Back to Home at every width, also Items, which has none from the tab bar or the sidebar
// (routes.js phoneItemsBackShown and wideBackShown).
const OPENED = Object.freeze({ [FROM_SETUP]: true });

const ROW ="flex min-h-12 w-full min-w-0 items-center justify-between gap-3 py-2 text-left text-[18px] leading-tight";
const FOCUS = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";

function ChecklistRow({ row, onNavigate }) {
  const label = LABELS[row.id](row);
  // A done row only shows its tick: it opens nothing.
  if (row.done) {
    return (
      <div data-setup-row={row.id} data-setup-done="" className={`${ROW} font-name`}>
        <span className="min-w-0 break-words">{label}</span>
        <span role="img" aria-label={t("setup.done")} className="grid w-[22px] shrink-0 place-items-center"><TickBadge /></span>
      </div>
    );
  }
  return (
    <button type="button" data-setup-row={row.id} onClick={() => onNavigate(row.route, OPENED)} className={`${ROW} font-button ${FOCUS}`}>
      <span className="min-w-0 break-words">{label}</span>
      <ChevronRight size={22} strokeWidth={2.4} aria-hidden="true" className="shrink-0" />
    </button>
  );
}

export default function SetupChecklistCard({ checklist, onNavigate, wide = false }) {
  const { rows, done, total } = checklist;
  return (
    <section data-setup-card="" aria-labelledby="setup-card-title" className={`flex min-w-0 flex-col rounded-[18px] border border-edge bg-white pb-1 ${wide ? "px-[21px] pt-[17px]" : "px-[17px] pt-[15px]"}`}>
      <CardTitle as="h2" id="setup-card-title">{t("setupCard.title")}</CardTitle>
      <p data-setup-progress="" className="text-helper font-body text-[#475569]">{t("setupCard.progress", { done, total })}</p>
      <div className="mt-1 divide-y divide-edge">
        {rows.map((row) => <ChecklistRow key={row.id} row={row} onNavigate={onNavigate} />)}
      </div>
      {/* The quiet text button: hides the card for good on this phone. */}
      <button type="button" data-look="tertiary" data-setup-skip="" onClick={() => skipSetupChecklist().catch((error) => console.warn("Skip for now was not saved.", error))} className={`-mx-2 min-h-12 self-start rounded-lg px-2 text-[17px] font-button text-primary-ink ${FOCUS}`}>{t("setup.skip")}</button>
    </section>
  );
}
