// The shared label-value row (wiring "Key-value rows", 16 Nov 2026): used by the What happened cards (EventRows.jsx) and by
// the summaries on 29, 43, 54, 56, 64, 68 and 69. Label grey and regular on the left (never wraps), value
// bold on the right (wraps inside its own column), a thin line above each row. `tone="onDark"` is the light-on-dark variant for
// the green card on 56: white text, the line in white at about 35% opacity.
const ROW_TONES = {
  light: { row: "border-edge-mid", label: "text-slate-700" },
  onDark: { row: "border-white/35", label: "text-on-primary" }
};

// `valueClass` colours the value (the 16/27 "Received ✓" is green); dark by default.
// Type weights: the label is body, the value name; a money value (`amount`) is the amount role.
export function EventDetail({ label, name, valueProps, valueClass = "", tone = "light", amount = false, children }) {
  const colours = ROW_TONES[tone] ?? ROW_TONES.light;
  return (
    <div data-event-detail={name} className={`grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 border-t ${colours.row} py-1.5 last:pb-0`}>
      {/* No label: the value says it itself (53, a tag reading "Due in 3 days"). */}
      {label ? <dt className={`whitespace-nowrap font-body ${colours.label}`}>{label}</dt> : null}
      <dd {...valueProps} className={["min-w-0 text-right [overflow-wrap:anywhere]", label ? "" : "col-start-2", amount ? "font-amount" : "font-name", valueClass].filter(Boolean).join(" ")}>{children}</dd>
    </div>
  );
}

// The block that holds the rows (a description list). 18px like the card on 72; `size="base"` is the 16px
// status rows under the chips on 16 and 27.
const ROW_SIZES = { lg: "text-lg", base: "text-[17px]" };
export function KeyValueRows({ name, size = "lg", className = "", children, ...rest }) {
  return <dl {...rest} data-kv-rows={name} className={["flex min-w-0 flex-col", ROW_SIZES[size] ?? ROW_SIZES.lg, className].filter(Boolean).join(" ")}>{children}</dl>;
}
