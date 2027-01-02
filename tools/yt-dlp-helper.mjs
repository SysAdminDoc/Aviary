import { createServer } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_HOST = "127.0.0.1";
export const DEFAULT_PORT = 8787;
export const DEFAULT_OUTPUT = path.resolve("aviary-downloads");
export const FORMAT_POLICY = "bv*+ba/b";
export const MERGE_POLICY = "mp4/mkv";
export const YTDLP_SAFE_VERSION = "2026.10.26";
const MAX_BODY = 16_384;
const MAX_JOBS = 64;
const MAX_CONCURRENT_JOBS = 4;
const RESERVED_FILE_NAMES = /^(?:CON|PRN|AUX|NUL|CLOCK\$|COM[1-9²³¹]|LPT[1-9²³¹])(?:\.|$)/i;

/**
 * Node 26 up to 26.15.0 carries a critical JSON.parse flaw (fixed in 26.15.1), and the helper
 * parses request bodies. Returns why this Node can't run the helper, or null when it can.
 */
export function nodeVersionProblem(version = process.versions.node) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(version));
  if (!match) return null;
  const [major, minor, patch] = match.slice(1).map(Number);
  if (major !== 26 || minor > 15 || (minor === 15 && patch >= 1)) return null;
  return `Node ${version} has a critical JSON.parse flaw, fixed in Node 26.15.1. Update to Node 26.15.1 or later, or use Node 24 or 22, then start the helper again.`;
}

/**
 * Small companion service for the optional browser handoff. It accepts an observed X manifest,
 * never a post URL or browser credential, and launches yt-dlp without a shell. The browser-facing
 * API is intentionally boring so a local firewall or a separate process manager can wrap it.
 */
export function createYtDlpHelper({
  token,
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  outputDir = DEFAULT_OUTPUT,
  spawnProcess = spawn
} = {}) {
  if (typeof token !== "string" || token.trim().length < 16) {
    throw new Error("AVIARY_YTDLP_TOKEN must be a shared secret of at least 16 characters.");
  }
  const jobs = new Map();
  const activeChildren = new Set();
  let closing = false;
  const killActiveChildren = () => {
    for (const child of activeChildren) {
      try {
        child.kill?.();
      } catch {
        // Best-effort cleanup of active yt-dlp children on helper shutdown.
      }
    }
    activeChildren.clear();
  };
  const server = createServer(async (request, response) => {
    try {
      // A page that rebinds its own hostname to 127.0.0.1 still sends that hostname as Host, so only
      // a loopback Host is served; and only X's own pages or an extension may call from a browser.
      if (!loopbackHost(request.headers.host)) {
        writeJson(response, 421, { state: "refused", error: "This helper only answers on the loopback address." });
        return;
      }
      const origin = request.headers.origin;
      if (!allowedOrigin(origin)) {
        writeJson(response, 403, { state: "refused", error: "This helper only accepts requests from X or the Aviary extension." });
        return;
      }
      applyCors(response, origin);
      if (request.method === "OPTIONS") {
        response.writeHead(204);
        response.end();
        return;
      }
      if (!authorized(request, token)) {
        writeJson(response, 401, { state: "refused", error: "Authorization required." });
        return;
      }

      const urlHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
      let pathname;
      try {
        pathname = new URL(request.url ?? "/", `http://${urlHost}`).pathname;
      } catch {
        writeJson(response, 400, { state: "refused", error: "Malformed request URL." });
        return;
      }
      if (request.method === "POST" && pathname === "/v1/jobs") {
        if (closing) {
          writeJson(response, 503, { state: "refused", error: "Helper is shutting down." });
          return;
        }
        const body = await readBody(request);
        if (body === null) {
          writeJson(response, 413, { state: "failed", error: "Request body is too large." });
          return;
        }
        const input = parseInput(body);
        if (!input.ok) {
          writeJson(response, 400, { state: "refused", error: input.error });
          return;
        }
        let runningCount = 0;
        for (const existing of jobs.values()) {
          if (existing.state === "running") runningCount += 1;
        }
        if (runningCount >= MAX_CONCURRENT_JOBS) {
          writeJson(response, 429, { state: "refused", error: "Too many active yt-dlp jobs. Wait for one to finish." });
          return;
        }
        const jobId = randomBytes(12).toString("base64url");
        const job = { jobId, state: "running", error: undefined };
        jobs.set(jobId, job);
        trimJobs(jobs);
        writeJson(response, 202, job);
        void runJob(job, input.value, { outputDir, spawnProcess, activeChildren, isClosing: () => closing });
        return;
      }

      const match = /^\/v1\/jobs\/([A-Za-z0-9_-]{16,80})$/.exec(pathname);
      if (request.method === "GET" && match) {
        const job = jobs.get(match[1]);
        if (!job) {
          writeJson(response, 404, { state: "missing" });
          return;
        }
        writeJson(response, 200, job);
        return;
      }

      writeJson(response, 404, { state: "missing" });
    } catch {
      if (!response.headersSent && !response.writableEnded) {
        writeJson(response, 500, { state: "failed", error: "Internal helper error." });
      } else if (!response.writableEnded) {
        response.end();
      }
    }
  });

  return {
    server,
    jobs,
    listen: () => new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("listening", onListening);
        reject(error);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve(server.address());
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(port, host);
    }),
    close: () => new Promise((resolve, reject) => {
      closing = true;
      killActiveChildren();
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolve();
        }
      });
    })
  };
}

