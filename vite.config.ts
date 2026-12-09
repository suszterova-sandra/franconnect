import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// Local demo only: the dev server hands the browser the API token from ../.env (franconnect_poc/.env).
// In production FranConnect's backend issues a JWT for the logged-in user instead.
const HOST = "https://emotional-lion.trial.cloud.gooddata.com";

function tokenEndpoint(): Plugin {
  return {
    name: "gd-token",
    configureServer(server) {
      server.middlewares.use("/app/config", (_req, res) => {
        let env = "";
        try { env = readFileSync(resolve(__dirname, "../.env"), "utf8"); } catch { /* no local .env (e.g. a clone of the repo) */ }
        const get = (k: string) => new RegExp(`^${k}=(.*)$`, "m").exec(env)?.[1]?.trim().replace(/^["']|["']$/g, "");
        const token = get("GOODDATA_API_TOKEN");
        // the restricted demo user (view only + export + AI) of the child workspace – see migration/scripts/setup_franchisee.py
        const franchiseeToken = get("FRANCHISEE_API_TOKEN");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify(token ? { host: HOST, token, franchiseeToken } : { error: "GOODDATA_API_TOKEN missing in franconnect_poc/.env" }));
      });
    },
  };
}

export default defineConfig({
  // GitHub Pages serves the app under /<repo>/ (VITE_BASE set by the Pages workflow)
  base: process.env.VITE_BASE || "/",
  plugins: [react(), tokenEndpoint()],
  // 5181 is the allowed origin (CORS + embedding) of the FranConnect organization - keep it
  server: { host: "localhost", port: 5181, strictPort: true },
});
