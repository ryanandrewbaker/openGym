import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../api");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "opengym-e2e-api-"));
const completionStubPort = 3098;

/** @type {{ rawBody: string, payload: { workout?: object, context?: object } | null } | null} */
let lastRelayCompletion = null;

const completionStub = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/last-completion") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(lastRelayCompletion));
    return;
  }
  if (req.method === "POST" && req.url === "/completions") {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks).toString("utf8");
      let payload = null;
      try {
        payload = JSON.parse(rawBody);
      } catch {
        payload = null;
      }
      lastRelayCompletion = { rawBody, payload };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, received: true }));
    });
    return;
  }
  res.writeHead(404);
  res.end();
});

completionStub.listen(completionStubPort, "127.0.0.1");

const child = spawn(process.execPath, ["server.js"], {
  cwd: apiDir,
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: "3099",
    DATA_DIR: dataDir,
    ORIGIN: "http://127.0.0.1:4173",
    RP_ID: "127.0.0.1",
    OPENGYM_SERVICE_SECRET: "masis-309-e2e-secret",
    LIFEPILOT_OPENGYM_SERVICE_SECRET: "masis-309-e2e-secret",
    LIFEPILOT_COMPLETION_URL: `http://127.0.0.1:${completionStubPort}/completions`,
    ALLOW_GUEST: "true",
  },
});

function shutdown(code) {
  completionStub.close();
  process.exit(code ?? 0);
}

child.on("exit", (code) => shutdown(code ?? 1));
process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));