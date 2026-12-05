// The server's plan refusals at Add a salesperson (84) and Add a shop (86): 403 not_in_plan and 403
// limit_reached (docs/handoff/contract/README.md, "Capabilities and plans"). The screens show them as
// one plain line; there is no Upgrade button or screen yet.
import { ApiError, refresh } from "./auth.js";
import { limit } from "./role.js";

// "notInPlan", "limitReached" or null (any other failure).
export function planRefusalOf(error) {
  if (!(error instanceof ApiError)) return null;
  if (error.code === "not_in_plan") return "notInPlan";
  if (error.code === "limit_reached") return "limitReached";
  return null;
}

// The limit to name in the line (max_salespersons, max_shops). The phone keeps the last one it was
// sent; when it has none (the plan changed since), one refresh brings it. null when still unknown.
export async function knownLimit(name, { refreshSession = refresh } = {}) {
  if (limit(name) === null) await refreshSession().catch(() => {});
  return limit(name);
}
