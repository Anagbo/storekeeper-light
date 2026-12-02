// Salesperson limits (owner decision, 2 Dec 2026): a save only the owner may make is refused here, before
// anything is written, so it is never on the phone and never in Not sent. The screens hide the buttons;
// the server refuses the same records (docs/handoff/contract/README.md, "What a salesperson may push").
import { isOwner } from "../sync/role.js";

export class OwnerOnlyError extends Error {
  constructor() {
    super("Only the owner can do this.");
    this.name = "OwnerOnlyError";
  }
}

export function assertOwner() {
  if (!isOwner()) throw new OwnerOnlyError();
}
