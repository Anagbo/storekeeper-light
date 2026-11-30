import { lazy, Suspense, useSyncExternalStore } from "react";
import { posText as t } from "./pos/i18n.js";
import { shopGeneration, subscribeShop } from "./db/shopState.js";
import "./pos/theme.css";

// 1G-1: the current shop's database is open before the app's first screen (src/db/shops.js).
const PosApp = lazy(() => import("./db/shops.js").then(({ startShops }) => startShops())
  .catch((error) => {
    console.error("The shop could not be opened.", error);
    throw error;
  })
  .then(() => import("./pos/PosApp.jsx")));

// Switching shop changes the key, so the whole app tree remounts with the other shop's data.
export default function App() {
  const generation = useSyncExternalStore(subscribeShop, shopGeneration);
  return (
    <Suspense fallback={<main role="status" className="p-6 text-base font-semibold">{t("home.loading")}</main>}>
      <PosApp key={`shop-${generation}`} />
    </Suspense>
  );
}
