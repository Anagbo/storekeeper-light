import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import { afterFirstScreen } from "./firstScreen.js";
import { BUILT_HOME_TRANSACTIONS, devHomeTransactions, setHomeTransactionsPlacement } from "./config/homeTransactions.js";
import { BUILT_PLACEMENT, devSaleStrip, setSaleStripPlacement } from "./config/saleStrip.js";
import { applyPalette } from "./theme/applyPalette.js";
import { devPalette } from "./theme/devPalette.js";
import { startPalette } from "./theme/rememberedPalette.js";
import { applyRowStripe, devRowStripe } from "./theme/rowStripe.js";
import "./styles.css";

// The colours: the ones the shop was last drawn in on this phone, or the build's (VITE_PALETTE). Only in development can
// the address pick others: ?palette=mint.
applyPalette(import.meta.env.DEV ? devPalette(window, startPalette()) : startPalette());
// The tint of the card under the strips of a list (VITE_ROW_STRIPE). A build without it keeps the 7 percent of styles.css
// and carries no code for it. Only in development can the address pick: ?stripe=8.
if (import.meta.env.DEV) applyRowStripe(devRowStripe());
else if (import.meta.env.VITE_ROW_STRIPE) applyRowStripe(import.meta.env.VITE_ROW_STRIPE);
// Where the sale strip sits (VITE_SALE_STRIP). Only in development can the address pick: ?saleStrip=top.
setSaleStripPlacement(import.meta.env.DEV ? devSaleStrip() : BUILT_PLACEMENT);
// Where Home shows Today’s transactions (VITE_HOME_TRANSACTIONS). Only in development can the address pick: ?homeTransactions=latest.
setHomeTransactionsPlacement(import.meta.env.DEV ? devHomeTransactions() : BUILT_HOME_TRANSACTIONS);

if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloadingForUpdate = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloadingForUpdate) {
        reloadingForUpdate = true;
        window.location.reload();
      }
    });
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch((error) => {
        console.error("The offline app shell could not be registered.", error);
      });
    });
  } else {
    navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => registration.unregister())))
      .then(() => {
        if (navigator.serviceWorker.controller) window.location.reload();
      })
      .catch((error) => {
        console.error("A stale offline app shell could not be removed in development.", error);
      });
  }
}

// Development only: sign in to the sync server from the console (no screen yet).
if (import.meta.env.DEV) {
  import("./sync/devConsole.js").then(({ installDevConsole }) => installDevConsole(window));
}

// The visit count: its code is asked for after the first screen is shown. Without it the app is the same.
const Analytics = React.lazy(() => afterFirstScreen()
  .then(() => import("@vercel/analytics/react"))
  .then((module) => ({ default: module.Analytics }), () => ({ default: () => null })));

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
    {import.meta.env.PROD && <React.Suspense fallback={null}><Analytics /></React.Suspense>}
  </React.StrictMode>
);
