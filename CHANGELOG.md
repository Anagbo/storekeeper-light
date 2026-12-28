# Changelog

## 2.2.0 (29 Dec 2026)

- Price levels: Prices in Preferences (owner only) adds, renames and archives levels, at most 5 with unique names, and offers Wholesale and Distributor as names.
- Items: Other prices on New item and Edit item sets the price at each level; a missing or 0 level price falls back to the base price.
- Customers: each customer has the levels allowed and a start level, set with one tick per level on New person and Edit contact.
- Customers: a new screen lists every saved customer, from the Menu and the side menu; on wide screens the first one is open at once.
- Customers and Owed lists: a pale tag shows the level of a person; on the Owed cards it sits on a second line after the due tag.
- Sell: a customer tile with its level tag opens a sheet with the levels and the people (five without a search, those at another level first); the Owe step opens with that customer, the draft keeps customer and level, and the next customer takes their start level.
- Sell: tiles and cart take the level of the sale, and a change of level prices the cart again, never to a line total of 0.
- Sell: a line can have its own level, chosen from the tag under its name; How many? opened from that line offers its price.
- Sell: a question is asked before a person and a level that do not match are kept together; with money received nothing is asked, the prices stay and the sheet says why the levels are greyed.
- Sales: a saved sale keeps its level, and each line its level and price source.
- Export: the sales export names the price level per sale and per line.
- Backup and sync: price levels and item prices are saved, restored, pulled and pushed (database version 5, with one full pull after the upgrade).
- Preferences: a hint under Signature amount and under Prices.
- Older Chrome: rows and cards that were drawn wrong are drawn right.
- Tests only: the delta check fixes and test changes of 28 Dec (no change in behaviour).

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
