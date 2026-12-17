// Runs test files in a pool: each file is its own `node --test <file>` process, N at a time.
//   node scripts/run-pool.mjs [--concurrency 4] [--max-mem 85] [--label name] [--no-rerun] <file> ...
// - Memory guard: no new file starts while the machine's memory use is above --max-mem percent (default
//   85); it waits and checks again. With no file running it waits at most 60s, then starts one anyway
//   (with a warning), so a busy machine slows the run but never stops it.
// - RUN_FIRST: the slowest files start first, so they do not set the wall time at the end of the run.
// - Prints one line per file (`name seconds pass|fail`) and a summary (wall seconds, passed, failed,
//   peak memory). Each file's full output goes to a log folder (printed); a failing file also prints
//   its failing-tests section.
// - A failing file is run once more alone at the end: "failed alone" (a real failure) or "passed alone
//   (collision or load)". Either way the run exits 1: a collision must be looked at too.
// tier-lists.mjs uses this for npm run test:fast and test:slow.
import { spawn } from "node:child_process";
import { createWriteStream, mkdtempSync, readFileSync } from "node:fs";
import { freemem, tmpdir, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

// The slowest files measured (test-speed-report, 17/12/2026), slowest first. Only their order changes.
export const RUN_FIRST = [
  "tests/syncResendScale.test.js",
  "tests/syncPullScale.test.js",
  "tests/personRowTaps.test.js",
  "tests/otherButtonWidths.test.js",
  "tests/backBottomRowEdge.test.js",
  "tests/amountPadsFastTypingEdge.test.js"
];

const memoryPercent = () => Math.round((1 - freemem() / totalmem()) * 100);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const name = (file) => basename(file).replace(/\.test\.js$/, "");

export function ordered(files) {
  const first = RUN_FIRST.filter((file) => files.includes(file));
  return [...first, ...files.filter((file) => !first.includes(file))];
}

// One file in its own process; its output goes to `log`. Resolves { ok, seconds, pass, fail }.
function runFile(file, log) {
  return new Promise((done) => {
    const started = Date.now();
    const out = createWriteStream(log);
    const child = spawn(process.execPath, ["--test", "--test-reporter=spec", file], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.pipe(out, { end: false });
    child.stderr.pipe(out, { end: false });
    child.on("close", (code) => {
      out.end(() => {
        const text = readFileSync(log, "utf8");
        const count = (word) => Number(text.match(new RegExp(`ℹ ${word} (\\d+)`))?.[1] ?? 0);
        done({ ok: code === 0, seconds: (Date.now() - started) / 1000, pass: count("pass"), fail: count("fail") });
      });
    });
  });
}

// The failing-tests section of a spec report (at most 40 lines).
function failingSection(log) {
  const lines = readFileSync(log, "utf8").split(/\r?\n/);
  const at = lines.findIndex((line) => line.includes("failing tests:"));
  return (at >= 0 ? lines.slice(at) : lines.slice(-40)).slice(0, 40).join("\n");
}

export async function runPool(files, { concurrency = 4, maxMem = 85, label = "pool", rerun = true } = {}) {
  const queue = ordered(files);
  const logs = mkdtempSync(join(tmpdir(), `storekeeper-${label}-`));
  const started = Date.now();
  let peak = memoryPercent();
  const sampler = setInterval(() => { peak = Math.max(peak, memoryPercent()); }, 500);
  const results = [];
  let running = 0;
  console.log(`${label}: ${queue.length} files, concurrency ${concurrency}, memory guard ${maxMem}%, logs in ${logs}`);

  async function worker() {
    while (queue.length) {
      // The memory guard: wait while the machine is above the line (at most 60s when nothing runs).
      let waitedAlone = 0;
      while (memoryPercent() > maxMem) {
        if (running === 0 && waitedAlone >= 60_000) {
          console.log(`memory ${memoryPercent()}% for 60s with nothing running: starting the next file anyway`);
          break;
        }
        await sleep(1000);
        if (running === 0) waitedAlone += 1000;
      }
      const file = queue.shift();
      if (!file) return;
      running += 1;
      const log = join(logs, `${name(file)}.txt`);
      const result = await runFile(file, log);
      running -= 1;
      results.push({ file, log, ...result });
      console.log(`${name(file)} ${result.seconds.toFixed(1)} ${result.ok ? "pass" : "fail"}`);
      if (!result.ok) console.log(failingSection(log));
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  const wall = (Date.now() - started) / 1000;

  const failed = results.filter((result) => !result.ok);
  const alone = [];
  if (rerun && failed.length) {
    console.log(`\n${label}: ${failed.length} failing file(s), each run once more alone`);
    for (const { file } of failed) {
      const result = await runFile(file, join(logs, `${name(file)}.alone.txt`));
      alone.push({ file, ok: result.ok });
      console.log(`${name(file)} ${result.ok ? "passed alone (collision or load)" : "failed alone"}`);
    }
  }
  clearInterval(sampler);
  const tests = results.reduce((sum, result) => ({ pass: sum.pass + result.pass, fail: sum.fail + result.fail }), { pass: 0, fail: 0 });
  console.log(`\n${label} summary: wall ${wall.toFixed(1)}s, files ${results.length - failed.length} passed, ${failed.length} failed (tests ${tests.pass} passed, ${tests.fail} failed), peak memory ${peak}%`);
  for (const { file, ok } of alone) console.log(`  ${file}: ${ok ? "passed alone (collision or load)" : "failed alone"}`);
  return { ok: failed.length === 0, wall, results, alone, peak, logs };
}

// CLI options shared with tier-lists.mjs: returns { options, rest }.
export function parseOptions(args) {
  const options = {};
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    const value = () => Number(args[++i]);
    if (arg === "--concurrency") options.concurrency = value();
    else if (arg === "--edge-concurrency") options.edgeConcurrency = value();
    else if (arg === "--max-mem") options.maxMem = value();
    else if (arg === "--label") options.label = args[++i];
    else if (arg === "--no-rerun") options.rerun = false;
    else rest.push(arg);
  }
  for (const key of ["concurrency", "edgeConcurrency", "maxMem"]) {
    if (key in options && !(options[key] > 0)) throw new Error(`--${key} needs a positive number`);
  }
  return { options, rest };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { options, rest } = parseOptions(process.argv.slice(2));
  const files = rest.map((file) => file.replace(/\\/g, "/"));
  if (!files.length) {
    console.log("usage: node scripts/run-pool.mjs [--concurrency 4] [--max-mem 85] [--label name] [--no-rerun] <file> ...");
    process.exit(2);
  }
  const { ok } = await runPool(files, options);
  process.exit(ok ? 0 : 1);
}
