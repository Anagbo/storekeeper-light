import { useEffect, useRef } from "react";

// The phone's back button (and the browser or swipe back gesture) does what the on-screen Back does
// (rules_global.device_back_key).
//
// The in-app stack (PosApp routeState.history) stays the one source of truth. The browser history is
// kept exactly as deep: one entry for every Back it takes to reach the start, and one for every open
// sheet or dialog. A back press uses up one entry and the app goes back one step; the start with
// nothing open has no extra entry, so the press there leaves the app.
//
// Chrome on Android skips entries that a page adds without a tap: after a back or forward, a pushState
// marks EVERY entry of the app as one to jump over, and the next back press closes the app. So an entry
// is only pushed after a tap. What a back press must keep (76, a save running, a question it opened) is
// put back by going forward again to the entry just left, which adds nothing.
//
// Order on a back press: a save running -> nothing happens; an open sheet or dialog -> it closes
// (as its Cancel / Change amount would); otherwise the in-app back. At the start with nothing to go
// back to, the press leaves the app (never trapped).

// One registry per page, even if this module is bundled twice (tests load screens separately).
// movingTo: the entry a go() of a controller is on its way to, or null. It belongs to the page, not to one
// controller, because a shop switch replaces the controller while the move is still on its way.
const store = (globalThis.__posBrowserBack ??= { handlers: [], blockers: 0, onChange: null, movingTo: null });
const handlers = store.handlers;

// An open sheet or dialog: a back press calls `close` instead of leaving the screen.
export function registerBackHandler(close) {
  const entry = { close };
  handlers.push(entry);
  store.onChange?.();
  return () => {
    const index = handlers.indexOf(entry);
    if (index < 0) return;
    handlers.splice(index, 1);
    store.onChange?.();
  };
}

// A save is running: a back press does nothing until the returned release is called.
export function holdBack() {
  store.blockers += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    store.blockers = Math.max(0, store.blockers - 1);
  };
}

export function backIsHeld() {
  return store.blockers > 0;
}

export function hasOpenSheet() {
  return handlers.length > 0;
}

// For tests: forget every registration.
export function resetBrowserBack() {
  handlers.length = 0;
  store.blockers = 0;
  store.onChange = null;
  store.movingTo = null;
}

// The roots of the in-app stack: Sell (20, or 15 when the shop has no item), and 21 "How do you want to
// sell?" on a fresh start (the root of the setup flow). With nothing behind a root, the phone back leaves
// the app (layout_v2 point 2). The other tab roots go Back to Sell.
const ROOT_ROUTES = new Set(["Sell", "SellWithItems", "HowDoYouWantToSell"]);

export function isAtRoot(state) {
  return ROOT_ROUTES.has(state.current) && state.history.length === 0;
}

// For a person who may not sell the start is Home (rules_global.view_only_owner), so Home is the root.
export function isAtHomeRoot(state) {
  return isAtRoot(state) || (state.current === "Home" && state.history.length === 0);
}

const MAX_DEPTH = 50;

// How many Backs lead from this screen to the start: previousState says where one Back goes.
export function backDepth(state, previousState, atRoot = isAtRoot) {
  let depth = 0;
  let current = state;
  while (!atRoot(current) && depth < MAX_DEPTH) {
    const next = previousState(current);
    depth += 1;
    if (next === current) break;
    current = next;
  }
  return depth;
}

// history: window.history (or a test double). getState: the current in-app state.
// goBack: runs the in-app back (PosApp's phone back for the current screen).
// previousState: where that back goes, without doing it.
// atRoot: whether a state is the start, where the press leaves the app.
// defer: runs the history update once the screen has settled (sheets register and leave after a render).
export function createBrowserBack({ history, getState, goBack, previousState, atRoot = isAtRoot, defer = (run) => setTimeout(run, 0) }) {
  let index = history.state?.posDepth ?? 0; // the entry showing; 0 is the page itself
  let top = index;                          // the furthest entry still ahead
  let tapped = true;                        // false after a back or forward, until the next tap
  let queued = false;
  let disposed = false;
  // A move that landed while no controller was listening is over.
  if (store.movingTo === index) store.movingTo = null;

  function travel(steps) {
    store.movingTo = index + steps;
    history.go(steps);
  }

  // Makes the browser history as deep as the app.
  function match() {
    if (disposed || store.movingTo !== null) return;
    const want = backDepth(getState(), previousState, atRoot) + handlers.length;
    if (want < index) {
      travel(want - index);
    } else if (tapped) {
      while (index < want) {
        history.pushState({ posDepth: index + 1 }, "");
        index += 1;
        top = index;
      }
    } else if (want > index && top > index) {
      // No tap since the last back: go forward to the entries just left, never push.
      travel(Math.min(want, top) - index);
    }
  }

  function sync() {
    if (queued) return;
    queued = true;
    defer(() => {
      queued = false;
      match();
    });
  }

  // A click or a key press: entries may be pushed again (Escape is not a tap to the browser).
  function noteTap(event) {
    if (event?.key === "Escape") return;
    tapped = true;
    sync();
  }

  function onPopState(event) {
    const from = index;
    index = event?.state?.posDepth ?? 0;
    top = Math.max(top, from);
    tapped = false;
    const ours = store.movingTo !== null;
    store.movingTo = null;
    // Our own move (or that of the controller this one replaced), the browser's Forward, or a save running: only
    // the history is put right.
    if (ours || index > from || backIsHeld()) {
      sync();
      return;
    }
    const sheet = handlers.at(-1);
    if (sheet) {
      sheet.close();
      sync();
      return;
    }
    if (atRoot(getState())) {
      // Entries left over with nothing to go back to: leave the app now, do not ask for a second press.
      history.back();
      return;
    }
    goBack();
    sync();
  }

  store.onChange = sync;
  return {
    sync,
    noteTap,
    onPopState,
    dispose() {
      disposed = true;
      store.onChange = null;
    }
  };
}

// While `open` is true, a back press calls `close` (the sheet's Cancel / Change amount).
export function useBackHandler(open, close) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return undefined;
    return registerBackHandler(() => closeRef.current());
  }, [open]);
}

// While `busy` is true (a save is running), a back press does nothing.
export function useBackBlock(busy) {
  useEffect(() => {
    if (!busy) return undefined;
    return holdBack();
  }, [busy]);
}