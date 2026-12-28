import { ChevronDown, ChevronRight, Tag as TagIcon } from "lucide-react";
import { useLayoutContext } from "./layout.js";
import { CardTitle } from "./ScreenHeader.jsx";

// rules_global.strips: the ONE place that draws a read-only list as white rounded strips on a tinted card, the look of
// Paying today. A list gives data only: its columns and its rows; the card, the heading row and the strips are drawn
// here, so every list has the same sizes (tests/strips.test.js: no other file has the strip's corner, text or tint).

// What is no table stands 10px in, where the words of the strips begin, and is no wider than they are.
const INSET = "[&>:not(table)]:mx-2.5 [&>:not(table)]:max-w-[calc(100%-20px)]";

// The lines a title may take beside its figure (strips point 9).
const TITLE_LINES = 2;

// The ref of a title row: measures the title beside its figure, and marks the row (data-figure-under) when it needs more
// lines than that. Again whenever the row, the title or the figure has another size (a turned phone, a longer amount, the
// app's letters that came late); an observer answers before the frame is drawn, so nothing is seen to move.
function keepTitleShort(row) {
  const [title, figure] = row.children;
  const measure = () => {
    row.removeAttribute("data-figure-under");
    const words = document.createRange();
    words.selectNodeContents(title);
    const lines = new Set([...words.getClientRects()].map(({ top }) => Math.round(top)));
    row.toggleAttribute("data-figure-under", lines.size > TITLE_LINES);
  };
  measure();
  const observer = new ResizeObserver(measure);
  for (const node of [row, title, figure]) observer.observe(node);
  return () => observer.disconnect();
}

// A price level as a pill (price levels design, sections 10 and 11), here for the strips' 15px text: 30px high, a
// price tag and the level's name, cut with an ellipsis, never wider than 45% of its row. selected: the dark fill, for
// the Sell tile's level that is not the base one (every list has the pale one). more: "+1" after the name, never cut.
// Words only, never a button: what holds it is pressed, and names the level.
export function PriceLevelTag({ name, more = 0, selected = false, className = "" }) {
  return (
    <span data-price-level-tag="" data-selected={selected ? "true" : "false"} className={`inline-flex h-[30px] min-w-0 max-w-[45%] items-center gap-1.5 rounded-full px-2.5 text-strip font-name ${selected ? "bg-[#0F172A] text-white" : "bg-[#E2E8F0] text-[#0F172A]"} ${className}`}>
      <TagIcon size={15} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{name}</span>
      {more > 0 && <span data-price-level-more="" className="shrink-0">+{more}</span>}
    </span>
  );
}

// The level on a cart line, inside its tag button (lineLevelTag.jsx): 30px high, the price tag, the level's name cut with
// an ellipsis and a chevron. look: "follows" the sale, outlined; its "own" level, the pale fill; "held" (money
// received), greyed and without the chevron.
const LINE_LEVEL_LOOKS = { follows: "border border-slate-500 bg-white text-[#0F172A]", own: "bg-[#E2E8F0] text-[#0F172A]", held: "bg-[#E2E8F0] text-[#64748B]" };

export function LineLevelPill({ name, look }) {
  return (
    <span data-price-level-tag="" className={`inline-flex h-[30px] min-w-0 max-w-full items-center gap-1.5 rounded-full px-2.5 text-strip font-name ${LINE_LEVEL_LOOKS[look]}`}>
      <TagIcon size={15} aria-hidden="true" className="shrink-0" />
      <span className="truncate">{name}</span>
      {look !== "held" && <ChevronDown size={15} aria-hidden="true" data-line-tag-chevron="" className="shrink-0" />}
    </span>
  );
}

