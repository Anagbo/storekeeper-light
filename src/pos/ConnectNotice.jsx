import { useEffect, useState } from "react";
import { connectNoticeDue, useShopConnection } from "../sync/connection.js";
import { posText as t } from "./startTexts.js";
import { CardTitle } from "./ScreenHeader.jsx";
import { AMBER_NOTICE, AMBER_NOTICE_TEXT } from "./softTile.js";

// Wiring 22 (sign-in mock, 30 Nov 2026): the quiet amber notice "Your shop is only on this phone."
// with an outlined Connect my shop (opens 75). Shown after the first sale, then at most once a week
// until the shop is connected; hidden once connected. Home draws it under Sell, so it never pushes
// Sell below the first screen on a phone, and it never blocks selling. Amber is a notice, never red.
export function useConnectNotice(hasSale) {
  const { connected, shopId } = useShopConnection();
  const [due, setDue] = useState(false);
  useEffect(() => {
    if (connected === null) return undefined;
    let live = true;
    connectNoticeDue({ shopId, hasSale, connected })
      .then((value) => { if (live) setDue(value); })
      .catch((error) => console.warn("Could not check the Connect my shop notice.", error));
    return () => { live = false; };
  }, [shopId, hasSale, connected]);
  return due && connected === false;
}

export default function ConnectNotice({ onNavigate, wide = false }) {
  return (
    <section data-connect-notice="" aria-labelledby="connect-notice-title" className={`flex gap-3 ${AMBER_NOTICE} p-4 ${wide ? "flex-row items-center justify-between" : "flex-col"}`}>
      <div className="min-w-0">
        <CardTitle as="h2" id="connect-notice-title">{t("home.connectNoticeTitle")}</CardTitle>
        <p className={`text-[17px] ${AMBER_NOTICE_TEXT}`}>{t("home.connectNoticeLine")}</p>
      </div>
      <button
        type="button"
        data-look="other"
        onClick={() => onNavigate("ConnectShop")}
        className={`flex min-h-12 shrink-0 items-center justify-center rounded-[14px] border-2 border-status-brown bg-white px-4 text-[18px] font-button text-status-brown focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring ${wide ? "min-w-[200px] max-w-60" : "w-full"}`}
      >
        {t("auth.connect")}
      </button>
    </section>
  );
}
