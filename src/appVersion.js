// Which build is running. Vite writes both values in at build time (vite.config.js, define); where it did not, as in
// the tests, they are 0.0.0 and dev. The number itself lives in package.json only (docs/versioning.md).
import { posText } from "./pos/i18n.js";

export const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "0.0.0";
export const APP_COMMIT = typeof __APP_COMMIT__ === "string" ? __APP_COMMIT__ : "dev";

export function versionLine() {
  return posText("settings.versionLine", { version: APP_VERSION, commit: APP_COMMIT });
}
