import { useEffect, useState } from "react";

// How much of the bottom of the page the keyboard covers (0 without one), for a sheet fixed there.
export function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const win = globalThis.window;
    const visible = win?.visualViewport;
    if (!visible) return undefined;
    const read = () => setInset(Math.max(0, Math.round(win.innerHeight - visible.height - visible.offsetTop)));
    read();
    visible.addEventListener("resize", read);
    visible.addEventListener("scroll", read);
    return () => {
      visible.removeEventListener("resize", read);
      visible.removeEventListener("scroll", read);
    };
  }, []);
  return inset;
}

// A phone keyboard can cover the bottom of the page without resizing it. When `key` is set (a card has
// opened) the element is scrolled into view; with `follow`, again whenever the visible area changes, so
// it stays above the keyboard. Visible area only: the layout mode still comes from layout.js.
export function useShowAboveKeyboard(ref, key, { follow = true } = {}) {
  useEffect(() => {
    if (!key) return undefined;
    const win = globalThis.window;
    const visible = win?.visualViewport;
    const show = () => {
      const covered = Boolean(visible) && win.innerHeight - visible.height > 100;
      ref.current?.scrollIntoView?.({ block: covered ? "end" : "nearest" });
    };
    show();
    if (!follow) return undefined;
    visible?.addEventListener?.("resize", show);
    return () => visible?.removeEventListener?.("resize", show);
  }, [key]);
}
