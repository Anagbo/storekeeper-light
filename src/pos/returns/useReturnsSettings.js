import { useLiveQuery } from "dexie-react-hooks";
import { getShopRecord } from "../../db/shops.js";
import { returnsSettingsOf } from "./returnRules.js";

// The owner's two settings of returns, read live, so a pulled change shows at once. undefined until they are known: a
// screen never offers a return, nor draws the switch, by a guess.
export function useReturnsSettings() {
  return useLiveQuery(async () => returnsSettingsOf(await getShopRecord()), []);
}
