import { useState } from "react";
import { Share } from "lucide-react";
import { fromHomeScreen, isIphone } from "../lib/iphone.js";
import { posText as t } from "./i18n.js";

// rules_global.iphone_home_screen_hint (74): the browser of an iPhone or iPad and the app on its Home Screen do not share
// their data, so somebody who signs in in the browser first has to do it again. It blocks nothing. A screen reader reads
// the words as one sentence, without the icon.
export default function IphoneHint() {
  const [shown] = useState(() => isIphone() && !fromHomeScreen());
  if (!shown) return null;
  return (
    <section data-iphone-hint="" className="flex flex-col gap-1 rounded-[20px] border border-light-selection bg-light-avatar px-5 py-4 text-[17px] leading-snug text-[#0F172A]">
      <p className="font-title">{t("iphoneHint.title")}</p>
      <p className="font-body">
        <span className="sr-only">{`${t("iphoneHint.tapShare")}, ${t("iphoneHint.then")}`}</span>
        <span aria-hidden="true">
          {t("iphoneHint.tapShare")} <span className="whitespace-nowrap"><Share size={22} className="inline-block align-text-bottom text-primary" />,</span> {t("iphoneHint.then")}
        </span>
      </p>
    </section>
  );
}
