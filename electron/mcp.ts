import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { createServer, request as httpRequest, type Server } from "node:http";
import path from "node:path";
import { createBridge, isLoopbackHost } from "../mcp/bridge.mts";
import { defaultDescriptorPath, preparePrivateDescriptor, writePrivateDescriptor } from "../mcp/descriptor.mts";

const PAGE_PREFIX = "/__fmg_mcp/page/";
const MAX_FORWARD_BYTES = 256 * 1024;

export interface DesktopMcpClientConfig {
  mcpServers: {
    "fmg-map": {
      command: string;
      args: string[];
      env?: Record<string, string>;
    };
  };
}

export class DesktopMcpBridge {
  #server: Server | null = null;
  #port = 0;
  #cleanup: (() => void) | null = null;
  #descriptor = defaultDescriptorPath();

  get isRunning(): boolean {
    return this.#server !== null && this.#port > 0;
  }

  get origin(): string | null {
    return this.isRunning ? `http://127.0.0.1:${this.#port}` : null;
  }

  get descriptorPath(): string {
    return this.#descriptor;
  }

  async start(): Promise<{ origin: string; descriptor: string }> {
    if (this.isRunning) return { origin: this.origin!, descriptor: this.#descriptor };

    const port = Number(process.env.FMG_PORT ?? 0);
    if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid FMG_PORT");
    this.#descriptor = defaultDescriptorPath();
    await preparePrivateDescriptor(this.#descriptor);

    const secret = randomBytes(32).toString("hex");
    const bridge = createBridge(secret);
    const server = createServer((req, res) => {
      if (!isLoopbackHost(req)) {
        res.writeHead(403).end();
        return;
      }
      bridge(req, res, () => {
        res.writeHead(404).end();
      });
    });

    const boundPort = await new Promise<number>((resolvePort, rejectPort) => {
      server.once("error", rejectPort);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", rejectPort);
        const address = server.address();
        if (!address || typeof address === "string") {
          server.close(() => rejectPort(new Error("MCP bridge is not listening")));
          return;
        }
        resolvePort(address.port);
      });
    });

    const origin = `http://127.0.0.1:${boundPort}`;
    const contents = JSON.stringify({ origin, secret });
    try {
      const cleanup = await writePrivateDescriptor(this.#descriptor, contents);
      this.#server = server;
      this.#port = boundPort;
      this.#cleanup = cleanup;
      process.once("exit", cleanup);
      return { origin, descriptor: this.#descriptor };
    } catch (error) {
      server.closeAllConnections?.();
      await new Promise<void>(done => server.close(() => done()));
      throw error;
    }
  }

  async stop(): Promise<void> {
    const server = this.#server;
    const cleanup = this.#cleanup;
    this.#server = null;
    this.#port = 0;
    this.#cleanup = null;
    if (cleanup) {
      cleanup();
      process.off("exit", cleanup);
    }
    if (!server) return;
    server.closeAllConnections?.();
    await new Promise<void>(done => server.close(() => done()));
  }

  /** Forward same-origin desktop renderer `/__fmg_mcp/page/*` POSTs to the loopback bridge. */
  async forwardPageRequest(pathname: string, req: Request): Promise<Response> {
    if (!this.isRunning || !pathname.startsWith(PAGE_PREFIX) || pathname.includes("..")) {
      return new Response("Not found", { status: 404 });
    }
    if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: { Allow: "POST" } });
    if (req.headers.get("x-fmg-page") !== "1") return new Response("Forbidden", { status: 403 });

    const body = Buffer.from(await req.arrayBuffer());
    if (body.byteLength > MAX_FORWARD_BYTES) {
      return new Response(JSON.stringify({ error: "BODY_TOO_LARGE" }), {
        status: 413,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      });
    }

    const port = this.#port;
    const origin = `http://127.0.0.1:${port}`;
    const headers: Record<string, string> = {
      Host: `127.0.0.1:${port}`,
      Origin: origin,
      "Content-Type": req.headers.get("content-type") ?? "application/json",
      "Content-Length": String(body.byteLength),
      "X-FMG-Page": "1"
    };
    const authorization = req.headers.get("authorization");
    if (authorization) headers.Authorization = authorization;

    return new Promise<Response>((resolveResponse, rejectResponse) => {
      if (req.signal.aborted) {
        rejectResponse(new Error("Aborted"));
        return;
      }
      const upstream = httpRequest({ host: "127.0.0.1", port, method: "POST", path: pathname, headers }, res => {
        const chunks: Buffer[] = [];
        res.on("data", chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on("end", () => {
          req.signal.removeEventListener("abort", onAbort);
          const responseHeaders = new Headers();
          for (const [key, value] of Object.entries(res.headers)) {
            if (typeof value === "string") responseHeaders.set(key, value);
          }
          resolveResponse(
            new Response(Buffer.concat(chunks), { status: res.statusCode ?? 500, headers: responseHeaders })
          );
        });
        res.on("error", error => {
          req.signal.removeEventListener("abort", onAbort);
          rejectResponse(error);
        });
      });
      const onAbort = () => {
        upstream.destroy();
        rejectResponse(new Error("Aborted"));
      };
      req.signal.addEventListener("abort", onAbort, { once: true });
      upstream.on("error", error => {
        req.signal.removeEventListener("abort", onAbort);
        rejectResponse(error);
      });
      upstream.end(body);
    });
  }

  /** Build ready-to-paste MCP client JSON. Packaged builds run bundled mcp-stdio.js via Electron without system Node. */
  clientConfig(
    isPackaged: boolean,
    paths?: { execPath?: string; resourcesPath?: string; baseDir?: string }
  ): DesktopMcpClientConfig {
    const env: Record<string, string> = {};
    if (process.env.FMG_MCP_DESCRIPTOR) env.FMG_MCP_DESCRIPTOR = process.env.FMG_MCP_DESCRIPTOR;
    if (isPackaged) {
      const resourcesPath =
        paths?.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath ?? "";
      const unpackedStdio = path.join(resourcesPath, "app.asar.unpacked", "dist-electron", "mcp-stdio.js");
      return {
        mcpServers: {
          "fmg-map": {
            command: paths?.execPath ?? process.execPath,
            args: [unpackedStdio],
            env: { ELECTRON_RUN_AS_NODE: "1", ...env }
          }
        }
      };
    }
    const baseDir = paths?.baseDir ?? (typeof __dirname === "string" ? __dirname : process.cwd());
    const devStdio = path.resolve(baseDir, "..", "mcp", "stdio.mts");
    const localBundled = path.join(baseDir, "mcp-stdio.js");
    if (!existsSync(devStdio) && existsSync(localBundled)) {
      return {
        mcpServers: {
          "fmg-map": {
            command: paths?.execPath ?? process.execPath,
            args: [localBundled],
            env: { ELECTRON_RUN_AS_NODE: "1", ...env }
          }
        }
      };
    }
    return {
      mcpServers: {
        "fmg-map": {
          command: "node",
          args: [devStdio],
          ...(Object.keys(env).length ? { env } : {})
        }
      }
    };
  }
}
