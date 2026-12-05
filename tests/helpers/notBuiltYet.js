// What the wiring contract already lists but is not built yet. The wiring checks skip only these
// entries. The run that builds an entry removes it from this list.
export const NOT_BUILT_YET = {
  screens: [
    // 87 Who is selling?: shared phone run.
    "87",
    // 88 Seller PIN: shared phone run (only its owner sets mode is built, as a sheet on 89).
    "88"
  ],
  sentences: []
};
