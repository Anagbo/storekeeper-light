// Client sync 2, step 2: sign in from the browser console during development (no screen yet).
//   await storekeeperSync.setApiUrl("http://localhost:8080")
//   await storekeeperSync.login({ phone: "0241234567", pin: "123456" })
//   storekeeperSync.state()
// Installed only in a dev build (import.meta.env.DEV); a production build never has it.
import * as auth from "./auth.js";

export function installDevConsole(target = globalThis) {
  if (!import.meta.env?.DEV) return false;
  target.storekeeperSync = {
    setApiUrl: auth.setApiUrl,
    getApiUrl: auth.getApiUrl,
    registerShop: auth.registerShop,
    login: auth.login,
    logout: auth.logout,
    refresh: auth.refresh,
    changePin: auth.changePin,
    recoverOwnerPin: auth.recoverOwnerPin,
    newRecoveryCode: auth.newRecoveryCode,
    listDevices: auth.listDevices,
    revokeDevice: auth.revokeDevice,
    state: auth.getAuthState
  };
  return true;
}