export function parseInput(body) {
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    return { ok: false, error: "Request body must be JSON." };
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: "Request body must be an object." };
  }
  const keys = Object.keys(value).sort();
  if (keys.join(",") !== "filename,formatPolicy,manifestUrl") {
    return { ok: false, error: "Only manifestUrl, filename, and formatPolicy are accepted." };
  }
  if (value.formatPolicy !== FORMAT_POLICY) {
    return { ok: false, error: "Unsupported format policy." };
  }
  if (!isObservedManifest(value.manifestUrl)) {
    return { ok: false, error: "Only an observed video.twimg.com adaptive manifest is accepted." };
  }
  const filename = safeFilename(value.filename);
  if (!filename) {
    return { ok: false, error: "Filename must stay inside the helper output folder." };
  }
  return { ok: true, value: { manifestUrl: value.manifestUrl, filename, formatPolicy: value.formatPolicy } };
}

export function isObservedManifest(value) {
  if (typeof value !== "string" || value.length > 4096) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      url.hostname.toLowerCase() === "video.twimg.com" &&
      /\.(?:m3u8|mpd)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

export function safeFilename(value) {
  if (typeof value !== "string" || value.length === 0 || value.length > 240 || /[\u0000-\u001f\u007f]/.test(value)) {
    return null;
  }
  const normalized = value.replaceAll("\\", "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) return null;
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0 || segments.some((segment) => segment === "." || segment === "..")) return null;
  const cleaned = segments.map((segment, index) => {
    const isLast = index === segments.length - 1;
    const hasExtToken = isLast && segment.endsWith(".%(ext)s");
    const stem = hasExtToken ? segment.slice(0, -".%(ext)s".length) : segment;
    const safeStem = stem
      .replace(/[<>:"/\\|?*%]/g, "_")
      .replace(/[. ]+$/g, "");
    if (!safeStem) return "";
    return hasExtToken ? `${safeStem}.%(ext)s` : safeStem;
  }).filter(Boolean);
  if (
    cleaned.length !== segments.length ||
    cleaned.some((segment) => segment.startsWith("-") || RESERVED_FILE_NAMES.test(segment))
  ) {
    return null;
  }
  return cleaned.join(path.sep);
}

/** Returns true when `version` is older than `YTDLP_SAFE_VERSION` (date-prefixed YYYY.MM.DD). */
export function isYtDlpOutdated(version) {
  if (typeof version !== "string") return false;
  const match = /^(\d{4})\.(\d{1,2})\.(\d{1,2})(?:$|[^0-9])/.exec(version.trim());
  if (!match) return false;
  const found = [Number(match[1]), Number(match[2]), Number(match[3])];
  const safe = YTDLP_SAFE_VERSION.split(".").map(Number);
  const differs = safe.findIndex((part, index) => part !== found[index]);
  return differs !== -1 && found[differs] < safe[differs];
}

/** What `yt-dlp --version` answers, or null when it can't be started or says something else. */
export function readYtDlpVersion(spawnProcess = spawn, activeChildren = new Set()) {
  return new Promise((resolve) => {
    const child = spawnProcess("yt-dlp", ["--ignore-config", "--version"], {
      shell: false, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], timeout: 15_000
    });
    activeChildren.add(child);
    const finish = (version) => {
      activeChildren.delete(child);
      resolve(version);
    };
    let output = "";
    child.stdout?.on("data", (chunk) => {
      output = `${output}${String(chunk)}`.slice(0, 80);
    });
    child.on("error", () => finish(null));
    child.on("close", () => finish(/^\d{4}(?:\.\d+){2,3}/.exec(output.trim())?.[0] ?? null));
  });
}

async function runJob(job, input, { outputDir, spawnProcess, activeChildren, isClosing }) {
  const isStopped = () => {
    if (!isClosing()) return false;
    job.state = "failed";
    job.error = "Helper is shutting down.";
    return true;
  };
  try {
    await mkdir(outputDir, { recursive: true });
    if (isStopped()) return;
    // Read and enforce before spawning, so an outdated or unreadable binary never downloads.
    const version = await readYtDlpVersion(spawnProcess, activeChildren);
    if (version) job.ytDlpVersion = version;
    if (isStopped()) return;
    if (!version) {
      job.state = "refused";
      job.error = `Could not verify yt-dlp version. Install or update to yt-dlp ${YTDLP_SAFE_VERSION} or newer (yt-dlp -U; requires Python 3.11+ or the latest standalone binary), then retry.`;
      return;
    }
    if (isYtDlpOutdated(version)) {
      job.state = "refused";
      job.error = `yt-dlp ${version} is older than ${YTDLP_SAFE_VERSION} and has known security flaws. Update it with "yt-dlp -U" (requires Python 3.11+ or the latest standalone binary), then retry.`;
      return;
    }
    const child = spawnProcess("yt-dlp", [
      // A personal config can add an external downloader, cookies or a different output folder.
      "--ignore-config",
      "--no-playlist",
      "--format", input.formatPolicy,
      "--merge-output-format", MERGE_POLICY,
      "--output", input.filename,
      input.manifestUrl
    ], { cwd: outputDir, shell: false, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    if (isStopped()) {
      try {
        child.kill?.();
      } catch {
        // Best-effort kill when close raced spawn.
      }
      return;
    }
    activeChildren?.add(child);
    child.stdout?.resume?.();
    let stderr = "";
    child.stderr?.on("data", (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(-800);
    });
    child.on("error", (error) => {
      activeChildren?.delete(child);
      job.state = "failed";
      job.error = error instanceof Error ? error.message : String(error);
    });
    child.on("close", (code) => {
      activeChildren?.delete(child);
      if (job.state === "failed") return;
      if (code === 0) {
        job.state = "completed";
        delete job.error;
      } else {
        job.state = "failed";
        job.error = stderr.trim() || `yt-dlp exited with code ${code ?? "unknown"}.`;
      }
    });
  } catch (error) {
    job.state = "failed";
    job.error = error instanceof Error ? error.message : String(error);
  }
}

function trimJobs(jobs) {
  for (const [id, entry] of jobs) {
    if (jobs.size <= MAX_JOBS) break;
    if (entry.state !== "running") {
      jobs.delete(id);
    }
  }
}

function authorized(request, token) {
  const header = request.headers.authorization;
  if (typeof header !== "string") return false;
  const received = Buffer.from(header);
  const expected = Buffer.from(`Bearer ${token}`);
  // A plain comparison stops at the first differing byte, which leaks how much of a guess was right.
  return received.length === expected.length && timingSafeEqual(received, expected);
}

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "[::1]"]);

function loopbackHost(header) {
  if (typeof header !== "string" || header.length === 0) return false;
  try {
    return LOOPBACK_HOSTNAMES.has(new URL(`http://${header}`).hostname.toLowerCase());
  } catch {
    return false;
  }
}

const X_ORIGINS = new Set(["https://x.com", "https://twitter.com", "https://pro.x.com"]);

/** No Origin is a local tool such as curl; a browser always sends one, and only these may call. */
function allowedOrigin(origin) {
  if (origin === undefined) return true;
  if (typeof origin !== "string") return false;
  return X_ORIGINS.has(origin) || /^(?:chrome|moz)-extension:\/\/[A-Za-z0-9-]+$/.test(origin);
}

async function readBody(request) {
  let body = "";
  for await (const chunk of request) {
    body += String(chunk);
    if (body.length > MAX_BODY) return null;
  }
  return body;
}

function applyCors(response, origin) {
  if (typeof origin !== "string") return;
  response.setHeader("access-control-allow-origin", origin);
  response.setHeader("access-control-allow-headers", "authorization, content-type");
  response.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
  response.setHeader("vary", "Origin");
}

function writeJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(body);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problem = nodeVersionProblem();
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  const token = process.env.AVIARY_YTDLP_TOKEN;
  const port = Number(process.env.AVIARY_YTDLP_PORT ?? DEFAULT_PORT);
  const outputDir = process.env.AVIARY_YTDLP_OUTPUT ? path.resolve(process.env.AVIARY_YTDLP_OUTPUT) : DEFAULT_OUTPUT;
  const helper = createYtDlpHelper({ token, port, outputDir });
  await helper.listen();
  const shutdown = () => {
    void helper.close().finally(() => {
      process.exit(0);
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  process.once("exit", () => {
    void helper.close().catch(() => undefined);
  });
  console.log(`Aviary yt-dlp helper listening on http://${DEFAULT_HOST}:${port}`);
  console.log(`Downloads are written under ${outputDir}`);
  console.log(`yt-dlp version: ${(await readYtDlpVersion()) ?? "not found on your PATH"}`);
}
