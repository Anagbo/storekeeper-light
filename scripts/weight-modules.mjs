// A Vite plugin that prints the 100 biggest modules of each chunk, to see what a chunk is made of. Off unless asked for:
//   $env:WEIGHT_MODULES = "1"; npm.cmd run build
// The sizes are of each module's own code in the chunk before it is made small, gzipped alone, so they add up to more
// than the chunk: they say what is big, not how big the chunk is.
import { relative } from "node:path";
import { gzipSync } from "node:zlib";

const SHOWN = 100;

export function weightModules() {
  return {
    name: "weight-modules",
    apply: "build",
    generateBundle(_options, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== "chunk") continue;
        const modules = Object.entries(chunk.modules)
          .map(([id, { code }]) => ({ id: relative(process.cwd(), id.replace(/^\0/, "").split("?")[0]).replaceAll("\\", "/"), bytes: gzipSync(code ?? "").length }))
          .sort((a, b) => b.bytes - a.bytes);
        console.log(`\n${chunk.fileName}: ${modules.length} modules`);
        for (const { id, bytes } of modules.slice(0, SHOWN)) console.log(`${(bytes / 1000).toFixed(2).padStart(8)} kB  ${id}`);
      }
    }
  };
}
