// Salesperson limits (owner decision, 2 Dec 2026) and plans: a save the person may not make is refused
// here, before anything is written, so it is never on the phone and never in Not sent. The screens hide
// the buttons; the server refuses the same records (docs/handoff/contract/README.md, "What a salesperson
// may push", and capabilities.json recordKinds).
import { can, roleInShop } from "../sync/role.js";
import { getShopState } from "./shopState.js";

export class OwnerOnlyError extends Error {
  constructor() {
    super("Only the owner can do this.");
    this.name = "OwnerOnlyError";
    this.code = "notAllowed";
  }
}

// Every capability named must be the person's.
export function assertCan(...names) {
  if (!names.every((name) => can(name))) throw new OwnerOnlyError();
}

// The owner who may only look (rules_global.view_only_owner point 2): no shop record is ever made, changed or queued
// on his phone. The server refuses the same with 403 view_only.
export class ViewOnlyError extends Error {
  constructor() {
    super("This person may only look.");
    this.name = "ViewOnlyError";
    this.code = "view_only";
  }
}

// The one guard of every write to a synced table (envelope.js, envelopeBulk.js), before anything is stored. It asks the
// role in the shop that is written to, open or not, and never a right, so a wrong list of rights cannot open it.
export function assertMayWrite(database) {
  if (roleInShop(database?.shopId ?? getShopState().shopId) === "viewer") throw new ViewOnlyError();
}
