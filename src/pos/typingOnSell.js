import { useEffect, useState, useSyncExternalStore } from "react";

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

// For a Sell screen: [typing, focus handlers for its page]. React's onFocus and onBlur bubble, so the page's own
// handlers see every field inside it. The store is cleared when the screen goes.
export function useTypingOnSell() {
  const [local, setLocal] = useState(false);
  useEffect(() => () => setTyping(false), []);
  const report = (next) => {
    setLocal(next);
    setTyping(next);
  };
  return [local, {
    onFocus: (event) => { if (opensKeyboard(event.target)) report(true); },
    onBlur: (event) => { if (opensKeyboard(event.target) && !opensKeyboard(event.relatedTarget)) report(false); }
  }];
}

// For the shell: true while a text field on Sell has focus.
export function useTypingOnSellShown() {
  return useSyncExternalStore(subscribe, () => typing, () => false);
}
