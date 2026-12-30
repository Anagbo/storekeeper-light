import { saveFile } from "../../export/saveFile.js";

// Opens the phone's share sheet with the finished invoice, or saves the file where the browser cannot share
// files or refuses to. Browsers allow sharing only shortly after a tap, so the file is made before the tap and
// nothing is awaited before share(). Closing the share sheet without choosing (AbortError) is not an error.
// Resolves to true when the file was shared or saved, to false when the share sheet was closed.
// Excel and CSV on an iPhone go the same way (src/export/giveFile.js).
export async function shareInvoice(file, { nav = navigator, save = saveFile } = {}) {
  if (nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name.replace(/\.\w+$/, "") });
      return true;
    } catch (error) {
      if (error?.name === "AbortError") return false;
      console.error("The file could not be shared, so it is saved.", error);
    }
  }
  save(file, file.type, file.name);
  return true;
}
