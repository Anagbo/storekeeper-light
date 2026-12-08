// One bundle for loadJsx: My money and the modules that set the role, so a test sets the role on the
// same copies the screen reads with can().
export { default } from "../../src/pos/MyMoney.jsx";
export { appDb } from "../../src/db/appDb.js";
export { rememberShopAccounts } from "../../src/db/shopAccounts.js";
export { resetAuthMemory } from "../../src/sync/auth.js";
export { can } from "../../src/sync/role.js";
export * as shops from "../../src/db/shops.js";
