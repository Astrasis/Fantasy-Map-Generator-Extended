import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, realpath, stat } from "node:fs/promises";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { createBridge, isLoopbackHost } from "./bridge.mts";
import { defaultDescriptorPath, preparePrivateDescriptor, writePrivateDescriptor } from "./descriptor.mts";

const BASE_PATH = "/Fantasy-Map-Generator/";
const PROD_CSP = "frame-ancestors 'none'; script-src 'self' 'unsafe-eval'; script-src-attr 'unsafe-inline'";

const MIME_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".otf": "font/otf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2"
};

function applySecurityHeaders(res: ServerResponse, csp: boolean): void {
  res.setHeader("Referrer-Policy", "same-origin");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (csp) res.setHeader("Content-Security-Policy", PROD_CSP);
}

async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = req.method ?? "GET";
  if (method !== "GET" && method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" }).end();
    return;
  }

  let parsed: URL;
  try {
    parsed = new URL(req.url ?? "/", "http://127.0.0.1");
  } catch {
    res.writeHead(400).end();
    return;
  }

  if (parsed.pathname === "/") {
    res.writeHead(302, { Location: `${BASE_PATH}${parsed.search || "?mcp=1"}` }).end();
    return;
  }
  if (parsed.pathname === "/Fantasy-Map-Generator") {
    res.writeHead(302, { Location: `${BASE_PATH}${parsed.search}` }).end();
    return;
  }
  if (!parsed.pathname.startsWith(BASE_PATH)) {
    res.writeHead(404).end();
    return;
  }

  let relPath: string;
  try {
    relPath = decodeURIComponent(parsed.pathname.slice(BASE_PATH.length));
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (relPath.includes("\0")) {
    res.writeHead(400).end();
    return;
  }
  if (!relPath || relPath.endsWith("/")) relPath += "index.html";

  const candidate = resolve(root, relPath);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    res.writeHead(403).end();
    return;
  }

  let filePath: string;
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    filePath = await realpath(candidate);
    if (filePath !== root && !filePath.startsWith(`${root}${sep}`)) {
      res.writeHead(403).end();
      return;
    }
    info = await stat(filePath);
    if (info.isDirectory()) {
      filePath = join(filePath, "index.html");
      info = await stat(filePath);
    }
    if (!info.isFile()) {
      res.writeHead(404).end();
      return;
    }
  } catch {
    res.writeHead(404).end();
    return;
  }

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? "application/octet-stream";
  const cacheControl = ext === ".html" || filePath.endsWith(`${sep}sw.js`) ? "no-cache" : "public, max-age=3600";
  res.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": String(info.size),
    "Cache-Control": cacheControl
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  const stream = createReadStream(filePath);
  stream.on("error", () => {
    if (!res.headersSent) res.writeHead(500).end();
    else res.destroy();
  });
  stream.pipe(res);
}

function startStaticServer(root: string, port: number, bridge: ReturnType<typeof createBridge>) {
  return new Promise<{ port: number; close: () => Promise<void> }>((resolveServer, rejectServer) => {
    const server = createHttpServer((req, res) => {
      if (!isLoopbackHost(req)) {
        res.writeHead(403).end();
        return;
      }
      applySecurityHeaders(res, true);
      bridge(req, res, () => {
        void serveStatic(root, req, res);
      });
    });
    server.once("error", rejectServer);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", rejectServer);
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close(() => rejectServer(new Error("Map host is not listening")));
        return;
      }
      resolveServer({
        port: address.port,
        close: () =>
          new Promise<void>((done, fail) => {
            server.closeAllConnections?.();
            server.close(error => (error ? fail(error) : done()));
          })
      });
    });
  });
}

async function startViteDevServer(repoRoot: string, port: number, bridge: ReturnType<typeof createBridge>) {
  const { createServer } = await import("vite");
  const server = await createServer({
    configFile: resolve(repoRoot, "vite.config.ts"),
    server: { host: "127.0.0.1", port, strictPort: true, cors: false, open: false },
    plugins: [
      {
        name: "map-mcp-host",
        configureServer(viteServer) {
          viteServer.middlewares.use((req, res, next) => {
            if (!isLoopbackHost(req)) {
              res.writeHead(403).end();
              return;
            }
            applySecurityHeaders(res, false);
            bridge(req, res, next);
          });
        }
      }
    ]
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") {
    await server.close();
    throw new Error("Map host is not listening");
  }
  return { port: address.port, close: () => server.close() };
}

function openBrowser(url: string): void {
  const [command, args] =
    process.platform === "win32"
      ? ["cmd.exe", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
  child.on("error", () => undefined);
  child.unref();
}

export async function startMapHost({
  port = Number(process.env.FMG_PORT ?? (process.argv.includes("--dev") ? 5173 : 18080)),
  descriptor = defaultDescriptorPath(),
  dist = resolve(import.meta.dirname, "../dist"),
  dev = process.argv.includes("--dev")
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid FMG_PORT");
  const repoRoot = resolve(import.meta.dirname, "..");
  const root = dev ? resolve(repoRoot, "src") : await realpath(dist);
  await access(join(root, "index.html"));
  await preparePrivateDescriptor(descriptor, [root, resolve(repoRoot, "public")]);

  const secret = randomBytes(32).toString("hex");
  const bridge = createBridge(secret);
  const host = dev ? await startViteDevServer(repoRoot, port, bridge) : await startStaticServer(root, port, bridge);
  const origin = `http://127.0.0.1:${host.port}`;
  const contents = JSON.stringify({ origin, secret });

  let cleanup: () => void;
  try {
    cleanup = await writePrivateDescriptor(descriptor, contents);
  } catch (error) {
    await host.close();
    throw error;
  }

  process.once("exit", cleanup);
  return {
    origin,
    async close() {
      cleanup();
      process.off("exit", cleanup);
      await host.close();
    }
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { origin, close } = await startMapHost();
    const mapUrl = `${origin}${BASE_PATH}?mcp=1`;
    console.log(`Map (MCP pairing required, read-only by default): ${mapUrl}`);
    if (process.argv.includes("--open")) openBrowser(mapUrl);
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void close());
  } catch (error) {
    console.error("MCP map host:", error instanceof Error ? error.message : "startup failed");
    process.exitCode = 1;
  }
}