// The tinted card. title: the words of its heading (titleProps: as, id and so on), or left out when the card has a
// heading of its own among its children. What is no table stands 10px in, where the words of the strips begin, and is no
// wider than they are.
// figure: the one total of the card, on the row of its title at the right (strips point 8), both 19px bold. It never
// wraps or shrinks: a title that does not fit beside it goes on to a second line, and the figure stays on the first; a
// title that would need a third line has the figure on a row of its own under it (point 9). figureProps: its data-* mark.
export function StripCard({ as: Tag = "section", title = null, titleProps = {}, figure = null, figureProps = {}, className = "", children, ...rest }) {
  const { as: TitleTag = "h2", ...titleRest } = titleProps;
  return (
    <Tag {...rest} data-strip-card="" className={`flex min-w-0 flex-col rounded-[22px] border border-edge bg-stripe px-[7px] pb-[7px] pt-[9px] text-[17px] text-[#0F172A] [&_[data-card-title]]:text-[19px] [&>table:first-child]:-mt-1.5 ${INSET} ${className}`}>
      {title !== null && figure === null && <CardTitle as={TitleTag} {...titleRest}>{title}</CardTitle>}
      {figure !== null && (
        <div ref={keepTitleShort} data-title-row="" className="flex min-w-0 items-baseline justify-between gap-x-3 data-figure-under:flex-col data-figure-under:items-stretch">
          <CardTitle as={TitleTag} {...titleRest} className="flex-1 text-[19px]!">{title}</CardTitle>
          <strong data-title-figure="" {...figureProps} className="shrink-0 whitespace-nowrap in-data-figure-under:self-end text-[19px] font-amount-big leading-snug tabular-nums">{figure}</strong>
        </div>
      )}
      {children}
    </Tag>
  );
}

// The parts of a card with more than one list (Busiest days and hours), beside each other or under each other; each part
// is a StripPart, whose words and strips stand as in a card, with a smaller heading of its own.
export function StripParts({ sideBySide = false, className = "", children }) {
  return <div className={`mx-0! grid max-w-full! min-w-0 ${sideBySide ? "grid-cols-2" : "grid-cols-1"} ${className}`}>{children}</div>;
}

export function StripPart({ className = "", children, ...rest }) {
  return <div {...rest} data-strip-part="" className={`flex min-w-0 flex-col [&_[data-card-title]]:text-[17px]! ${INSET} ${className}`}>{children}</div>;
}

// 1px of the 6px and 10px is the strip's own line (styles.css strip-edge).
const CELL = "py-[5px] leading-snug first:pl-[9px] last:pr-[9px] not-first:pl-[var(--strip-gap)]";
const STRIP = `${CELL} border-y border-strip-edge bg-white first:rounded-l-strip first:border-l last:rounded-r-strip last:border-r`;
const HEAD = "pb-0 pt-1 leading-snug whitespace-nowrap font-button text-[#475569] first:pl-2.5 last:pr-2.5 not-first:pl-[var(--strip-gap)]";

// The columns stand closer the more there are, so that the name has room (column_headings point 11).
function gapOf(count, wide) {
  if (wide) return count > 3 ? "16px" : "24px";
  return count > 2 ? "8px" : "12px";
}

// The bar under the words of a row, drawn by flex shares of whole numbers against the biggest (no percentages); never
// under 2px, and nothing at all for 0.
function StripBar({ value, biggest, colour }) {
  return (
    <span aria-hidden="true" data-bar="" className="absolute inset-x-2.5 bottom-2 flex h-2">
      {value > 0 && <span className={`block h-2 min-w-[2px] rounded-full ${colour}`} style={{ flexGrow: value, flexBasis: 0 }} />}
      <span className="block h-2" style={{ flexGrow: biggest - value, flexBasis: 0 }} />
    </span>
  );
}

/**
 * columns: [{ id, head, main, words, width }], in order; the heading row and every strip are made from them.
 *   head: the word above the column; a table without any has no heading row.
 *   main: the column of the names (the first when none says so): at the left, takes the room there is, and a long name
 *     wraps. A column before it is words at the left too; the ones after it never wrap and end at the right.
 *   words: the column has words or dates, not amounts: not bold. width: the least width (a CSS length).
 * rows: [{ key, cells, helper, bar, plain, reason, open, ...props }]
 *   cells: { [column id]: what is in it }. helper: the 13px line under the name. bar: { value, biggest, colour }, or
 *   nothing. plain: the row that is no item or person (its name is not in the weight of a name). reason: words in place
 *   of the cells after the first value. open: the props of the button that opens the row; it lies over the whole strip,
 *   which is 56px then and has an arrow. props: the rest goes on the row (its data-* mark).
 */
