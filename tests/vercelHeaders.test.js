import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Vercel sets the pilot security headers on all routes without adding rewrites or caching", () => {
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.equal(config.rewrites, undefined);
  assert.equal(config.routes, undefined);
  assert.equal(config.headers.length, 1);
  const [route] = config.headers;
  assert.equal(route.source, "/(.*)");
  assert.deepEqual(Object.fromEntries(route.headers.map(({ key, value }) => [key, value])), {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'"
  });
});
