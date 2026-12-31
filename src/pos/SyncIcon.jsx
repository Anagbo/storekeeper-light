import { Cloud, Smartphone } from "lucide-react";

// The icon of each sync state (rules_global.sync_status): the app's icon set has the cloud and the phone, and draws the
// small mark given to it inside, in its own line. The words are always the accessible name of what holds the icon.
const MARKS = {
  saved: <path d="m9.2 13.6 2 2 3.8-3.8" />,
  device: <path d="m9.4 11.2 1.9 1.9 3.3-3.6" />,
  syncing: (
    <g className="motion-safe:animate-spin" style={{ transformOrigin: "12px 13.6px" }}>
      <path d="M14.8 14.2a2.9 2.9 0 0 1-5.3 1" />
      <path d="M9.2 13a2.9 2.9 0 0 1 5.3-1" />
      <path d="M14.8 10.4v1.8H13" />
      <path d="M9.2 16.8V15H11" />
    </g>
  ),
  waiting: <path d="M8.4 14h.01M12 14h.01M15.6 14h.01" />,
  notSent: <path d="M12 10v3.4M12 16h.01" />,
  signIn: <><circle cx="12" cy="11.6" r="1.6" /><path d="M9 16.4a3 3 0 0 1 6 0" /></>
};

export default function SyncIcon({ kind, size = 26, className = "" }) {
  const Shape = kind === "device" ? Smartphone : Cloud;
  return <Shape data-sync-icon={kind} size={size} strokeWidth={2} aria-hidden="true" className={`shrink-0 ${className}`}>{MARKS[kind]}</Shape>;
}
