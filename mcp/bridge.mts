import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import type { MapContextSnapshot, McpPageCommand } from "../src/utils/map-mcp-protocol.ts";

// Avoid Node's typeless-package warning when loading the shared .ts module.
const {
  isMapContextSnapshot,
  isProposalCommand,
  isProposalResult,
  isQueryCommand,
  isQueryResult,
  proposalRequiresNotes
} = createRequire(import.meta.url)(
  "../src/utils/map-mcp-protocol.ts"
) as typeof import("../src/utils/map-mcp-protocol.ts");

const PREFIX = "/__fmg_mcp/";
const MAX_BODY_BYTES = 256 * 1024;
const BODY_TIMEOUT_MS = 5_000;
const MAX_CLIENTS = 64;
const PAIR_CODE_TTL_MS = 5 * 60_000;
const MAX_PAIR_FAILURES = 8;
const SESSION_IDLE_MS = 15 * 60_000;
const POLL_WAIT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PENDING = 8;
const CLIENT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const JSON_TYPE = /^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i;
const LOOPBACK_IPS = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

type Reply = (status: number, data: object) => void;
type Work = { route: "agent/context" } | { command: McpPageCommand };
type Pending = Work & { id: string; delivered: boolean; reply: Reply };

type Client =
  | { kind: "pairing"; code: string; expiresAt: number }
  | {
      kind: "paired";
      readonly token: string;
      readonly sessionId: string;
      allowProposals: boolean;
      allowNotes: boolean;
      expiresAt: number;
      pending: Map<string, Pending>;
      poll?: Reply;
    };
type Session = Extract<Client, { kind: "paired" }>;

class RequestError extends Error {
  readonly status: number;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

function send(res: ServerResponse, status: number, data: object) {
  if (res.destroyed || res.writableEnded) return;
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

function header(req: IncomingMessage, name: string) {
  const values = req.headersDistinct[name];
  return values?.length === 1 ? values[0] : undefined;
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (Number(req.headers["content-length"]) > MAX_BODY_BYTES) {
    return Promise.reject(new RequestError(413, "BODY_TOO_LARGE"));
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => fail(new RequestError(408, "BODY_TIMEOUT")), BODY_TIMEOUT_MS);
    timer.unref();

    function cleanup() {
      clearTimeout(timer);
      req.off("data", onData).off("end", onEnd).off("error", onError).off("close", onClose);
    }
    function fail(error: RequestError) {
      cleanup();
      reject(error);
    }
    function onData(chunk: Buffer) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) fail(new RequestError(413, "BODY_TOO_LARGE"));
      else chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      try {
        const json = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size));
        const body = record(JSON.parse(json));
        if (!body) throw new Error("Expected an object");
        resolve(body);
      } catch {
        reject(new RequestError(400, "INVALID_JSON"));
      }
    }
    function onError() {
      fail(new RequestError(400, "INVALID_BODY"));
    }
    function onClose() {
      if (!req.complete) onError();
    }
    req.on("data", onData).once("end", onEnd).once("error", onError).once("close", onClose);
  });
}

function projectSnapshot(value: unknown): MapContextSnapshot | undefined {
  if (!isMapContextSnapshot(value)) return;
  const { mapName, seed, busy, viewOnly, counts, activeBurg, selectedBurgs, lexicons, mapSize } = value;
  return {
    mapName,
    seed,
    busy,
    viewOnly,
    counts,
    activeBurg,
    selectedBurgs,
    lexicons,
    ...(mapSize ? { mapSize } : {})
  };
}

function waitForResponse(res: ServerResponse, timeout: number, onTimeout: () => void, remove: () => void): Reply {
  const timer = setTimeout(onTimeout, timeout);
  timer.unref();
  function close() {
    clearTimeout(timer);
    res.off("close", close);
    remove();
  }
  res.once("close", close);
  return (status, data) => {
    close();
    send(res, status, data);
  };
}

