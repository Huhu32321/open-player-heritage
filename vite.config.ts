import { defineConfig, type Plugin } from "vite";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Dev-server only: POST /__save-session keeps a raw copy of each local play session in
 * playtests-raw/ (gitignored). tools/deidentify.py turns chosen ones into public/sessions/.
 */
function saveSessions(): Plugin {
  return {
    name: "save-sessions",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__save-session", (req, res) => {
        if (req.method !== "POST") return void ((res.statusCode = 405), res.end());
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          try {
            const head = JSON.parse(body.split("\n")[0]);
            if (!/^[a-z0-9-]{3,40}$/.test(head.id)) throw new Error("bad id");
            mkdirSync("playtests-raw", { recursive: true });
            writeFileSync(join("playtests-raw", `${head.id}.jsonl`), body);
            res.end("ok");
          } catch (e) {
            res.statusCode = 400;
            res.end(String((e as Error).message));
          }
        });
      });
    },
  };
}

export default defineConfig({
  base: "./",
  build: { target: "es2022" },
  server: { port: 5176, strictPort: true },
  plugins: [saveSessions()],
});
