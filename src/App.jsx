import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { posText as t } from "./pos/i18n.js";
import { PosPrimaryButton } from "./pos/PosComponents.jsx";
import { shopGeneration, subscribeShop } from "./db/shopState.js";
import "./pos/theme.css";

// 1G-1: the current shop's database is open before the app's first screen (src/db/shops.js).
// 1G-2: the open is one attempt per Try again. The app chunk loads only after an attempt succeeded,
// so a failure shows the plain start-problem screen, never a blank page.
let markShopOpen;
const shopOpen = new Promise((resolve) => { markShopOpen = resolve; });
const PosApp = lazy(() => shopOpen.then(() => import("./pos/PosApp.jsx")));

// One promise per attempt, so StrictMode's second effect run does not open the shop twice.
const attempts = new Map();
function openShopAttempt(attempt) {
  if (!attempts.has(attempt)) {
    attempts.set(attempt, import("./db/shops.js").then(({ startShops }) => startShops()).then(() => markShopOpen()));
  }
  return attempts.get(attempt);
}

// The shop could not be opened (another tab holds an older version of the database, storage refused).
export function StartProblem({ onTryAgain }) {
  return (
    <main role="alert" data-start-problem="" className="flex min-h-screen flex-col gap-4 bg-white p-6 text-[#0F172A]">
      <h1 className="text-[22px] font-bold">{t("start.failedHeading")}</h1>
      <p className="text-[17px]">{t("start.failedLine")}</p>
      <PosPrimaryButton type="button" onClick={onTryAgain}>{t("start.tryAgain")}</PosPrimaryButton>
    </main>
  );
}

// Switching shop changes the key, so the whole app tree remounts with the other shop's data.
export default function App() {
  const generation = useSyncExternalStore(subscribeShop, shopGeneration);
  const [start, setStart] = useState({ attempt: 0, failed: false });
  useEffect(() => {
    let live = true;
    openShopAttempt(start.attempt).catch((error) => {
      console.error("The shop could not be opened.", error);
      if (live) setStart((current) => (current.attempt === start.attempt ? { ...current, failed: true } : current));
    });
    return () => { live = false; };
  }, [start.attempt]);
  if (start.failed) {
    return <StartProblem onTryAgain={() => setStart((current) => ({ attempt: current.attempt + 1, failed: false }))} />;
  }
  return (
    <Suspense fallback={<main role="status" className="p-6 text-base font-semibold">{t("home.loading")}</main>}>
      <PosApp key={`shop-${generation}`} />
    </Suspense>
  );
}
