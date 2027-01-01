# Changelog

## 2.5.0 (1 Jan 2027)

Needs the backend with migration V31, live before this app. Every phone of a shop must be on 2.5.0 before its first return.

- Returns: Return items on a sale, cash or credit, then Where do they go?, then Return recorded; what is returned comes off what is still owed on that sale first, and the rest is paid back.
- Returns: Undo this return, for the owner and only for the newest return of a sale, asks first and can be done later from the sale.
- Returns: Undo this sale is not offered, and is refused on save, while a return of the sale stands.
- Returns: who may record or undo one goes by two new rights; Preferences (owner only) has Salespersons can record returns and Days to allow returns (1 to 365).
- Returns: goods go back into stock only when they go back on the shelf.
- Returns in the figures: Returned on Home, My money, All shops and the Daily summary, Refunds inside Money spent, and both profits, and the profit of a delivery, know what came back; the sum under the profit names it.
- Returns: a customer’s history has a row Returned, and Who owes you, by how long takes a return off its own sale.
- Returns: Undone and changed lists Items returned and Return undone, Not sent names both, and backups hold both kinds of record.
- Excel: the sheet By shop has the column Returned.
- On update: local database version 6 and one more pull from zero; returns an older app kept are counted again once.
- Bottom bar, rail and sidebar: the tab Owed is called Debtors, and so is the title of its page; the amounts keep Owed.
- Header: the sync chip is an icon on phones, and an icon with its full words from 768px.
- Header, phone: the Menu button is the icon alone and is named Menu; a shared phone keeps the short name beside it.
- Wide screens: a row of Today’s transactions that opens its sale is one button over the whole row, 48px or taller.
- Owner (view only): No profit yet no longer asks them to add what was paid for the stock.
- Fix, All shops, the Home of the Owner (view only) and the Daily summary files: a shop with No profit yet is left out of the profit, and its profit cells in the files are empty.
- Fix, Home of the Owner (view only): it stays while a shop is loaded anew, and shows profit only from copies that have their costs.
- Fix, Undone and changed: the last list stays until the new one is read.
- Fix, Sign in on the phone: the main button stays in view at the bottom, also with the iPhone hint, and the first sentence of the hint is bold.
- Home: when the card A new version is ready is scrolled away, one row under the header keeps it in view.
- Start: the first load is smaller; what comes after Sell, the return screens and some texts load as their own files.

## 2.4.0 (30 Dec 2026)

Needs the backend with migrations V27 to V30, live before this app.

- Owner (view only), a new role: signs in, chooses their own PIN and has their own recovery code; can’t sell or change anything, and their phone only reads from the server.
- Owner (view only): their own Home with sales, profit and stock of all their shops or of one, and a row for each shop.
- Owner (view only): the shops load by themselves, the first at sign-in and the others after it; Items, Owed, Today's transactions, More details and its reports have a shop dropdown.
- Owner (view only): a new page, Undone and changed: what was undone, corrected, counted, changed and deleted in the shops, by whom and when.
- Owner (view only): without Sees profit and costs, no profit, cost or value of stock is shown, on screen or in Excel and CSV.
- Owner (view only): after being removed, or after the phone is blocked, the page You can no longer see these shops, and the copies of the shops leave the phone.
- Staff and devices: an owner adds an owner who may only look, moves the switch Sees profit and costs, resets the PIN and removes.
- Home: A new version is ready, with Update now; nothing reloads the app without that tap.
- Sign in, iPhone and iPad in the browser: a hint to put StoreKeeper on the Home Screen first.
- iPhone and iPad, opened from the Home Screen: Excel, CSV and the CSV files of Upload items and Upload stock go through the share sheet.
- My money, All shops and the Home of the Owner (view only): a shop with sales, no cost and no stock bought in the period or the four weeks before it shows No profit yet, not an Estimated profit; Excel and CSV are as before.
- Fix: the Excel and CSV buttons show a download icon where there was an empty place.
- Items, rail: the count reads 40 items, not the number alone.

## 2.3.0 (30 Dec 2026)

- Fix, phone, Sell and Items: the first tap after typing in Find item is no longer lost, and a quick second tap no longer adds the wrong item; the rows come back 0.7 s after the last press (live since 2.2.1 on Sell).
- Fix, Sell and Items: the sync strip under the header takes no tap below itself, so a row can be pressed on its very top edge.
- Fix: Waiting to sync stays while the phone tries to send for less than a second, so the page no longer jumps under a finger.
- Upload items: items are added or changed from a CSV file; an example file can be downloaded, the rows are checked before saving, unticked and unchanged example rows are left out, and the checked rows are saved all together or not at all.
- Upload stock: one delivery with its date is saved from a CSV file, with its costs and the ticked prices, showing the stock before and after.
- Upload items and Upload stock: a person who may undo can undo an upload, from the saved screen or from Last upload; a file that is completely undone no longer counts as uploaded before.
- Stock arrived: a few items with Show more on every size, and Upload stock.
- Stock arrived, rail and wide screens: two parts, the items and This delivery, with the date before anything is tapped.
- Stock arrived: with many items the first tile answers much sooner.
- Sell, rail and wide screens: only the sale lines scroll; Total, the payment tiles and the button stay in view.
- Sell, rail and wide screens: New item, Other amount, Show more and Show less stay in view under the tiles.
- Sell, rail and wide screens: the payment tiles and Done are 56px high, with one icon beside the word.
- Sell and Stock arrived: Show more and Show less each stay on one line on a 340px phone.
- Items, phone: New item, Starter list and Upload are in one row that stays in view with the title and Find item, and Back returns to the same place in the list.
- Items, rail and wide screens: Starter list and Upload items stay in view under the list; from 1000px the list on the rail is 340px wide.
- Start: the first load is lighter; the MoMo phone request screens, access lost, Your shops, the records question and the texts of later screens load when they are needed.

## 2.2.1 (29 Dec 2026)

- Home: Needs attention is a list of at most 3 items, one row each with its stock tag (finished items first, then the lowest against their warning level), in place of the line of counts and names; the total follows the title.
- Home: the None left tag on Needs attention is red.
- Home: See low stock opens None left when any item is finished, else the low ones.
- Home, wide screens: See low stock is in the title row, and the items are boxes, three across or one per line, with names on up to two lines.
- Items: the hint under How many I have now is For example 10, and under the low stock warning For example 5.
- Sell: Show more adds the next 8 tiles instead of all of them, and Show less goes back to the first few.
- Sell: the switch, the customer and Find item stay at the top while the items scroll (Find item alone on short phones and while the keyboard is up; the switch and Find item on wide screens).
- Sell, wide screens: the sale panel stays in view while the item list scrolls.
- Sell: when the customer list or a line's level choices cannot be opened, the screen says so and asks to close the app and open it again.
- Phone fields: a saved customer number shows in the local form, and an Edit contact field left untouched keeps the number as it was stored.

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