function offerWork(session: Session) {
  if (!session.poll) return;
  for (const pending of session.pending.values()) {
    if (pending.delivered) continue;
    pending.delivered = true;
    const requestId = pending.id;
    session.poll(200, "command" in pending ? { requestId, command: pending.command } : { requestId });
    return;
  }
}

export function isLoopbackHost(req: IncomingMessage): string | undefined {
  if (!LOOPBACK_IPS.has(req.socket.localAddress ?? "")) return undefined;
  const port = req.socket.localPort;
  const host = header(req, "host");
  if (host === `127.0.0.1:${port}` || host === `localhost:${port}`) return host;
  return undefined;
}

export function createBridge(secret: string): (req: IncomingMessage, res: ServerResponse, next: () => void) => void {
  if (!secret) throw new Error("Bridge secret must not be empty");
  const agentBearer = Buffer.from(`Bearer ${secret}`);
  const clients = new Map<string, Client>();
  const sessions = new Map<string, Session>();
  let pairingFailures = 0;
  let pairingFailureWindowEnd = 0;

  function removeClient(clientId: string, client: Client) {
    clients.delete(clientId);
    if (client.kind !== "paired") return;
    sessions.delete(client.token);
    client.poll?.(403, { error: "INVALID_SESSION" });
    for (const pending of client.pending.values()) pending.reply(403, { error: "INVALID_SESSION" });
  }

  function sweepExpired(now: number) {
    for (const [clientId, client] of clients) {
      if (client.expiresAt <= now) removeClient(clientId, client);
    }
  }

  function pair(code: string, allowProposals: boolean, allowNotes: boolean, now: number) {
    if (now >= pairingFailureWindowEnd) pairingFailures = 0;
    if (pairingFailures >= MAX_PAIR_FAILURES) throw new RequestError(429, "PAIRING_RATE_LIMITED");
    for (const [clientId, client] of clients) {
      if (client.kind !== "pairing" || client.code !== code) continue;
      const session: Session = {
        kind: "paired",
        token: randomBytes(32).toString("base64url"),
        sessionId: randomUUID(),
        allowProposals,
        allowNotes,
        expiresAt: now + SESSION_IDLE_MS,
        pending: new Map()
      };
      clients.set(clientId, session);
      sessions.set(session.token, session);
      return { token: session.token, sessionId: session.sessionId, allowProposals, allowNotes };
    }
    if (pairingFailures === 0) pairingFailureWindowEnd = now + PAIR_CODE_TTL_MS;
    pairingFailures++;
    throw new RequestError(403, "INVALID_PAIRING_CODE");
  }

  function pairingCode(clientId: string, now: number) {
    const current = clients.get(clientId);
    if (current?.kind === "pairing") return current.code;
    if (clients.size >= MAX_CLIENTS) throw new RequestError(429, "TOO_MANY_CLIENTS");
    const activeCodes = new Set(
      [...clients.values()].flatMap(client => (client.kind === "pairing" ? [client.code] : []))
    );
    let code: string;
    do {
      code = randomBytes(4).toString("hex").toUpperCase();
    } while (activeCodes.has(code));
    clients.set(clientId, { kind: "pairing", code, expiresAt: now + PAIR_CODE_TTL_MS });
    return code;
  }

  async function handle(req: IncomingMessage, res: ServerResponse, route: string) {
    const host = isLoopbackHost(req);
    if (!host) throw new RequestError(403, "INVALID_HOST");
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST");
      throw new RequestError(405, "METHOD_NOT_ALLOWED");
    }
    if (!JSON_TYPE.test(header(req, "content-type") ?? "")) throw new RequestError(415, "UNSUPPORTED_MEDIA_TYPE");

    const authorization = header(req, "authorization") ?? "";
    const agent = route.startsWith("agent/");
    let clientId = "";
    if (agent) {
      if (host !== `127.0.0.1:${req.socket.localPort}`) throw new RequestError(403, "INVALID_HOST");
      if (req.headersDistinct.origin) throw new RequestError(403, "INVALID_ORIGIN");
      const suppliedBearer = Buffer.from(authorization);
      if (suppliedBearer.length !== agentBearer.length || !timingSafeEqual(suppliedBearer, agentBearer)) {
        throw new RequestError(401, "UNAUTHORIZED");
      }
      clientId = (header(req, "x-fmg-client") ?? "").toLowerCase();
      if (!CLIENT_UUID.test(clientId)) throw new RequestError(400, "INVALID_CLIENT");
    } else if (route.startsWith("page/")) {
      if (header(req, "origin") !== `http://${host}`) throw new RequestError(403, "INVALID_ORIGIN");
      if (header(req, "x-fmg-page") !== "1") throw new RequestError(403, "INVALID_PAGE_HEADER");
    } else {
      throw new RequestError(404, "NOT_FOUND");
    }

    const body = await readBody(req);
    if (res.destroyed) return;
    const now = Date.now();
    sweepExpired(now);
    switch (route) {
      case "agent/context":
      case "agent/query":
      case "agent/propose":
      case "agent/status": {
        const client = clients.get(clientId);
        const { sessionId, ...args } = body;
        if (route === "agent/context" && Object.keys(body).length !== 0) throw new RequestError(400, "INVALID_BODY");
        if (route !== "agent/context" && (typeof sessionId !== "string" || !sessionId)) {
          throw new RequestError(400, "INVALID_BODY");
        }
        if (route === "agent/context" && client?.kind !== "paired") {
          send(res, 409, { error: "NOT_PAIRED", pairingCode: pairingCode(clientId, now) });
          return;
        }
        if (client?.kind !== "paired" || (route !== "agent/context" && client.sessionId !== sessionId)) {
          throw new RequestError(403, "INVALID_SESSION");
        }
        client.expiresAt = now + SESSION_IDLE_MS;
        let work: Work;
        if (route === "agent/query") {
          if (Object.hasOwn(args, "kind")) throw new RequestError(400, "INVALID_BODY");
          const command = { ...args, kind: "query" as const };
          if (!isQueryCommand(command)) throw new RequestError(400, "INVALID_BODY");
          if (command.scope === "notes" && !client.allowNotes) throw new RequestError(403, "FORBIDDEN");
          work = { command };
        } else if (route === "agent/propose" || route === "agent/status") {
          if (route === "agent/propose" && !client.allowProposals) throw new RequestError(403, "FORBIDDEN");
          if (Object.hasOwn(args, "kind")) throw new RequestError(400, "INVALID_BODY");
          const command = { ...args, kind: route === "agent/propose" ? ("propose" as const) : ("status" as const) };
          if (!isProposalCommand(command)) throw new RequestError(400, "INVALID_BODY");
          if (command.kind === "propose" && proposalRequiresNotes(command) && !client.allowNotes) {
            throw new RequestError(403, "FORBIDDEN");
          }
          work = { command };
        } else {
          work = { route };
        }
        if (client.pending.size >= MAX_PENDING) throw new RequestError(429, "TOO_MANY_REQUESTS");
        const id = randomUUID();
        const timeoutError =
          "command" in work && work.command.kind !== "query" ? "PROPOSAL_TIMEOUT" : "SNAPSHOT_TIMEOUT";
        const reply = waitForResponse(
          res,
          REQUEST_TIMEOUT_MS,
          () => {
            sweepExpired(Date.now());
            client.pending.get(id)?.reply(504, { error: timeoutError });
          },
          () => client.pending.delete(id)
        );
        client.pending.set(id, { ...work, id, delivered: false, reply });
        offerWork(client);
        return;
      }
      case "agent/disconnect": {
        if (Object.keys(body).length !== 0) throw new RequestError(400, "INVALID_BODY");
        const client = clients.get(clientId);
        if (client) removeClient(clientId, client);
        send(res, 200, {});
        return;
      }
      case "page/pair": {
        const { code, allowProposals, allowNotes, ...extra } = body;
        if (
          typeof code !== "string" ||
          Object.keys(extra).length ||
          (allowProposals !== undefined && typeof allowProposals !== "boolean") ||
          (allowNotes !== undefined && typeof allowNotes !== "boolean")
        ) {
          throw new RequestError(400, "INVALID_BODY");
        }
        send(res, 200, pair(code, allowProposals === true, allowNotes === true, now));
        return;
      }
      case "page/permissions": {
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
        const session = sessions.get(token);
        if (!session) throw new RequestError(401, "UNAUTHORIZED");
        const { allowProposals, allowNotes, ...extra } = body;
        if (
          Object.keys(extra).length ||
          (allowProposals === undefined && allowNotes === undefined) ||
          (allowProposals !== undefined && typeof allowProposals !== "boolean") ||
          (allowNotes !== undefined && typeof allowNotes !== "boolean")
        ) {
          throw new RequestError(400, "INVALID_BODY");
        }
        if (allowProposals !== undefined) session.allowProposals = allowProposals;
        if (allowNotes !== undefined) session.allowNotes = allowNotes;
        session.expiresAt = now + SESSION_IDLE_MS;
        send(res, 200, { allowProposals: session.allowProposals, allowNotes: session.allowNotes });
        return;
      }
      case "page/poll":
      case "page/reply":
      case "page/revoke": {
        const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
        const session = sessions.get(token);
        if (!session) throw new RequestError(401, "UNAUTHORIZED");
        if (route !== "page/reply" && Object.keys(body).length !== 0) throw new RequestError(400, "INVALID_BODY");
        if (route === "page/revoke") {
          for (const [id, client] of clients) if (client === session) removeClient(id, client);
        } else if (route === "page/poll") {
          if (session.poll) throw new RequestError(409, "POLL_IN_PROGRESS");
          session.expiresAt = now + SESSION_IDLE_MS;
          session.poll = waitForResponse(
            res,
            POLL_WAIT_MS,
            () => {
              sweepExpired(Date.now());
              session.poll?.(200, {});
            },
            () => {
              session.poll = undefined;
            }
          );
          offerWork(session);
          return;
        } else {
          if (typeof body.requestId !== "string") throw new RequestError(400, "INVALID_BODY");
          const pending = session.pending.get(body.requestId);
          if (!pending?.delivered) throw new RequestError(404, "UNKNOWN_REQUEST");
          if ("command" in pending) {
            const { result } = body;
            if (Object.keys(body).length !== 2) throw new RequestError(400, "INVALID_BODY");
            if (pending.command.kind === "query") {
              if (!isQueryResult(result)) throw new RequestError(400, "INVALID_QUERY_RESULT");
            } else if (!isProposalResult(result)) {
              throw new RequestError(400, "INVALID_PROPOSAL_RESULT");
            }
            session.expiresAt = now + SESSION_IDLE_MS;
            pending.reply(200, result);
            send(res, 200, {});
            return;
          }
          const snapshot = projectSnapshot(body.snapshot);
          if (Object.keys(body).length !== 2 || !snapshot) throw new RequestError(400, "INVALID_SNAPSHOT");
          session.expiresAt = now + SESSION_IDLE_MS;
          const capabilities: ("read" | "propose" | "notes")[] = ["read"];
          if (session.allowProposals) capabilities.push("propose");
          if (session.allowNotes) capabilities.push("notes");
          pending.reply(200, { sessionId: session.sessionId, ...snapshot, capabilities });
        }
        send(res, 200, {});
        return;
      }
      default:
        throw new RequestError(404, "NOT_FOUND");
    }
  }

  return (req, res, next) => {
    if (!req.url?.startsWith(PREFIX)) return next();
    void handle(req, res, req.url.slice(PREFIX.length)).catch((error: unknown) => {
      if (res.destroyed || res.writableEnded) return;
      if (!req.complete) res.setHeader("Connection", "close");
      if (error instanceof RequestError) send(res, error.status, { error: error.message });
      else send(res, 500, { error: "INTERNAL_ERROR" });
    });
  };
}
