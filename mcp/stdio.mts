import { randomUUID } from "node:crypto";
import { open } from "node:fs/promises";
import { request } from "node:http";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import { stdin, stdout } from "node:process";

// Avoid Node's typeless-package warning when loading the shared .ts module.
const {
  MAX_BURG_NAME_LENGTH,
  MAX_PROPOSAL_OPERATIONS,
  MAX_PROPOSAL_TARGETS,
  MAX_QUERY_LIMIT,
  isProposalCommand,
  isProposalResult,
  isQueryCommand,
  isQueryResult
} = createRequire(import.meta.url)(
  "../src/utils/map-mcp-protocol.ts"
) as typeof import("../src/utils/map-mcp-protocol.ts");

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const MAX_FRAME = 256 * 1024;
const MAX_BROKER_BODY = 512 * 1024;
const MAX_DESCRIPTOR = 4096;
const BROKER_TIMEOUT = 20_000;
const DISCONNECT_TIMEOUT = 750;
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const clientId = randomUUID();
const loopback = "http://127.0.0.1:";
const handleSchema = { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$" };
const burgIdSchema = { type: "string", pattern: "^burg:[1-9][0-9]{0,9}$" };
const stateIdSchema = { type: "string", pattern: "^state:(?:0|[1-9][0-9]{0,9})$" };
const cultureIdSchema = { type: "string", pattern: "^culture:(?:0|[1-9][0-9]{0,9})$" };

const tools = [
  {
    name: "map_context",
    description:
      "Get the paired map session, world summary, active/selected burgs, capabilities, and available naming lexicons. Pairing requires user approval in the local map.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "map_query",
    description:
      "Read structured map entities (overview of states/provinces/cultures/lexicons, current selection, or filtered burgs with geographic/political attributes). Set freezeSelection=true to obtain a stable selectionId handle.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", minLength: 1 },
        scope: { type: "string", enum: ["burgs", "selection", "overview"] },
        ids: { type: "array", items: burgIdSchema, minItems: 1, maxItems: MAX_QUERY_LIMIT },
        selectionId: handleSchema,
        query: { type: "string", maxLength: 128 },
        stateId: stateIdSchema,
        cultureId: cultureIdSchema,
        portOnly: { type: "boolean" },
        capitalOnly: { type: "boolean" },
        freezeSelection: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: MAX_QUERY_LIMIT },
        offset: { type: "integer", minimum: 0, maximum: 1_000_000 }
      },
      required: ["sessionId"],
      additionalProperties: false
    }
  },
  {
    name: "map_propose",
    description:
      "Draft an atomic batch of map changes (set_burg_population, rename_burg with custom names, or rename_burgs_by_style with a lexicon). Returns full before/after diffs and skipped items for user confirmation on the map page.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", minLength: 1 },
        requestId: handleSchema,
        summary: { type: "string", maxLength: 160 },
        operations: {
          type: "array",
          minItems: 1,
          maxItems: MAX_PROPOSAL_OPERATIONS,
          items: {
            oneOf: [
              {
                type: "object",
                properties: {
                  kind: { const: "set_burg_population" },
                  id: burgIdSchema,
                  people: { type: "integer", minimum: 0, maximum: 1_000_000_000 }
                },
                required: ["kind", "id", "people"],
                additionalProperties: false
              },
              {
                type: "object",
                properties: {
                  kind: { const: "rename_burg" },
                  id: burgIdSchema,
                  name: { type: "string", minLength: 1, maxLength: MAX_BURG_NAME_LENGTH },
                  allowManual: { type: "boolean" },
                  allowCustomLabel: { type: "boolean" }
                },
                required: ["kind", "id", "name"],
                additionalProperties: false
              },
              {
                type: "object",
                properties: {
                  kind: { const: "rename_burgs_by_style" },
                  lexiconId: { type: "string", minLength: 1, maxLength: 128 },
                  selectionId: handleSchema,
                  ids: { type: "array", items: burgIdSchema, minItems: 1, maxItems: MAX_PROPOSAL_TARGETS },
                  onlyGenerated: { type: "boolean" },
                  allowManual: { type: "boolean" },
                  allowCustomLabel: { type: "boolean" }
                },
                required: ["kind", "lexiconId"],
                additionalProperties: false
              }
            ]
          }
        }
      },
      required: ["sessionId", "requestId", "operations"],
      additionalProperties: false
    }
  },
  {
    name: "map_proposal_status",
    description: "Read the current review status, applied/undone state, and diffs of a proposal in the paired session.",
    inputSchema: {
      type: "object",
      properties: { sessionId: { type: "string", minLength: 1 }, proposalId: handleSchema },
      required: ["sessionId", "proposalId"],
      additionalProperties: false
    }
  }
];

type JsonObject = Record<string, unknown>;
type Id = string | number | null;
type ToolOperation = "context" | "query" | "propose" | "status";
type Operation = ToolOperation | "disconnect";
interface Descriptor {
  port: number;
  secret: string;
}

