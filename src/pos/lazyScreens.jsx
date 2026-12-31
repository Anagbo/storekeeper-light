// The screens that are not in the first load: each group is one file of its own (a chunk), asked for when one of its
// screens is opened and, but for `sale`, never ahead of time (it is already on the phone, in the offline cache). PosApp draws a
// screen only after its lock and permission check, so a person who may not open it never asks for its file.
// While the file arrives, the Suspense of PosApp shows "Loading this screen…" in the page area; if it does not arrive
// (asked for twice, or nothing within the time limit), PosErrorBoundary shows the amber "Could not reach the server."
// line and Try again asks for the file once more.
import { lazy, useEffect, useState } from "react";
import { askTwice, withLimit } from "../lib/loadingLimit.js";

// Group → its file. The one list of them.
export const screenLoaders = {
  // The one group of screens asked for ahead of time: PosApp does, right after the first screen.
  sale: () => import("./saleGroup.js"),
  analysis: () => import("./analysisScreens.js"),
  money: () => import("./MyMoney.jsx"),
  settings: () => import("./settingsGroup.js"),
  items: () => import("./itemsGroup.js"),
  // Its reader and its save are files of their own (src/upload), asked for by the screen.
  upload: () => import("./UploadItems.jsx"),
  people: () => import("./peopleGroup.js"),
  credit: () => import("./creditGroup.js"),
  records: () => import("./recordsGroup.js"),
  // Returning goods of a sale (2.5.0): the button on 30, a credit sale opened from the customer's page, the three screens.
  returns: () => import("./returnsGroup.js"),
  // The owner who may only look: his Home, the shop dropdown of his other pages, and the loading of his shops.
  viewer: () => import("./viewerGroup.js"),
  signIn: () => import("./signInGroup.js"),
  setupCard: () => import("./SetupChecklistCard.jsx"),
  // The message on Home, and the look for a new version on every page.
  newVersion: () => import("./NewVersionMessage.jsx"),
  // The phone request of a MoMo payment (56 to 59): off until it is set up, so no sale waits for it.
  momoRequest: () => import("./MoMoRequestScreens.jsx"),
  // Drawn over the app, each on its own occasion (LateOverlay.jsx), and the net for a route with no screen.
  accessLost: () => import("./AccessLost.jsx"),
  shops: () => import("./ShopSwitcher.jsx"),
  recordsQuestion: () => import("./LocalRecordsQuestion.jsx"),
  planned: () => import("./PlannedScreen.jsx")
};

const files = new Map();

// The file of a group, asked for twice and held to the time limit. A failure is marked for PosErrorBoundary
// (screenNotLoaded) and is not kept.
function loadFile(group) {
  return withLimit(askTwice(() => screenLoaders[group]())).then((file) => {
    files.set(group, file);
    return file;
  }, (cause) => {
    throw Object.assign(new Error(`The screens of ${group} did not load.`, { cause }), { screenNotLoaded: true });
  });
}

// A screen of a group, drawn like any other component. React.lazy keeps a failure for ever, so a failed one is dropped
// (askAgain) and the next time the screen is drawn a new one asks again. PosErrorBoundary drops it when it shows the
// failure, not before: React draws a screen that never came to the page from its start again, and with the failure
// already gone that would ask, fail and ask without end. Once the file is here the screen is drawn at once.
export function lazyScreen(group, name) {
  let waiting = null;
  const askAgain = () => { waiting = null; };
  const ask = () => lazy(() => loadFile(group).then((file) => ({ default: file[name] }), (error) => {
    throw Object.assign(error, { askAgain });
  }));
  function LazyScreen(props) {
    // Chosen once while the screen is open: another component in its place would start it again and lose what it holds.
    const [Screen] = useState(() => files.get(group)?.[name] ?? (waiting ??= ask()));
    return <Screen {...props} />;
  }
  Object.defineProperty(LazyScreen, "name", { value: name });
  return LazyScreen;
}

// A part of a screen that is already showing (the setup card on Home): asked for only while it is wanted, null until it
// is here. The screen never waits for it, and one that does not arrive is left out; the next visit asks again.
// onFail: for a part the person asked for by a tap, so the screen can say that it did not arrive.
export function useLazyPart(group, name, wanted, onFail) {
  const [, setArrived] = useState(false);
  const Part = files.get(group)?.[name] ?? null;
  const missing = wanted && Part === null;
  useEffect(() => {
    if (!missing) return undefined;
    let live = true;
    loadFile(group).then(() => { if (live) setArrived(true); }, (error) => {
      console.warn(error.message);
      if (live) onFail?.();
    });
    return () => { live = false; };
  }, [missing, group]);
  return wanted ? Part : null;
}
