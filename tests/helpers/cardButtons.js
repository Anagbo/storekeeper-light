// A person's page and the Debtors pane (2.5.0): the lines of a credit-sale card are one button that opens 30
// (data-credit-open, src/pos/EventRows.jsx). That is a CARD button. Tests about the person's ACTION buttons
// (Collect, Reminder, Call, Get signature, Invoice, Done ...) tell the two apart here. That a card is a button only
// when a sale is behind it is proved in tests/creditCardTapEdge.test.js.
export const CARD_BUTTON = "[data-credit-open]";
export const ACTION_BUTTON = `button:not(${CARD_BUTTON})`;

// The same two, for the rendered tree of tests/helpers/renderJsx.js.
export const isCardButton = (node) => node?.props?.["data-credit-open"] !== undefined;
export const isActionButton = (node) => node?.type === "button" && !isCardButton(node);
