import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { access, mkdir, open, readFile, realpath, stat } from "node:fs/promises";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createServer, type Plugin, preview } from "vite";
import { createBridge, isLoopbackHost } from "./bridge.mts";

async function protectWindowsFile(path: string) {
  const system32 = join(process.env.SystemRoot ?? "C:/Windows", "System32");
  const run = promisify(execFile);
  const { stdout } = await run(join(system32, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], { windowsHide: true });
  const sid = stdout.match(/,"(S-\d+(?:-\d+)+)"\s*$/i)?.[1];
  if (!sid) throw new Error("Cannot determine the current Windows user SID");
  await run(join(system32, "icacls.exe"), [path, "/inheritance:r", "/grant:r", `*${sid}:(F)`], { windowsHide: true });
}

function isPortListening(port: number): Promise<boolean> {
  return new Promise(done => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const settle = (alive: boolean) => {
      socket.removeAllListeners();
      socket.destroy();
      done(alive);
    };
    socket.setTimeout(400);
    socket.once("connect", () => settle(true));
    socket.once("timeout", () => settle(false));
    socket.once("error", () => settle(false));
  });
}

async function clearStaleDescriptor(descriptor: string): Promise<void> {
  if (!existsSync(descriptor)) return;
  try {
    const parsed = JSON.parse(await readFile(descriptor, "utf8")) as { origin?: unknown };
    const match = typeof parsed?.origin === "string" ? /^http:\/\/127\.0\.0\.1:(\d+)$/.exec(parsed.origin) : null;
    const port = match ? Number(match[1]) : 0;
    if (port > 0 && port <= 65535 && (await isPortListening(port))) {
      throw new Error(`Connection file is already in use by a running host (${parsed.origin}): ${descriptor}.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Connection file is already in use")) throw error;
  }
  rmSync(descriptor, { force: true });
}

function createHostPlugin(bridge: ReturnType<typeof createBridge>, csp: boolean): Plugin {
  const install = (middlewares: {
    use: (
      fn: (req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, next: () => void) => void
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      if (!isLoopbackHost(req)) {
        res.writeHead(403).end();
        return;
      }
      res.setHeader("Referrer-Policy", "same-origin");
      res.setHeader("X-Frame-Options", "DENY");
      if (csp) {
        res.setHeader(
          "Content-Security-Policy",
          "frame-ancestors 'none'; script-src 'self' 'unsafe-eval'; script-src-attr 'unsafe-inline'"
        );
      }
      bridge(req, res, next);
    });
  };
  return {
    name: "map-mcp-host",
    configureServer(server) {
      install(server.middlewares);
    },
    configurePreviewServer(server) {
      install(server.middlewares);
    }
  };
}

export async function startMapHost({
  port = Number(process.env.FMG_PORT ?? (process.argv.includes("--dev") ? 5173 : 18080)),
  descriptor = process.env.FMG_MCP_DESCRIPTOR ?? join(homedir(), ".fmg-mcp", "connection.json"),
  dist = resolve(import.meta.dirname, "../dist"),
  dev = process.argv.includes("--dev")
} = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid FMG_PORT");
  if (!isAbsolute(descriptor)) throw new Error("FMG_MCP_DESCRIPTOR must be an absolute path in a private directory");
  const repoRoot = resolve(import.meta.dirname, "..");
  const root = dev ? resolve(repoRoot, "src") : await realpath(dist);
  await access(join(root, "index.html"));
  await mkdir(dirname(descriptor), { recursive: true, mode: 0o700 });
  const privateDir = await realpath(dirname(descriptor));
  for (const publicRoot of [root, resolve(repoRoot, "public")]) {
    const rel = relative(publicRoot, privateDir);
    if (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      throw new Error("The connection descriptor cannot be in the published map directory");
    }
  }
  const parent = await stat(privateDir);
  if (process.platform !== "win32" && ((parent.mode & 0o077) !== 0 || parent.uid !== process.getuid?.())) {
    throw new Error("The connection descriptor needs a directory private to this user (0700)");
  }
  await clearStaleDescriptor(descriptor);

  const secret = randomBytes(32).toString("hex");
  const bridge = createBridge(secret);
  const host = dev
    ? await (async () => {
        const server = await createServer({
          configFile: resolve(repoRoot, "vite.config.ts"),
          server: { host: "127.0.0.1", port, strictPort: true, cors: false, open: false },
          plugins: [createHostPlugin(bridge, false)]
        });
        await server.listen();
        return server;
      })()
    : await preview({
        root,
        configFile: false,
        envFile: false,
        publicDir: false,
        base: "/Fantasy-Map-Generator/",
        appType: "mpa",
        build: { outDir: root },
        logLevel: "error",
        preview: { host: "127.0.0.1", port, strictPort: true, cors: false, open: false },
        plugins: [createHostPlugin(bridge, true)]
      });
  const address = host.httpServer?.address();
  if (!address || typeof address === "string") {
    await host.close();
    throw new Error("Map host is not listening");
  }
  const origin = `http://127.0.0.1:${address.port}`;
  const contents = JSON.stringify({ origin, secret });
  try {
    const file = await open(descriptor, "wx", 0o600);
    try {
      if (process.platform === "win32") await protectWindowsFile(descriptor);
      await file.writeFile(contents);
    } catch (error) {
      await file.close();
      rmSync(descriptor, { force: true });
      throw error;
    }
    await file.close();
  } catch (error) {
    await host.close();
    throw error;
  }

  const cleanup = () => {
    try {
      if (readFileSync(descriptor, "utf8") === contents) rmSync(descriptor);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Cannot remove connection file");
    }
  };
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
    console.log(`Map (MCP pairing required, read-only by default): ${origin}/Fantasy-Map-Generator/?mcp=1`);
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void close());
  } catch (error) {
    console.error("MCP map host:", error instanceof Error ? error.message : "startup failed");
    process.exitCode = 1;
  }
}
