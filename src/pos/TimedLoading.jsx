import { useEffect, useState } from "react";
import { LOADING_LIMIT_MS } from "../lib/loadingLimit.js";
import { posText as t } from "./startTexts.js";
import { PosPrimaryButton } from "./PosComponents.jsx";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// The amber line of something that did not arrive: the words of the sign-in screens.
export function NotReachedLine() {
  return <p data-amber-notice="" className={`${AMBER_NOTICE} px-4 py-3 text-[17px] font-body ${AMBER_NOTICE_TEXT}`}>{t("auth.offline")}</p>;
}

// A loading line of something read on this phone, with an end: after the time limit it says the screen could not
// load, with Try again. When what was waited for comes after all, it replaces this.
export function TimedLoading({ text, onTryAgain }) {
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (late) return undefined;
    const timer = setTimeout(() => setLate(true), LOADING_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [late]);
  if (!late) return <p role="status" className="text-[17px] font-body">{text}</p>;
  return (
    <div role="alert" className="flex flex-col gap-3">
      <p className="text-[17px] font-body">{t("money.screenError")}</p>
      <div className="w-full md:max-w-60">
        <PosPrimaryButton type="button" onClick={() => { setLate(false); onTryAgain(); }}>{t("money.retry")}</PosPrimaryButton>
      </div>
    </div>
  );
}
