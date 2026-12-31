import { useLiveQuery } from "dexie-react-hooks";
import { dismissBeforeNotes, loadBeforeNote } from "../db/shops.js";
import { useIsOwner } from "../sync/role.js";
import { posText as t } from "./startTexts.js";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// Wiring 91 Records from before (salesperson) (LocalRecordsNote, approved 5 Dec 2026): a soft amber
// note at the top of Home after a salesperson's sign-in parked a local shop with records. The counts of
// items and sales were taken at that moment and are kept on the parked shop's row (src/db/shops.js).
// Got it removes them, for good. An owner never sees it.

// Pure. Only the non-zero counts are named, as on 90. The keys are in full: the other words of 90 are not in the first
// load (tests/startTexts.test.js).
export function noteLine({ items = 0, sales = 0 } = {}) {
  const texts = [["localRecords.items", "localRecords.itemsOne", items], ["localRecords.sales", "localRecords.salesOne", sales]]
    .filter(([, , count]) => count > 0)
    .map(([many, one, count]) => (count === 1 ? t(one) : t(many, { count })));
  const list = texts.length === 2 ? t("localRecords.and", { first: texts[0], last: texts[1] }) : texts[0];
  return t(items + sales === 1 ? "localNote.lineOne" : "localNote.line", { list });
}

export default function LocalRecordsNote({ wide = false }) {
  const owner = useIsOwner();
  const note = useLiveQuery(loadBeforeNote, [], null);
  if (owner || !note) return null;
  const dismiss = () => dismissBeforeNotes().catch((error) => console.warn("The note could not be dismissed.", error));
  return (
    <section data-local-records-note="" className={`flex gap-3 ${AMBER_NOTICE} p-4 ${wide ? "flex-row items-center justify-between" : "flex-col"}`}>
      <p className={`min-w-0 text-[17px] [overflow-wrap:anywhere] ${AMBER_NOTICE_TEXT}`}>{noteLine(note)}</p>
      <button
        type="button"
        data-look="other"
        onClick={dismiss}
        className={`flex min-h-12 shrink-0 items-center justify-center rounded-[14px] border-2 border-status-brown bg-white px-4 text-[18px] font-button text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${wide ? "min-w-[200px] max-w-60" : "w-full"}`}
      >
        {t("localNote.gotIt")}
      </button>
    </section>
  );
}
