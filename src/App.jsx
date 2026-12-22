import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { posText as t } from "./pos/i18n.js";
import { PosPrimaryButton } from "./pos/PosComponents.jsx";
import { ScreenHeader } from "./pos/ScreenHeader.jsx";
import { getShopState, shopGeneration, subscribeShop } from "./db/shopState.js";
import "./pos/theme.css";

// 1G-1: the current shop's database is open before the app's first screen (src/db/shops.js).
// 1G-2: the open is one attempt per Try again. The app chunk loads only after an attempt succeeded,
// so a failure shows the plain start-problem screen, never a blank page.
let markShopOpen;
const shopOpen = new Promise((resolve) => { markShopOpen = resolve; });
const PosApp = lazy(() => shopOpen.then(() => import("./pos/PosApp.jsx")));
// The open shop's colours. Until a shop is open the build's palette of main.jsx stays.
const ShopPalette = lazy(() => shopOpen.then(() => import("./pos/ShopPalette.jsx")));

// Wiring 90 reload rule: the unanswered records question, asked before any shop is open.
const PendingRecordsQuestion = lazy(() => import("./pos/PendingRecordsQuestion.jsx"));

// One promise per attempt, so StrictMode's second effect run does not open the shop twice. It answers
// true when the records question is asked instead of a shop being opened (src/sync/startUp.js).
const attempts = new Map();
function openShopAttempt(attempt) {
  if (!attempts.has(attempt)) {
    attempts.set(attempt, import("./sync/startUp.js").then(({ startUp }) => startUp()).then(({ question }) => {
      if (!question) markShopOpen();
      return question;
    }));
  }
  return attempts.get(attempt);
}

// The shop could not be opened (another tab holds an older version of the database, storage refused).
export function StartProblem({ onTryAgain }) {
  return (
    <main role="alert" data-start-problem="" className="pos-app flex min-h-screen flex-col gap-4 p-6 text-[#0F172A]">
      <ScreenHeader title={t("start.failedHeading")} />
      <p className="text-[17px]">{t("start.failedLine")}</p>
      <PosPrimaryButton type="button" onClick={onTryAgain}>{t("start.tryAgain")}</PosPrimaryButton>
    </main>
  );
}

// Switching shop changes the key, so the whole app tree remounts with the other shop's data.
export default function App() {
  const generation = useSyncExternalStore(subscribeShop, shopGeneration);
  const [start, setStart] = useState({ attempt: 0, failed: false });
  const [asking, setAsking] = useState(false);
  const shopId = useSyncExternalStore(subscribeShop, () => getShopState().shopId);
  // The answer opened the server shop: the app starts on it.
  useEffect(() => { if (asking && shopId) markShopOpen(); }, [asking, shopId]);
  useEffect(() => {
    let live = true;
    openShopAttempt(start.attempt).then((question) => { if (live) setAsking(question); }).catch((error) => {
      console.error("The shop could not be opened.", error);
      if (live) setStart((current) => (current.attempt === start.attempt ? { ...current, failed: true } : current));
    });
    return () => { live = false; };
  }, [start.attempt]);
  if (start.failed) {
    return <StartProblem onTryAgain={() => setStart((current) => ({ attempt: current.attempt + 1, failed: false }))} />;
  }
  if (asking && !shopId) {
    return (
      <Suspense fallback={<main role="status" className="p-6 text-[17px] font-body">{t("home.loading")}</main>}>
        <PendingRecordsQuestion />
      </Suspense>
    );
  }
  return (
    <>
      <Suspense fallback={null}><ShopPalette key={`palette-${generation}`} /></Suspense>
      <Suspense fallback={<main role="status" className="p-6 text-[17px] font-body">{t("home.loading")}</main>}>
        <PosApp key={`shop-${generation}`} />
      </Suspense>
    </>
  );
}
