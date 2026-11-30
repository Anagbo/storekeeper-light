// One bundle for loadJsx holding the app root and the shop functions, so a test switches the same
// shops.js and db.js the rendered app uses (separate loadJsx bundles each have their own copy).
export { default as App } from "../../src/App.jsx";
export { closeShop, createShop, currentShopId, listShops, openShop, saveShopName, startShops } from "../../src/db/shops.js";
export { createProduct } from "../../src/db/products.js";
export { db } from "../../src/db/db.js";
export { appDb } from "../../src/db/appDb.js";
