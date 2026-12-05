// One bundle for loadJsx: Add a shop (86) and Add a salesperson (84) with the auth client and shops they
// use, for tests/planLimitNotice.test.js.
export { default as AddShop } from "../../src/pos/AddShop.jsx";
export { AddSalesperson } from "../../src/pos/StaffScreens.jsx";
export { appDb } from "../../src/db/appDb.js";
export { rememberShopAccounts } from "../../src/db/shopAccounts.js";
export { ApiError, loadAuth, resetAuthMemory, setApiUrl, setAuthFetch } from "../../src/sync/auth.js";
export { closeShop, createShop, currentShopId, startShops } from "../../src/db/shops.js";
export { stopShopSync } from "../../src/sync/engine.js";
