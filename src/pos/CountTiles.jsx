import { ChoiceChip } from "./PosComponents.jsx";

// rules_global.owed_redesign 2 and rules_global.count_tiles: one count tile per filter, on the Owed list (32) and the
// Items list (39). Each shows the count, 19px bold as the amounts of the screen on a 28px line (sweep_30b_run2 point 1:
// the chip keeps its height), and the existing label under it; the selected look of every chip, with the tick top-right. The accessible name is the label. 56px or taller, three across on the phone
// (labels wrap, never cut off). Wide: each tile sizes to its words and the three fill the row.
// filters: [value, label]. mark: the screen's data-* name on each tile. tabs: the Owed list's tablist roles; else
// the tiles are pressed buttons in a group.
export function CountTiles({ filters, counts, selected: current, onChoose, mark, label: groupLabel, groupMark, tabs = false, wide = false }) {
  // Four on the phone (95) stay in one row at 340px: each is as wide as its word needs, as on wide.
  const four = !wide && filters.length > 3;
  return (
    <div className={wide ? "flex shrink-0 gap-2" : four ? "flex shrink-0 gap-1.5" : "grid shrink-0 grid-cols-3 gap-2"} role={tabs ? "tablist" : "group"} aria-label={groupLabel} {...{ [groupMark]: "" }}>
      {filters.map(([value, label]) => {
        const selected = value === current;
        return (
          <ChoiceChip
            kind="view"
            key={value}
            {...(tabs ? { role: "tab", "aria-pressed": undefined, "aria-selected": selected } : {})}
            aria-label={label}
            {...{ [mark]: value }}
            selected={selected}
            onClick={() => onChoose(value)}
            className={`min-h-14 flex-col gap-0.5! py-2 text-[17px] ${wide ? "flex-auto px-3" : four ? "flex-auto px-1!" : "px-1.5"}`}
          >
            {counts && <span data-count-tile-number="" {...{ [`${mark}-count`]: "" }} className={`text-[19px] font-amount-big leading-[28px] tabular-nums ${wide ? "px-2.5" : ""}`}>{counts[value]}</span>}
            <span data-count-tile-label="" {...{ [`${mark}-label`]: "" }} className={`min-w-0 max-w-full text-center ${wide || four ? "whitespace-nowrap" : "[overflow-wrap:anywhere]"}`}>{label}</span>
          </ChoiceChip>
        );
      })}
    </div>
  );
}
