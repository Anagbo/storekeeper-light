import { posText as t } from "./i18n.js";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// Wiring 84 and 86 "Plan limit notice" (approved 5 Dec 2026, mock): the amber notice directly under the
// title when the plan's limit is reached. It is the reason the disabled form and button give.
export const PLAN_LIMIT_NOTICE_ID = "plan-limit-notice";

export default function PlanLimitNotice({ line }) {
  return (
    <div id={PLAN_LIMIT_NOTICE_ID} role="status" data-plan-limit-notice="" data-amber-notice="" className={`${AMBER_NOTICE} px-4 py-3 text-[17px] ${AMBER_NOTICE_TEXT}`}>
      <p className="font-title">{t("plan.limitTitle")}</p>
      <p className="font-body">{line}</p>
    </div>
  );
}
