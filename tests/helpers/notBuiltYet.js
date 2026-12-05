// What the wiring contract already lists but is not built yet. The wiring checks skip only these
// entries. The run that builds an entry removes it from this list.
export const NOT_BUILT_YET = {
  screens: [
    // 87 Who is selling?: shared phone run.
    "87",
    // 88 Seller PIN: shared phone run.
    "88",
    // 89 Phone: shared phone run.
    "89",
    // 90 This phone has records from before: local records runs 3 and 4.
    "90",
    // 91 Records from before (salesperson): local records runs 3 and 4.
    "91"
  ],
  sentences: [
    // 79 not_in_plan: plans and limits run.
    "Your plan does not include this record, so it was not sent.",
    // 79 limit_reached: plans and limits run.
    "Your plan limit was reached, so this was not sent."
  ]
};
