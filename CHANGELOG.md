# Changelog

## 2.1.2 (28 Dec 2026)

- Start and Home: a loading line now ends after 15 s with words and Try again; a database that does not open shows the start problem, and an app file that does not arrive no longer leaves a blank page.
- Screens: a screen file that does not arrive is asked for twice, has a time limit, then shows the amber line saying the server could not be reached, with Try again.
- Sign-in: joining a shop has a time limit and can be tried again; a join that is given up on never lists the shop.
- Sell: the Amount tab has the same full-width Next bar as Items, with the reason line above it.
- Sell: the sale summary is a button above a full-width Next and opens the sale sheet; the row beside Next is gone.
- Sell: the summary button is hidden while the sale sheet is open, and its space stays.
- Items: a row tapped right after Saved no longer opens the leave question.
- Back key: switching shop never takes the app off its page.
- Wide dialogs: a closing dialog leaves focus alone while another dialog is open.
- Tests only: the delta check fixes of 27 and 28 Dec (no change in behaviour).

## 2.1.1 (27 Dec 2026)

- The phone back key now goes back one screen at a time and leaves the app only from the start screen (one history entry per screen, added only after a tap; sheets and dialogs close first; 76 and Choose your own PIN keep the person).
- Collect payment closes to the screen it was opened on.
- Review and charge has no Back (the X closes it) and Done is full width.
- Correct balance, Pay supplier, Edit supplier, Edit contact, Correct delivery, Set PIN, Unlock and Change PIN have no Cancel (the X closes them; the main button is full width on phones).
- Sell: the disabled Next is full width above its reason line, and a selected item tile has a minus pill that takes one off (removes the line at 1).

## 2.1.0 (26 Dec 2026)

- PDF receipt next to Send receipt and Copy receipt (sale, credit sale, payment; sheet Receipt, button Share).
- New sale on 30 and Done on 31 pinned at the bottom on small phones.
- Signature amount in Settings, Preferences card (a saved 0 reads Never).
- Footer of the invoice and the PDF receipt: shop name · Powered by StoreKeeper.
- Version line at the end of Settings.

## 2.0.0 (26 Dec 2026)

Version 2 of the app (git tag v2-release).
