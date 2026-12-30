import { fromHomeScreen, isIphone } from "../lib/iphone.js";
import { shareInvoice } from "../pos/invoice/shareInvoice.js";
import { saveFile } from "./saveFile.js";

// A finished Excel or CSV file. From the Home Screen of an iPhone it goes through the share sheet, as the PDF of an invoice
// does: a download there opens the file over the app. Where the phone cannot share files, or refuses to (the file took too
// long after the tap), and everywhere else it is saved. Resolves to false when the share sheet was closed.
export async function giveFile(content, type, name, { nav = navigator, view = globalThis, save = saveFile } = {}) {
  const saved = () => save(content, type, name);
  if (isIphone(nav) && fromHomeScreen(nav, view)) return shareInvoice(new File([content], name, { type }), { nav, save: saved });
  saved();
  return true;
}