export function StripTable({ columns, rows, tableRef, className = "" }) {
  const { wide } = useLayoutContext();
  const main = Math.max(0, columns.findIndex((column) => column.main));
  const arrow = rows.some((row) => row.open);
  const heads = columns.some((column) => column.head);
  return (
    // The 6px between the strips is also under the last one: the margin takes it back.
    <table ref={tableRef} data-strips="" className={`-mb-1.5 w-full border-separate border-spacing-x-0 border-spacing-y-1.5 text-strip ${className}`} style={{ "--strip-gap": gapOf(columns.length, wide) }}>
      {heads && (
        <thead>
          <tr data-column-heads="">
            {columns.map(({ id, head }, index) => <th key={id} scope="col" className={`${HEAD} ${index > main ? "text-right" : "text-left"}`}>{head}</th>)}
            {arrow && <td />}
          </tr>
        </thead>
      )}
      <tbody>
        {rows.map((row) => <Strip key={row.key} columns={columns} main={main} row={row} />)}
      </tbody>
    </table>
  );
}

function Strip({ columns, main, row }) {
  const { key: _key, cells, helper = null, bar = null, plain = false, reason = null, open = null, ...rest } = row;
  // Room for the bar: 8px, and 4px above it.
  const room = bar ? "pb-[19px]" : "";
  // With a reason only the first value after the name stays.
  const shown = reason ? columns.slice(0, main + 2) : columns;
  return (
    <tr {...rest} data-strip={open ? "open" : "read"} tabIndex={open ? undefined : -1} className={`relative ${open ? "h-14" : "h-11"}`}>
      {shown.map(({ id, words, width }, index) => {
        const style = width ? { minWidth: width } : undefined;
        if (index < main) return <td key={id} data-row-lead="" style={style} className={`${STRIP} ${room} font-body`}>{cells[id]}</td>;
        if (index > main) return <td key={id} data-row-fact="" style={style} className={`${STRIP} ${room} whitespace-nowrap text-right tabular-nums ${words ? "font-body" : "font-amount"}`}>{cells[id]}</td>;
        const name = <span data-row-name="">{cells[id]}</span>;
        return (
          <th key={id} scope="row" style={style} className={`${STRIP} ${room} w-full text-left [overflow-wrap:anywhere] ${plain ? "font-body" : "font-name"}`}>
            {open ? <button type="button" {...open} className="-my-[5px] min-h-12 w-full py-[5px] text-left after:absolute after:inset-0 after:rounded-strip focus-visible:outline-none focus-visible:after:outline focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary-ring">{name}</button> : name}
            {helper && <span data-strip-helper="" className="block text-helper font-body text-[#475569]">{helper}</span>}
            {bar && <StripBar {...bar} />}
          </th>
        );
      })}
      {reason && <td data-row-reason="" colSpan={columns.length - shown.length} className={`${STRIP} font-body text-[#475569]`}>{reason}</td>}
      {open && <td className={`${STRIP} text-[#475569]`}><ChevronRight size={22} aria-hidden="true" /></td>}
    </tr>
  );
}

// A summary row (Total, Paid back): under the strips on the tint, below a 1px line, never a strip. line false: another
// one under the first, with no line of its own. tone: the colour of its words.
export function StripTotal({ label, line = true, tone = "text-[#0F172A]", children, ...rest }) {
  return (
    <p {...rest} data-strip-total="" className={`flex min-h-12 min-w-0 items-center justify-between gap-3 text-[17px] ${line ? "mt-2 border-t border-edge-mid pt-1" : ""} ${tone}`}>
      <span className="min-w-0 font-amount">{label}</span>
      <strong className="shrink-0 whitespace-nowrap font-amount tabular-nums">{children}</strong>
    </p>
  );
}
