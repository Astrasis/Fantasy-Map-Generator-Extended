import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { type TestContext, test } from "node:test";
import { fileURLToPath } from "node:url";

const endpoint = fileURLToPath(new URL("./stdio.mts", import.meta.url));
const current = "2025-11-25";
const secret = "fixture-secret-not-for-stdout";
const rotated = "rotated-fixture-secret";
const route = "/__fmg_mcp/agent/";
const jsonrpc = "2.0";

function rpc(id: number | string, method: string, params?: object) {
  return { jsonrpc, id, method, params };
}

function init(protocolVersion = current) {
  return rpc(1, "initialize", { protocolVersion, capabilities: {}, clientInfo: { name: "node-test", version: "1" } });
}

function tool(id: number, name: string, args?: unknown) {
  return rpc(id, "tools/call", { name, arguments: args });
}

async function fixturePath(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "fmg-mcp-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return join(directory, "connection.json");
}

function client(t: TestContext, path: string) {
  const child = spawn(process.execPath, [endpoint], {
    env: { ...process.env, NODE_OPTIONS: "", FMG_MCP_DESCRIPTOR: path },
    stdio: "pipe"
  });
  t.after(() => {
    child.kill();
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]();
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", data => {
    stderr += data;
  });
  const raw = (bytes: string | Buffer) => {
    return new Promise<void>((resolve, reject) =>
      child.stdin.write(bytes, error => (error ? reject(error) : resolve()))
    );
  };
  const send = (...messages: object[]) => raw(messages.map(message => `${JSON.stringify(message)}\n`).join(""));
  const next = async () => {
    const line = await lines.next();
    assert.equal(line.done, false, "expected a JSON-RPC response line");
    assert.doesNotMatch(line.value, /fixture-secret|rotated-fixture-secret/);
    return JSON.parse(line.value);
  };
  return {
    raw,
    send,
    next,
    async initialize(version = current) {
      await send(init(version));
      const reply = await next();
      assert.equal(reply.jsonrpc, jsonrpc);
      assert.equal(reply.id, 1);
      assert.deepEqual(reply.result.capabilities, { tools: {} });
      assert.equal(typeof reply.result.serverInfo.name, "string");
      return reply.result.protocolVersion;
    },
    ready: () => send({ jsonrpc, method: "notifications/initialized" }),
    async finish() {
      child.stdin.end();
      assert.deepEqual(await closed, [0, null]);
      assert.equal(stderr, "");
      assert.equal((await lines.next()).done, true, "unexpected stdout after final response");
    }
  };
}

interface BrokerRequest {
  url: string | undefined;
  method: string | undefined;
  auth: string | undefined;
  contentType: string | undefined;
  client: string | string[] | undefined;
  body: unknown;
}

interface BrokerResponse {
  status: number;
  body: unknown;
  location?: string;
  delay?: number;
}

