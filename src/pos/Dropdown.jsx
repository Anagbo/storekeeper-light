import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { SECONDARY_DISABLED, SECONDARY_TINT } from "./softTile.js";

const FOCUS_RING = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-ring";
const MOVES = { ArrowDown: (at, count) => (at + 1) % count, ArrowUp: (at, count) => (at - 1 + count) % count, Home: () => 0, End: (at, count) => count - 1 };

// The colours of an option side by side in one small round. Decoration: the label says which one it is.
function Swatch({ colours }) {
  return (
    <span aria-hidden="true" data-swatch="" className="flex h-6 w-6 shrink-0 overflow-hidden rounded-full border border-edge-strong">
      {colours.map((colour, index) => <span key={index} className="h-full flex-1" style={{ backgroundColor: colour }} />)}
    </span>
  );
}

// One 52px button (an optional icon or the current swatch, the current label, a chevron) and the list it opens, the
// current option with a check and a light fill. Arrow keys, Home and End move, Escape and an outside tap close.
// options: [{ value, label, swatch: [colour, ...], disabled, reason }] in order; value: the current one.
// onChoose is told every pick, the current option too. The list lies over what is under it; inline: it opens in the
// page and pushes that down (inside a card that cuts what sticks out).
// labelledBy names the list. id: the button's id, and its name is then the label with the current option.
// name: the test markers, data-<name>-selector, -dropdown, -current and -option.
export function Dropdown({ options, value, onChoose, name, id, labelledBy, describedBy, icon: Icon, inline = false, disabled = false, className = "" }) {
  const [opened, setOpen] = useState(false);
  const open = opened && !disabled;
  const wrapRef = useRef(null);
  const buttonRef = useRef(null);
  const listRef = useRef(null);
  const current = options.find((option) => option.value === value) ?? options[0];
  const close = () => {
    buttonRef.current?.focus?.();
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return undefined;
    listRef.current?.querySelector?.('[aria-selected="true"]')?.focus();
    if (typeof document === "undefined") return undefined;
    // An inline list moves the page when it closes, so it waits for the click: the tap still lands where it began.
    const tap = inline ? "click" : "pointerdown";
    const outside = (event) => { if (!wrapRef.current?.contains?.(event.target)) setOpen(false); };
    document.addEventListener(tap, outside);
    return () => document.removeEventListener(tap, outside);
  }, [open, inline]);

  function handleKeyDown(event) {
    if (disabled) return undefined;
    if (!open) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return undefined;
      event.preventDefault();
      setOpen(true);
      return undefined;
    }
    // Tab moves on from the button, as if the list had never been open.
    if (event.key === "Tab") return close();
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return close();
    }
    if (!MOVES[event.key]) return undefined;
    event.preventDefault();
    const items = [...(listRef.current?.querySelectorAll?.('[role="option"]') ?? [])];
    if (items.length) items[MOVES[event.key](items.indexOf(document.activeElement), items.length)].focus();
    return undefined;
  }

  const place = inline ? "mt-2" : "absolute left-0 right-0 top-full z-40 mt-1 max-h-[60vh] overflow-y-auto shadow-lg";
  return (
    <div ref={wrapRef} {...{ [`data-${name}-selector`]: "" }} onKeyDown={handleKeyDown} className={`relative min-w-0 ${className}`}>
      <button ref={buttonRef} type="button" id={id} {...{ [`data-${name}-dropdown`]: "" }} disabled={disabled} aria-labelledby={id && `${labelledBy} ${id}`} aria-describedby={describedBy} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((now) => !now)} className={`flex h-[52px] w-full min-w-0 items-center gap-2 rounded-[14px] border-2 border-transparent px-3 text-left text-[17px] font-button ${SECONDARY_TINT} ${SECONDARY_DISABLED} ${FOCUS_RING}`}>
        {Icon && <Icon size={22} aria-hidden="true" className="shrink-0" />}
        {current.swatch && <Swatch colours={current.swatch} />}
        <span {...{ [`data-${name}-current`]: "" }} className="min-w-0 flex-1 truncate">{current.label}</span>
        <ChevronDown size={22} aria-hidden="true" className="shrink-0" />
      </button>
      {open && (
        <div ref={listRef} role="listbox" aria-labelledby={labelledBy} className={`flex flex-col gap-1 rounded-[14px] border-2 border-edge-strong bg-white p-1 ${place}`}>
          {options.map((option) => {
            const selected = option.value === current.value;
            const look = selected ? "bg-light text-on-light-alt" : option.disabled ? "text-[#64748B]" : "text-[#0F172A]";
            return (
              <button key={option.value} type="button" role="option" aria-selected={selected} aria-disabled={option.disabled || undefined} tabIndex={-1} {...{ [`data-${name}-option`]: option.value }}
                onClick={() => { if (option.disabled) return; close(); onChoose(option.value); }}
                className={`flex min-h-[52px] w-full min-w-0 shrink-0 items-center gap-2 rounded-[10px] px-2 py-1 text-left text-[17px] font-name leading-tight ${FOCUS_RING} ${look}`}>
                {option.swatch && <Swatch colours={option.swatch} />}
                <span className="line-clamp-2 min-w-0 flex-1 [overflow-wrap:anywhere]">{option.label}{option.disabled && option.reason && <span className="block font-body">{option.reason}</span>}</span>
                {selected && <Check size={20} aria-hidden="true" className="shrink-0" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
