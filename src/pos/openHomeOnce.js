// Update now opens Home again, once (rules_global.new_version_message): the reload that starts the new version leaves this
// mark in the tab (newVersion.js), and the start of the app takes it (PosApp). Without tab storage the app opens as always.
export const OPEN_HOME = "storekeeper.openHome";

export function takeOpenHome() {
  try {
    const marked = sessionStorage.getItem(OPEN_HOME);
    sessionStorage.removeItem(OPEN_HOME);
    return marked;
  } catch {
    return null;
  }
}
