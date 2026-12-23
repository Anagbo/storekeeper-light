import { useEffect } from "react";
import { afterFirstScreen } from "../firstScreen.js";
import { readOnline } from "../pos/useOnline.js";

// The file an Excel export needs (loadExcel.js) is not on every phone. On the phone of a person who may export, the
// service worker is asked to keep it (src/sw.js), so that an export works with no network too: some seconds after the
// first screen, when the phone has nothing else to do, or when the network comes back. It is only fetched, not run. Not
// while the browser saves data: then the first export fetches it. The service worker does nothing when it has the file.
const REST_MS = 5_000;

export function useKeepExportFile(allowed) {
  useEffect(() => {
    const workers = globalThis.navigator?.serviceWorker;
    if (!allowed || !workers) return undefined;
    let live = true;
    let timer;
    const ask = () => {
      if (!readOnline() || navigator.connection?.saveData) return;
      workers.ready.then((registration) => { if (live) registration.active?.postMessage({ type: "KEEP_EXPORT_FILE" }); });
    };
    const rest = () => {
      if (!live) return;
      timer = setTimeout(() => {
        ask();
        window.addEventListener("online", ask);
      }, REST_MS);
    };
    afterFirstScreen().then(() => (window.requestIdleCallback ? window.requestIdleCallback(rest) : rest()));
    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener("online", ask);
    };
  }, [allowed]);
}
