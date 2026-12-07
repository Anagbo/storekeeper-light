import { createContext, useContext, useEffect, useRef } from "react";

// rules_global.leave_question (decided 24 Nov 2026): one rule and one mechanism. A screen that holds
// typed values registers whether they differ from what was saved or from the start, with its own
// question (useLeaveGuard). PosApp asks it before every exit that would drop the values (Back, a
// device Back, a tab, the header Home, Home in the Menu, the wide sidebar) and shows the one
// LeaveDraftDialog. The flag is cleared when the screen unmounts, so it can never trap the owner.

// PosApp provides { guards, asking }: guards.entry is the registered screen (or null) and guards.ask
// (proceed) asks first when needed; asking is true while the question is open.
export const LeaveGuardContext = createContext(null);

// PosApp: the one registry, the same object for the life of the app.
export function useLeaveGuards() {
  const ref = useRef(null);
  ref.current ??= { entry: null, ask: (proceed) => proceed() };
  return ref.current;
}

// Should an exit ask?
export function guardAsks(entry) {
  return Boolean(entry?.dirty);
}

// A screen: dirty is whether the values differ from the start; question is its own wording.
// Returns askFirst(proceed) for its own in-page switches (wide Items rows), release() for a
// successful save that leaves (nothing is lost), and asking (the question is open).
// enabled: false when another component owns the question for this screen (the wide Items pane).
export function useLeaveGuard(dirty, question, { enabled = true } = {}) {
  const context = useContext(LeaveGuardContext);
  const entryRef = useRef(null);
  entryRef.current ??= { dirty: false, question };
  const entry = entryRef.current;
  useEffect(() => {
    entry.dirty = Boolean(dirty);
    entry.question = question;
  }, [dirty, question]);
  useEffect(() => {
    const guards = context?.guards;
    if (!guards || !enabled) return undefined;
    guards.entry = entry;
    return () => {
      entry.dirty = false;
      if (guards.entry === entry) guards.entry = null;
    };
  }, [context?.guards, enabled]);
  return {
    askFirst(proceed) {
      const guards = context?.guards;
      if (guards && guards.entry === entry) guards.ask(proceed);
      else proceed();
    },
    release() { entry.dirty = false; },
    asking: Boolean(context?.asking)
  };
}
