import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import initiateSubscription from "./api/subscription/initiate.js";
import verifySubscription from "./api/subscription/verify.js";
import { markOnDemand } from "./scripts/on-demand-files.mjs";
import { weightModules } from "./scripts/weight-modules.mjs";

function localSubscriptionApi() {
  const routes = new Map([
    ["/api/subscription/initiate", initiateSubscription],
    ["/api/subscription/verify", verifySubscription]
  ]);

  return {
    name: "local-subscription-api",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const handler = routes.get(new URL(req.url, "http://localhost").pathname);
        if (!handler) return next();

        const response = {
          status(statusCode) {
            res.statusCode = statusCode;
            return this;
          },
          setHeader(name, value) {
            res.setHeader(name, value);
            return this;
          },
          json(body) {
            res.end(JSON.stringify(body));
            return this;
          },
          end() {
            res.end();
            return this;
          }
        };
        if (process.env.SUBSCRIPTION_ENABLED !== "true") return handler(req, response);
        if (req.method !== "POST") return next();

        let rawBody = "";
        try {
          for await (const chunk of req) {
            rawBody += chunk;
            if (rawBody.length > 16_384) {
              res.statusCode = 413;
              res.setHeader("Content-Type", "application/json; charset=utf-8");
              res.end(JSON.stringify({ error: "Request body is too large." }));
              return;
            }
          }
          req.body = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          res.statusCode = 400;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Request body must be valid JSON." }));
          return;
        }

        await handler(req, response);
      });
    }
  };
}

// The build's version (package.json and nowhere else, docs/versioning.md) and the commit it was built from: Vercel
// names it, a build on a computer asks git, and without either it is "dev".
function buildInfo() {
  const { version } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
  const vercelSha = process.env.VERCEL_GIT_COMMIT_SHA;
  if (vercelSha) return { version, commit: vercelSha.slice(0, 7) };
  try {
    const commit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    return { version, commit: commit || "dev" };
  } catch {
    return { version, commit: "dev" };
  }
}

export default defineConfig(({ mode }) => {
  const localEnvironment = loadEnv(mode, process.cwd(), "");
  if (localEnvironment.SUBSCRIPTION_ENABLED !== undefined) {
    process.env.SUBSCRIPTION_ENABLED = localEnvironment.SUBSCRIPTION_ENABLED;
  }
  if (localEnvironment.PAYSTACK_SECRET_KEY) {
    process.env.PAYSTACK_SECRET_KEY = localEnvironment.PAYSTACK_SECRET_KEY;
  }
  process.env.APP_URL = localEnvironment.APP_URL || process.env.APP_URL || "http://localhost:5173";

  const { version, commit } = buildInfo();

  return {
    // Read by src/appVersion.js.
    define: {
      __APP_VERSION__: JSON.stringify(version),
      __APP_COMMIT__: JSON.stringify(commit)
    },
    plugins: [
      react(),
      localSubscriptionApi(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.js",
        injectRegister: false,
        manifest: false,
        injectManifest: {
          globPatterns: ["**/*.{css,html,ico,js,json,png,svg,ttf,webmanifest,woff,woff2}"],
          manifestTransforms: [markOnDemand]
        }
      }),
      // What is inside each chunk, printed only when it is asked for (scripts/weight-modules.mjs).
      ...(process.env.WEIGHT_MODULES === "1" ? [weightModules()] : [])
    ],
    build: {
      target: "es2020"
    }
  };
});