let protocol: string | undefined;
let initialized = false;
let lastDescriptor: Descriptor | undefined;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function result(id: Id, data: JsonObject) {
  return { jsonrpc: "2.0", id, result: data };
}

function rpcError(id: Id, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function toolResult(data: JsonObject, text = JSON.stringify(data), isError = false) {
  return { content: [{ type: "text", text }], structuredContent: data, ...(isError ? { isError } : {}) };
}

function toolError(error: string, text: string) {
  return toolResult({ error }, text, true);
}

async function loadDescriptor(): Promise<Descriptor | undefined> {
  const path = process.env.FMG_MCP_DESCRIPTOR ?? join(homedir(), ".fmg-mcp", "connection.json");
  try {
    const file = await open(path, "r");
    let value: unknown;
    try {
      const info = await file.stat();
      const { size } = info;
      if (!info.isFile() || size <= 0 || size > MAX_DESCRIPTOR) return;
      const bytes = Buffer.alloc(size + 1);
      const { bytesRead } = await file.read(bytes);
      if (bytesRead !== size) return;
      value = JSON.parse(decoder.decode(bytes.subarray(0, bytesRead)));
    } finally {
      await file.close();
    }
    if (!isObject(value) || typeof value.origin !== "string" || typeof value.secret !== "string") return;
    const port = Number(value.origin.slice(loopback.length));
    if (!Number.isInteger(port) || port < 1 || port > 65535 || value.origin !== `${loopback}${port}`) return;
    if (!value.secret || /[^\x21-\x7e]/.test(value.secret)) return;
    return { port, secret: value.secret };
  } catch {
    return;
  }
}

function post(descriptor: Descriptor, operation: Operation, args: JsonObject, timeout: number) {
  const body = JSON.stringify(args);
  return new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
    const req = request(
      {
        hostname: "127.0.0.1",
        port: descriptor.port,
        path: `/__fmg_mcp/agent/${operation}`,
        method: "POST",
        agent: false,
        signal: AbortSignal.timeout(timeout),
        headers: {
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
          authorization: `Bearer ${descriptor.secret}`,
          "x-fmg-client": clientId
        }
      },
      async response => {
        try {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of response) {
            size += chunk.length;
            if (size > MAX_BROKER_BODY) throw new Error("Broker response too large");
            chunks.push(chunk);
          }
          resolve({ status: response.statusCode ?? 0, body: Buffer.concat(chunks, size) });
        } catch (error) {
          response.destroy();
          reject(error);
        }
      }
    );
    req.on("error", reject);
    req.end(body);
  });
}

async function callBroker(operation: ToolOperation, args: JsonObject) {
  const descriptor = await loadDescriptor();
  if (!descriptor)
    return toolError("DESCRIPTOR_UNAVAILABLE", "Start the local FMG launcher and check its MCP descriptor.");
  lastDescriptor = descriptor;
  const reply = await post(descriptor, operation, args, BROKER_TIMEOUT).catch(() => undefined);
  if (!reply?.status) return toolError("BROKER_UNAVAILABLE", "The local FMG broker did not return a usable response.");
  const { status, body } = reply;
  const invalid = () => toolError("BROKER_INVALID_RESPONSE", `Unexpected local FMG broker response (HTTP ${status}).`);
  if (status >= 300 && status < 400) return invalid();
  try {
    const data: unknown = JSON.parse(decoder.decode(body));
    if (!isObject(data)) return invalid();
    const json = JSON.stringify(data);
    const secret = JSON.stringify(descriptor.secret);
    const token = secret.slice(1, -1);
    if (json.includes(secret) || json.includes(`Bearer ${token}`) || (token.length >= 8 && json.includes(token))) {
      return invalid();
    }
    if (operation === "query" && status >= 200 && status < 300) {
      if (!isQueryResult(data)) return invalid();
      if ("error" in data) return toolError(data.error, `Local FMG map: ${data.error}.`);
      return toolResult(data, json);
    }
    if ((operation === "propose" || operation === "status") && status >= 200 && status < 300) {
      if (!isProposalResult(data)) return invalid();
      if ("error" in data) return toolError(data.error, `Local FMG map: ${data.error}.`);
      return toolResult(data, json);
    }
    if (typeof data.error === "string" && data.error) {
      if (
        operation === "context" &&
        data.error === "NOT_PAIRED" &&
        typeof data.pairingCode === "string" &&
        data.pairingCode
      ) {
        return toolResult(
          { error: data.error, pairingCode: data.pairingCode },
          `Not paired. Open the local FMG map, match pairing code ${data.pairingCode}, and approve the connection there.`,
          true
        );
      }
      if (Object.keys(data).length !== 1) return invalid();
      return toolError(data.error, `Local FMG broker: ${data.error} (HTTP ${status}).`);
    }
    if (status >= 200 && status < 300 && !Object.hasOwn(data, "error")) return toolResult(data, json);
    return invalid();
  } catch {
    return invalid();
  }
}

