// My money's shop dropdown (rules_global.money_controls) in a tree of tests/helpers/renderJsx.js.
import { walk } from "./renderJsx.js";

export const shopDropdown = (tree) => [...walk(tree)].find((node) => node?.props?.["data-shop-dropdown"] !== undefined);
export const shopOption = (tree, value) => [...walk(tree)].find((node) => node?.props?.["data-shop-option"] === value);

// Opens the list and presses the option: "all" or a shop's id.
export function chooseShop(view, value) {
  shopDropdown(view.tree).props.onClick();
  view.rerender();
  shopOption(view.tree, value).props.onClick();
  view.rerender();
}
