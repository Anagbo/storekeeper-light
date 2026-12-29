import { Component, lazy, Suspense, useEffect, useState, useSyncExternalStore } from "react";
import { posText as t } from "./pos/startTexts.js";
import { PosPrimaryButton } from "./pos/PosComponents.jsx";
import { ScreenHeader } from "./pos/ScreenHeader.jsx";
import { NotReachedLine } from "./pos/TimedLoading.jsx";
import { getShopState, shopGeneration, subscribeShop } from "./db/shopState.js";
import { LOADING_LIMIT_MS, loadAppFile } from "./lib/loadingLimit.js";
import "./pos/theme.css";

// 1G-1: the current shop's database is open before the app's first screen (src/db/shops.js).
// 1G-2: the open is one attempt per Try again. The app chunk loads only after an attempt succeeded,
// so a failure shows the plain start-problem screen, never a blank page.
let markShopOpen;
const shopOpen = new Promise((resolve) => { markShopOpen = resolve; });
// True while the phone's database is being opened: what a long wait is then about.
let openingDatabase = false;
const PosApp = lazy(() => shopOpen.then(() => loadAppFile(() => import("./pos/PosApp.jsx"))));
// The open shop's colours. Until a shop is open the build's palette of main.jsx stays, and it stays too when the
// file does not arrive.
const ShopPalette = lazy(() => shopOpen.then(() => loadAppFile(() => import("./pos/ShopPalette.jsx"))).catch(() => ({ default: () => null })));

// Wiring 90 reload rule: the unanswered records question, asked before any shop is open.
const PendingRecordsQuestion = lazy(() => loadAppFile(() => import("./pos/PendingRecordsQuestion.jsx")));

// One promise per attempt, so StrictMode's second effect run does not open the shop twice. It answers
// true when the records question is asked instead of a shop being opened (src/sync/startUp.js).
const attempts = new Map();
function openShopAttempt(attempt) {
  if (!attempts.has(attempt)) {
    attempts.set(attempt, loadAppFile(() => import("./sync/startUp.js")).then(({ startUp }) => {
      openingDatabase = true;
      return startUp().finally(() => { openingDatabase = false; });
    }).then(({ question }) => {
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

// Starting the app afresh is the one way to ask again for an open or a file that never answered.
const startAgain = () => window.location.reload();

// Something from the server (a file of the app) did not arrive.
export function NotReached() {
  return (
    <main role="alert" data-not-reached="" className="pos-app flex min-h-screen flex-col gap-4 p-6 text-[#0F172A]">
      <NotReachedLine />
      <div className="w-full md:max-w-60">
        <PosPrimaryButton type="button" onClick={startAgain}>{t("start.tryAgain")}</PosPrimaryButton>
      </div>
    </main>
  );
}

// The loading line has an end: after the time limit a database that has not opened is the start problem, anything
// else is a file that has not arrived. What is waited for is not stopped: when it comes, the app replaces this.
export function StartLoading() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), LOADING_LIMIT_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!late) return <main role="status" className="p-6 text-[17px] font-body">{t("home.loading")}</main>;
  return openingDatabase ? <StartProblem onTryAgain={startAgain} /> : <NotReached />;
}

// A file of the app that did not arrive, asked for twice. Any other error goes on as before.
export class AppFileBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (error.screenNotLoaded !== true) throw error;
    return <NotReached />;
  }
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
      if (live) setStart((current) => (current.attempt === start.attempt ? { ...current, failed: true, notArrived: error?.screenNotLoaded === true } : current));
    });
    return () => { live = false; };
  }, [start.attempt]);
  if (start.failed) {
    if (start.notArrived) return <NotReached />;
    return <StartProblem onTryAgain={() => setStart((current) => ({ attempt: current.attempt + 1, failed: false }))} />;
  }
  if (asking && !shopId) {
    return (
      <AppFileBoundary>
        <Suspense fallback={<StartLoading />}>
          <PendingRecordsQuestion />
        </Suspense>
      </AppFileBoundary>
    );
  }
  return (
    <AppFileBoundary>
      <Suspense fallback={null}><ShopPalette key={`palette-${generation}`} /></Suspense>
      <Suspense fallback={<StartLoading />}>
        <PosApp key={`shop-${generation}`} />
      </Suspense>
    </AppFileBoundary>
  );
}
