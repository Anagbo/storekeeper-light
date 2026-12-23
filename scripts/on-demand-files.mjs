// The build's list of offline files (vite.config.js, injectManifest.manifestTransforms): the spreadsheet library is marked
// onDemand, so src/sw.js does not put it on every phone but only on one that exports (KEEP_EXPORT_FILE).
const LIBRARY_FILE = /(?:^|\/)exceljs[^/]*\.js$/;

export function markOnDemand(entries) {
  return { manifest: entries.map((entry) => (LIBRARY_FILE.test(entry.url) ? { ...entry, onDemand: true } : entry)), warnings: [] };
}
