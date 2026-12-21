import { ChoiceChip, TickBadge } from "./PosComponents.jsx";

// rules_global.owed_redesign 2 and rules_global.count_tiles: one count tile per filter, on the Owed list (32) and the
// Items list (39). Each shows the count in the big number style and the existing label under it; the selected look of
// every chip, with the tick top-right. The accessible name is the label. 56px or taller, three across on the phone
// (labels wrap, never cut off). Wide: each tile sizes to its words and the three fill the row.
// filters: [value, label]. mark: the screen's data-* name on each tile. tabs: the Owed list's tablist roles; else
// the tiles are pressed buttons in a group.
export function CountTiles({ filters, counts, selected: current, onChoose, mark, label: groupLabel, groupMark, tabs = false, wide = false }) {
  return (
    <div className={wide ? "flex shrink-0 gap-2" : "grid shrink-0 grid-cols-3 gap-2"} role={tabs ? "tablist" : "group"} aria-label={groupLabel} {...{ [groupMark]: "" }}>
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
            tick={false}
            onClick={() => onChoose(value)}
            className={`relative min-h-14 flex-col gap-0.5! py-2 text-[17px] ${wide ? "flex-auto px-3" : "px-1.5"}`}
          >
            {selected && <TickBadge data-chip-tick="" className="absolute right-1 top-1" />}
            {counts && <span data-count-tile-number="" {...{ [`${mark}-count`]: "" }} className={`text-[28px] font-amount-big leading-none tabular-nums ${wide ? "px-2.5" : ""}`}>{counts[value]}</span>}
            <span data-count-tile-label="" {...{ [`${mark}-label`]: "" }} className={`min-w-0 max-w-full text-center ${wide ? "whitespace-nowrap" : "[overflow-wrap:anywhere]"}`}>{label}</span>
          </ChoiceChip>
        );
      })}
    </div>
  );
}
