import { saveFile } from "../../export/saveFile.js";

// Opens the phone's share sheet with the finished invoice, or saves the file where the browser cannot share
// files or refuses to. Browsers allow sharing only shortly after a tap, so the file is made before the tap and
// nothing is awaited before share(). Closing the share sheet without choosing (AbortError) is not an error.
export async function shareInvoice(file, { nav = navigator, save = saveFile } = {}) {
  if (nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: file.name.replace(/\.pdf$/, "") });
      return;
    } catch (error) {
      if (error?.name === "AbortError") return;
      console.error("The invoice could not be shared, so it is saved.", error);
    }
  }
  save(file, file.type, file.name);
}
