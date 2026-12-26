import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { APP_COMMIT, APP_VERSION, versionLine } from "../src/appVersion.js";

// The app's version number (docs/versioning.md): package.json only, and every release has its CHANGELOG entry.
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const { version } = JSON.parse(read("package.json"));

test("package.json has a MAJOR.MINOR.PATCH version", () => {
  assert.match(version, /^\d+\.\d+\.\d+$/);
});

test("the top entry of CHANGELOG.md is the version of package.json", () => {
  assert.equal(read("CHANGELOG.md").match(/^## (\S+)/m)?.[1], version);
});

test("without the values a build writes in, the line reads 0.0.0 and dev", () => {
  assert.equal(APP_VERSION, "0.0.0");
  assert.equal(APP_COMMIT, "dev");
  assert.equal(versionLine(), "Version 0.0.0 (dev)");
});
