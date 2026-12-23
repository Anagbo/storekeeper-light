// When the first screen of the app is on the phone. What nobody waits for (the visit count) is asked for after it.
let shown;
const whenShown = new Promise((resolve) => { shown = resolve; });

// Called once the app has drawn its first screen (PosApp.jsx); later calls do nothing.
export function firstScreenShown() {
  shown();
}

export function afterFirstScreen() {
  return whenShown;
}
