// Salesperson limits (owner decision, 2 Dec 2026) and plans: a save the person may not make is refused
// here, before anything is written, so it is never on the phone and never in Not sent. The screens hide
// the buttons; the server refuses the same records (docs/handoff/contract/README.md, "What a salesperson
// may push", and capabilities.json recordKinds).
import { can } from "../sync/role.js";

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
