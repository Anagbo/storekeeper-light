import { useEffect, useRef, useState, useSyncExternalStore } from "react";

// layout_v2 point 7 KEYBOARD (hard rule, V2-2): while Find item, or any text field on Sell, has focus, the tab bar,
// the Sell bar and the Items | Amount switch are hidden, so at least two full tile rows show over the keyboard on a
// 340x667 phone. They come back when the focus leaves. Nothing else changes: the cart and the typed search stay.
// The Sell screens report the focus here (useTypingOnSell); PosApp reads it for the tab bar (useTypingOnSellShown).
let typing = false;
const listeners = new Set();
function setTyping(next) {
  if (typing === next) return;
  typing = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// A text field (not a button, checkbox or the keypad's keys): the ones that open the phone's keyboard.
export function opensKeyboard(element) {
  if (!element || typeof element.matches !== "function") return false;
  if (element.matches("textarea, [contenteditable=''], [contenteditable='true']")) return true;
  return element.matches("input") && !["button", "checkbox", "radio", "submit", "reset", "range", "color", "file", "image", "hidden"].includes(String(element.type).toLowerCase());
}

// The rows and bars that come back after typing move what is under the finger, so the tap that takes the focus away was
// lost, and the next one could press another item. They wait for the end of the press and this much longer, for its
// click and for a second tap; each press starts the wait again. Longer than the time between two taps of a quick seller.
const AFTER_PRESS_MS = 700;
// A press whose end is never heard does not keep them away for good.
const LONGEST_PRESS_MS = 5000;

// Is a text field being typed in? [typing, focus handlers for the element around the fields]; React's onFocus and onBlur
// bubble. Sell and Items on the phone. The end is told once the finger is gone, and at once when no press took the focus
// away. onChange: told the same.
export function useTyping(onChange) {
  const [typing, setLocal] = useState(false);
  const focused = useRef(false);
  const quietAt = useRef(0);
  const timer = useRef(null);
  const report = (next) => {
    setLocal(next);
    onChange?.(next);
  };
  const end = () => {
    clearTimeout(timer.current);
    const wait = quietAt.current - performance.now();
    if (wait > 0) timer.current = setTimeout(end, wait);
    else report(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  // The finger may be anywhere, so it is heard on the window.
  useEffect(() => {
    if (!typing || typeof window === "undefined" || !window.addEventListener) return undefined;
    const waits = (ms) => () => {
      quietAt.current = performance.now() + ms;
      if (!focused.current) end();
    };
    const heard = [["pointerdown", waits(LONGEST_PRESS_MS)], ["pointerup", waits(AFTER_PRESS_MS)], ["pointercancel", waits(AFTER_PRESS_MS)]];
    for (const [name, listener] of heard) window.addEventListener(name, listener, true);
    return () => { for (const [name, listener] of heard) window.removeEventListener(name, listener, true); };
  }, [typing]);
  return [typing, {
    onFocus: (event) => {
      if (!opensKeyboard(event.target)) return;
      clearTimeout(timer.current);
      focused.current = true;
      report(true);
    },
    onBlur: (event) => {
      if (!opensKeyboard(event.target) || opensKeyboard(event.relatedTarget)) return;
      focused.current = false;
      end();
    }
  }];
}

// For a Sell screen: useTyping, told to the shell too. The store is cleared when the screen goes.
export function useTypingOnSell() {
  useEffect(() => () => setTyping(false), []);
  return useTyping(setTyping);
}

// For the shell: true while a text field on Sell has focus.
export function useTypingOnSellShown() {
  return useSyncExternalStore(subscribe, () => typing, () => false);
}
