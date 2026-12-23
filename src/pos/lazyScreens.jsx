// The screens that are not in the first load: each group is one file of its own (a chunk), asked for when one of its
// screens is opened and never ahead of time (the file is already on the phone, in the offline cache). PosApp draws a
// screen only after its lock and permission check, so a person who may not open it never asks for its file.
// While the file arrives, the Suspense of PosApp shows "Loading this screen…" in the page area; if it does not arrive,
// PosErrorBoundary shows "Could not load this. Try again." and Try again asks for the file once more.
import { lazy, useState } from "react";

// Group → its file. The one list of them.
export const screenLoaders = {
  analysis: () => import("./analysisScreens.js"),
  money: () => import("./MyMoney.jsx"),
  settings: () => import("./settingsGroup.js"),
  items: () => import("./itemsGroup.js"),
  people: () => import("./peopleGroup.js"),
  records: () => import("./recordsGroup.js")
};

const files = new Map();

// The file of a group. A failure is marked for PosErrorBoundary (screenNotLoaded) and is not kept.
function loadFile(group) {
  return screenLoaders[group]().then((file) => {
    files.set(group, file);
    return file;
  }, (cause) => {
    throw Object.assign(new Error(`The screens of ${group} did not load.`, { cause }), { screenNotLoaded: true });
  });
}

// A screen of a group, drawn like any other component. React.lazy keeps a failure for ever, so a failed one is dropped
// and the next time the screen is drawn a new one asks again. Once the file is here the screen is drawn at once.
export function lazyScreen(group, name) {
  let waiting = null;
  const ask = () => lazy(() => loadFile(group).then((file) => ({ default: file[name] }), (error) => {
    waiting = null;
    throw error;
  }));
  function LazyScreen(props) {
    // Chosen once while the screen is open: another component in its place would start it again and lose what it holds.
    const [Screen] = useState(() => files.get(group)?.[name] ?? (waiting ??= ask()));
    return <Screen {...props} />;
  }
  Object.defineProperty(LazyScreen, "name", { value: name });
  return LazyScreen;
}
