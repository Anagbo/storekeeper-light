// One bundle for loadJsx: MoneyField and the shop state it reads, so a test switches the shop
// currency on the same copy the field uses.
export { default as MoneyField } from "../../src/pos/MoneyField.jsx";
export { updateShopState } from "../../src/db/shopState.js";
export { fieldPlaceholder } from "../../src/pos/fieldPlaceholder.js";
export { HiddenAmount, hiddenAmountText } from "../../src/pos/HiddenAmount.jsx";
