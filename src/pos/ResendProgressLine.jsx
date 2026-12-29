import { useEffect, useRef, useState } from "react";
import { Check, CloudOff, CloudUpload } from "lucide-react";
import { RESEND_DONE_MS } from "../hooks/useResendProgress.js";
import { posText as t } from "./startTexts.js";

const formatCount = (count = 0) => String(count).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const looks = {
  running: { icon: CloudUpload, colour: "bg-status-green-50 text-status-green-950", text: "status.resendRunning" },
  paused: { icon: CloudOff, colour: "bg-status-amber-soft text-status-brown", text: "status.resendPaused" },
  done: { icon: Check, colour: "bg-status-green-50 text-status-green-950", text: "status.resendDone" }
};

export default function ResendProgressLine({ progress, visible = true }) {
  const phase = progress?.phase;
  const previous = useRef();
  const [announcement, setAnnouncement] = useState("");
  const look = looks[phase];
  const words = look && t(look.text, {
    done: formatCount(progress.sent),
    total: formatCount(progress.total)
  });
  useEffect(() => {
    if (!visible) {
      setAnnouncement("");
      return;
    }
    if (phase === previous.current) return;
    const resumed = phase === "running" && previous.current === "paused";
    previous.current = phase;
    setAnnouncement(resumed ? "" : words ?? "");
  }, [phase, visible, words]);

  return (
    <>
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true" data-resend-announcement="">{visible ? announcement : ""}</p>
      {visible && look && (
        <div
          data-resend-progress={phase}
          className={`pointer-events-none w-full shrink-0 px-3 py-2 text-[17px] leading-snug ${look.colour} ${phase === "done" ? "pos-notice-fade" : ""}`}
          style={phase === "done" ? { animationDelay: `${RESEND_DONE_MS - 600}ms` } : undefined}
        >
          <div className="flex items-start gap-2">
            <look.icon size={20} aria-hidden="true" className="shrink-0" />
            <p className="min-w-0">{words}</p>
          </div>
          {phase === "running" && (
            <div aria-hidden="true" className="mt-1 h-1 overflow-hidden rounded-full bg-status-green-200">
              <div className="h-full origin-left bg-status-green-800" style={{ transform: `scaleX(${progress.sent / progress.total})` }} />
            </div>
          )}
        </div>
      )}
    </>
  );
}