async function broker(t: TestContext, respond: (request: BrokerRequest) => BrokerResponse) {
  const calls: BrokerRequest[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    const call: BrokerRequest = {
      url: req.url,
      method: req.method,
      auth: req.headers.authorization,
      contentType: req.headers["content-type"],
      client: req.headers["x-fmg-client"],
      body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
    };
    calls.push(call);
    maxInFlight = Math.max(maxInFlight, ++inFlight);
    res.once("close", () => {
      inFlight--;
    });
    const { status, body, location, delay } = respond(call);
    const finish = () => {
      if (res.destroyed) return;
      if (location) res.setHeader("location", location);
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (delay) {
      const timer = setTimeout(finish, delay);
      res.once("close", () => clearTimeout(timer));
    } else {
      finish();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => (error ? reject(error) : resolve())));
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  return { origin: `http://127.0.0.1:${address.port}`, calls, maxInFlight: () => maxInFlight };
}

function result(id: number | string, data: object) {
  return { jsonrpc, id, result: data };
}

test("negotiates supported versions and exposes the unified 4-tool contract", { timeout: 12000 }, async t => {
  const path = await fixturePath(t);
  for (const version of [current, "2025-06-18", "2025-03-26", "2024-11-05", "2099-01-01"]) {
    const mcp = client(t, path);
    await mcp.send(rpc("pre", "ping"), rpc("early", "tools/list"), rpc("bad", "initialize", {}));
    assert.deepEqual(await mcp.next(), result("pre", {}));
    assert.equal((await mcp.next()).error.code, -32002);
    assert.equal((await mcp.next()).error.code, -32602);
    assert.equal(await mcp.initialize(version), version === "2099-01-01" ? current : version);
    await mcp.send(rpc("before-ready", "tools/list"));
    assert.equal((await mcp.next()).error.code, -32002);
    await mcp.ready();
    await mcp.send({ jsonrpc, method: "notifications/ignored" }, rpc(2, "tools/list"), rpc(3, "resources/list"));
    const list = await mcp.next();
    assert.equal(list.id, 2);
    assert.deepEqual(
      list.result.tools.map((entry: { name: string }) => entry.name),
      ["map_context", "map_query", "map_propose", "map_proposal_status"]
    );
    assert.equal((await mcp.next()).error.code, -32601);
    await mcp.raw(
      `${JSON.stringify([rpc(4, "ping"), { jsonrpc, method: "notifications/ignored" }, rpc(5, "ping")])}\n`
    );
    const batch = await mcp.next();
    if (version === "2025-03-26") assert.deepEqual(batch, [result(4, {}), result(5, {})]);
    else assert.equal(batch.error.code, -32600);
    await mcp.finish();
  }
});

test("rejects invalid tool arguments without loading a descriptor and reports missing or invalid descriptors", {
  timeout: 6000
}, async t => {
  const path = await fixturePath(t);
  const mcp = client(t, path);
  await mcp.initialize();
  await mcp.ready();
  await mcp.send(
    tool(2, "map_query"),
    tool(3, "map_query", { sessionId: 7 }),
    tool(4, "map_query", { sessionId: "" }),
    tool(5, "map_query", { sessionId: "s", operation: "write" }),
    tool(6, "map_context", { operation: "write" }),
    tool(7, "map_context", null),
    tool(8, "map_context", []),
    tool(9, "map_propose", {}),
    rpc(10, "tools/list", { cursor: "x" })
  );
  for (let id = 2; id <= 10; id++) {
    const error = await mcp.next();
    assert.equal(error.id, id);
    assert.equal(error.error.code, -32602);
  }
  await mcp.send(tool(11, "map_context"));
  assert.deepEqual((await mcp.next()).result.structuredContent, { error: "DESCRIPTOR_UNAVAILABLE" });
  const invalid = [
    "not JSON",
    "x".repeat(4097),
    ...[
      "https://127.0.0.1:1234",
      "http://localhost:1234",
      "http://127.1:1234",
      "http://127.0.0.1:1234/",
      "http://127.0.0.1:1234?x=1",
      "http://127.0.0.1:1234\n",
      "http://127.0.0.1:65536",
      "http://127.0.0.1"
    ].map(origin => JSON.stringify({ origin, secret })),
    JSON.stringify({ origin: "http://127.0.0.1:1234", secret: "invalid\nheader" })
  ];
  for (const [index, text] of invalid.entries()) {
    await writeFile(path, text);
    await mcp.send(tool(12 + index, "map_context", {}));
    const reply = await mcp.next();
    assert.equal(reply.result.isError, true);
    assert.deepEqual(reply.result.structuredContent, { error: "DESCRIPTOR_UNAVAILABLE" });
  }
  await mcp.finish();
});

test("recovers from malformed JSON, invalid UTF-8, and oversized byte frames without stdout pollution", {
  timeout: 6000
}, async t => {
  const mcp = client(t, await fixturePath(t));
  await mcp.raw("{bad json}\n");
  const bad = await mcp.next();
  assert.equal(bad.id, null);
  assert.equal(bad.error.code, -32700);
  await mcp.raw(Buffer.from([0xff, 10]));
  assert.equal((await mcp.next()).error.code, -32700);
  await mcp.send({ jsonrpc, id: null, method: "ping" });
  assert.equal((await mcp.next()).error.code, -32600);
  await mcp.raw(" ".repeat(262_145));
  await mcp.raw(" \r\n");
  assert.equal((await mcp.next()).error.message, "Frame too large");
  const id = "\u5730\u56fe";
  const frame = Buffer.from(`${JSON.stringify(rpc(id, "ping"))}\r\n`);
  const cut = frame.indexOf(Buffer.from(id)) + 1;
  await mcp.raw(frame.subarray(0, cut));
  await mcp.raw(frame.subarray(cut));
  assert.deepEqual(await mcp.next(), result(id, {}));
  await mcp.raw(JSON.stringify(rpc(5, "ping")));
  await mcp.finish();
});

test("validates structured query and batch proposal tools, reloads credentials, and guards secrets", {
  timeout: 7000
}, async t => {
  const path = await fixturePath(t);
  const queryReply = {
    scope: "selection",
    total: 1,
    offset: 0,
    limit: 50,
    selectionId: "selection-1",
    burgs: [
      {
        id: "burg:7",
        name: "Port",
        population: 1200,
        stateId: "state:1",
        stateName: "Crown",
        cultureId: "culture:1",
        cultureName: "Norse",
        capital: false,
        port: true,
        locked: false,
        group: "town",
        type: "Naval",
        nameOrigin: "generated",
        customLabel: false,
        x: 10,
        y: 20,
        cell: 5
      }
    ]
  };
  const proposalView = {
    proposalId: "proposal-1",
    summary: "Rename and resize Port",
    status: "pending",
    changes: [
      { id: "burg:7", name: "Port", field: "name", before: "Port", after: "云港" },
      { id: "burg:7", name: "Port", field: "population", before: 1200, after: 15000 }
    ],
    skipped: []
  };

  let step = 0;
  const { origin, calls, maxInFlight } = await broker(t, call => {
    if (call.url === `${route}disconnect`) return { status: 200, body: {} };
    step++;
    if (step === 1) return { status: 409, body: { error: "NOT_PAIRED", pairingCode: "485903AB" } };
    if (step === 2) return { status: 200, body: queryReply, delay: 30 };
    if (step === 3) return { status: 200, body: proposalView };
    if (step === 4) return { status: 200, body: { ...proposalView, status: "applied" } };
    if (step === 5) return { status: 401, body: { error: `Leaked: ${rotated}` } };
    return { status: 307, body: { error: "REDIRECTED" }, location: "/unexpected" };
  });

  await writeFile(path, JSON.stringify({ origin, secret }));
  const mcp = client(t, path);
  await mcp.initialize();
  await mcp.ready();

  // Invalid operation arguments rejected locally before touching broker:
  const invalid = [
    ["map_propose", { sessionId: "map-a", requestId: "req-1", operations: [] }],
    [
      "map_propose",
      { sessionId: "map-a", requestId: "req-1", operations: [{ kind: "rename_burg", id: "burg:7", name: "" }] }
    ],
    [
      "map_propose",
      { sessionId: "map-a", requestId: "req-1", operations: [{ kind: "set_burg_population", id: "burg:0", people: 1 }] }
    ],
    [
      "map_propose",
      { sessionId: "map-a", requestId: "req-1", operations: [{ kind: "move_burg", id: "burg:7", cell: 3, x: 1, y: 2 }] }
    ],
    ["map_propose", { sessionId: "map-a", requestId: "req-1", operations: [{ kind: "set_lore", eraShort: "WE" }] }],
    ["map_propose", { sessionId: "map-a", requestId: "req-1", operations: [{ kind: "update_burg", id: "burg:7" }] }],
    ["map_query", { sessionId: "map-a", scope: "unknown" }],
    ["map_query", { sessionId: "map-a", scope: "cells", x: 10 }],
    ["map_query", { sessionId: "map-a", scope: "states", ids: ["burg:1"] }],
    ["map_proposal_status", { sessionId: "map-a", proposalId: "bad id" }]
  ] as const;
  await mcp.send(...invalid.map(([name, args], i) => tool(10 + i, name, args)));
  for (let i = 0; i < invalid.length; i++) assert.equal((await mcp.next()).error.code, -32602);
  assert.equal(calls.length, 0);

  await mcp.send(tool(20, "map_context", {}));
  const pairing = (await mcp.next()).result;
  assert.deepEqual(pairing.structuredContent, { error: "NOT_PAIRED", pairingCode: "485903AB" });

  await writeFile(path, JSON.stringify({ origin, secret: rotated }));
  const proposeArgs = {
    sessionId: "map-a",
    requestId: "req-1",
    summary: "Rename and resize Port",
    operations: [
      { kind: "rename_burg", id: "burg:7", name: "云港" },
      { kind: "set_burg_population", id: "burg:7", people: 15000 }
    ]
  };
  await mcp.send(
    tool(21, "map_query", { sessionId: "map-a", scope: "selection", freezeSelection: true }),
    tool(22, "map_propose", proposeArgs),
    tool(23, "map_proposal_status", { sessionId: "map-a", proposalId: "proposal-1" }),
    tool(24, "map_context", {}),
    tool(25, "map_context", {})
  );

  assert.deepEqual((await mcp.next()).result.structuredContent, queryReply);
  assert.deepEqual((await mcp.next()).result.structuredContent, proposalView);
  assert.deepEqual((await mcp.next()).result.structuredContent, { ...proposalView, status: "applied" });
  for (let i = 0; i < 2; i++) {
    const err = (await mcp.next()).result;
    assert.equal(err.isError, true);
    assert.deepEqual(err.structuredContent, { error: "BROKER_INVALID_RESPONSE" });
  }
  await mcp.finish();
  assert.equal(maxInFlight(), 1);
});
