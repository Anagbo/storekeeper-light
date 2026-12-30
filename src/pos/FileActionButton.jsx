import { useEffect, useRef, useState } from "react";
import { Check, Loader2 } from "lucide-react";
import { PosPrimaryButton, PosSecondaryButton } from "./PosComponents.jsx";

// rules_global.file_action_feedback point 2: what every button does that makes a file and then saves or shares it.
export const BUSY_AT_LEAST_MS = 400;
export const DONE_FOR_MS = 2000;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// One file at a time for the buttons that share this hook. phaseOf(key): "busy", "done" or "idle" for the button `key`;
// busy: one of them is working, so all are disabled.
// run(key, work): work is called at once, inside the tap (a browser allows sharing only shortly after it). It resolves
// when the file was handed over, or to false when the person closed the share sheet: then there is no tick. A failure
// is thrown to the caller, after the shortest busy time, for the screen's own error line.
export function useFileAction() {
  const [state, setState] = useState(null);
  const running = useRef(false);
  const doneTimer = useRef(null);
  useEffect(() => () => clearTimeout(doneTimer.current), []);

  async function run(key, work) {
    if (running.current) return;
    running.current = true;
    clearTimeout(doneTimer.current);
    setState({ key, phase: "busy" });
    const shown = wait(BUSY_AT_LEAST_MS);
    let done = false;
    try {
      done = (await work()) !== false;
    } finally {
      await shown;
      running.current = false;
      setState(done ? { key, phase: "done" } : null);
      if (done) doneTimer.current = setTimeout(() => setState(null), DONE_FOR_MS);
    }
  }

  return { run, busy: state?.phase === "busy", phaseOf: (key) => (state?.key === key ? state.phase : "idle") };
}

// The button itself. The spinner and the tick stand in a slot that is always there, left of the label, so the button
// keeps its size in the three states. main: the solid look; without it the outlined one. look: another button component
// or tag, for a button with a look of its own (Download backup). icon: stands in the slot while nothing happens (Excel and
// CSV); without it the slot is empty then.
export function FileActionButton({ phase, main = false, look: Look = main ? PosPrimaryButton : PosSecondaryButton, icon: Icon = null, children, ...props }) {
  return (
    <Look type="button" data-file-phase={phase} aria-busy={phase === "busy" || undefined} {...props}>
      <span data-file-slot="" aria-hidden="true" className="grid h-5 w-5 shrink-0 place-items-center">
        {phase === "idle" && Icon && <Icon size={20} aria-hidden="true" />}
        {phase === "busy" && <Loader2 size={20} aria-hidden="true" className="motion-safe:animate-spin" />}
        {phase === "done" && <Check size={20} aria-hidden="true" />}
      </span>
      {children}
    </Look>
  );
}
