// Data model 1G-1: which shop is open, without Dexie, so App.jsx can follow it from the first chunk.
// Only src/db/shops.js changes it.
let state = { shopId: null, name: "", generation: 0 };
const listeners = new Set();

export function getShopState() {
  return state;
}

export function updateShopState(changes) {
  state = { ...state, ...changes };
  for (const listener of [...listeners]) listener();
}

export function subscribeShop(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// Changes on every switch (openShop, closeShop); the key of the app tree.
export function shopGeneration() {
  return state.generation;
}
