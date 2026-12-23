// The database modules a save loads on demand. A save never starts the first request for one: the
// screen asks for the modules it needs when it opens (requestSaveModules), so by the time Save is
// pressed the module is already here, even if the connection has dropped since.
export const saveModuleLoaders = {
  debts: () => import("../db/debts.js"),
  debtLedger: () => import("../db/debtLedger.js"),
  suppliers: () => import("../db/suppliers.js"),
  customerContact: () => import("../db/customerContact.js"),
  stock: () => import("../db/stock.js")
};

const requested = new Map();
const loaded = new Map();

// The module, from the early request when there is one. A failed load is forgotten, so the next
// save asks again. `loaders` is for tests, which pass fakes; the app always uses the table above.
export function loadSaveModule(name, loaders = saveModuleLoaders) {
  if (!requested.has(name)) {
    const pending = Promise.resolve().then(() => loaders[name]());
    pending.then((module) => {
      if (requested.get(name) === pending) loaded.set(name, module);
    }, () => {
      if (requested.get(name) === pending) requested.delete(name);
    });
    requested.set(name, pending);
  }
  return requested.get(name);
}

// Runs a save with its module. A module already loaded is used at once, so the save opens its
// transaction in the same moment as a save that needs no module (a cash sale): two saves started
// together keep their order. A module still loading (the screen opened offline or on a slow line) is
// waited for, and a save started meanwhile may be saved first; nothing is queued.
export function withSaveModule(name, use) {
  const module = loaded.get(name);
  if (!module) return loadSaveModule(name).then(use);
  try {
    return Promise.resolve(use(module));
  } catch (error) {
    return Promise.reject(error);
  }
}

// Fire and forget: a failure shows nothing here; Save plan reports it when it is pressed.
export function requestSaveModules(names, loaders) {
  for (const name of names) loadSaveModule(name, loaders).catch(() => {});
}

export function isModuleLoadError(error) {
  const text = `${error?.name ?? ""} ${error?.message ?? ""}`;
  return /dynamically imported module|importing a module script failed|ChunkLoadError|Unable to preload/i.test(text);
}

// Test hook: forget what was requested.
export function resetSaveModules() {
  requested.clear();
  loaded.clear();
}