async function dispatch(message: unknown) {
  if (!isObject(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return rpcError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = message;
  if (!Object.hasOwn(message, "id")) {
    if (method === "notifications/initialized" && protocol && (params === undefined || isObject(params))) {
      initialized = true;
    }
    return;
  }
  if (typeof id !== "string" && (typeof id !== "number" || !Number.isFinite(id))) {
    return rpcError(null, -32600, "Invalid Request ID");
  }
  if (params !== undefined && !isObject(params)) return rpcError(id, -32602, "Expected object params");
  if (method === "ping") return result(id, {});
  if (method === "initialize") {
    if (protocol) return rpcError(id, -32600, "Already initialized");
    const info = params?.clientInfo;
    const requested = params?.protocolVersion;
    if (
      typeof requested !== "string" ||
      !requested ||
      !isObject(params?.capabilities) ||
      !isObject(info) ||
      typeof info.name !== "string" ||
      typeof info.version !== "string"
    ) {
      return rpcError(id, -32602, "Expected protocolVersion, capabilities, and clientInfo");
    }
    protocol = PROTOCOLS.includes(requested) ? requested : PROTOCOLS[0];
    return result(id, {
      protocolVersion: protocol,
      capabilities: { tools: {} },
      serverInfo: { name: "fmg-map", version: "0.2.0" }
    });
  }
  if (method !== "tools/list" && method !== "tools/call") return rpcError(id, -32601, "Method not found");
  if (!initialized) return rpcError(id, -32002, "Server not initialized");
  if (method === "tools/list") {
    if (params?.cursor !== undefined) return rpcError(id, -32602, "Invalid tool list cursor");
    return result(id, { tools });
  }
  const args = params?.arguments === undefined ? {} : params.arguments;
  const invalidArgs = (schema: string) => rpcError(id, -32602, `Expected arguments ${schema}`);
  switch (params?.name) {
    case "map_context":
      if (!isObject(args) || Object.keys(args).length !== 0) return invalidArgs("{}");
      return result(id, await callBroker("context", {}));
    case "map_query": {
      const schema =
        "{sessionId, scope?, ids?, selectionId?, query?, stateId?, cultureId?, portOnly?, capitalOnly?, freezeSelection?, limit?, offset?}";
      if (!isObject(args)) return invalidArgs(schema);
      const { sessionId, ...fields } = args;
      if (typeof sessionId !== "string" || !sessionId || Object.hasOwn(fields, "kind")) return invalidArgs(schema);
      if (!isQueryCommand({ ...fields, kind: "query" })) return invalidArgs(schema);
      return result(id, await callBroker("query", args));
    }
    case "map_propose":
    case "map_proposal_status": {
      const kind = params.name === "map_propose" ? "propose" : "status";
      const schema = kind === "propose" ? "{sessionId, requestId, summary?, operations}" : "{sessionId, proposalId}";
      if (!isObject(args)) return invalidArgs(schema);
      const { sessionId, ...fields } = args;
      if (typeof sessionId !== "string" || !sessionId || Object.hasOwn(fields, "kind")) return invalidArgs(schema);
      if (!isProposalCommand({ ...fields, kind })) return invalidArgs(schema);
      return result(id, await callBroker(kind, args));
    }
    default:
      return rpcError(id, -32602, "Unknown tool");
  }
}

async function respond(frame: Buffer | undefined) {
  let message: unknown;
  let response: unknown;
  try {
    if (!frame) throw new Error("Frame too large");
    message = JSON.parse(decoder.decode(frame));
  } catch {
    response = rpcError(null, -32700, frame ? "Parse error" : "Frame too large");
  }
  if (response === undefined) {
    if (Array.isArray(message) && protocol === "2025-03-26" && message.length > 0 && message.length <= 16) {
      const responses = [];
      for (const item of message) {
        const reply = await dispatch(item);
        if (reply) responses.push(reply);
      }
      if (responses.length) response = responses;
    } else {
      response = await dispatch(message);
    }
  }
  if (response !== undefined) {
    await new Promise<void>((resolve, reject) =>
      stdout.write(`${JSON.stringify(response)}\n`, error => (error ? reject(error) : resolve()))
    );
  }
}

async function serve() {
  const frame = Buffer.alloc(MAX_FRAME);
  let length = 0;
  // Scan by bytes and await each reply to backpressure stdin and serialize broker calls.
  for await (const chunk of stdin) {
    for (let start = 0; start < chunk.length; ) {
      const newline = chunk.indexOf(10, start);
      const end = newline === -1 ? chunk.length : newline;
      if (length + end - start <= MAX_FRAME) chunk.copy(frame, length, start, end);
      length = Math.min(MAX_FRAME + 1, length + end - start);
      if (newline === -1) break;
      await respond(length > MAX_FRAME ? undefined : frame.subarray(0, length));
      length = 0;
      start = newline + 1;
    }
  }
  if (lastDescriptor) await post(lastDescriptor, "disconnect", {}, DISCONNECT_TIMEOUT).catch(() => undefined);
}

stdout.on("error", () => {
  process.exitCode = 1;
});
await serve().catch(() => {
  process.exitCode = 1;
});
