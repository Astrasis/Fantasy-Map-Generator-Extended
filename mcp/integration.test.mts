import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { startMapHost } from "./host.mts";

const { DesktopMcpBridge } = createRequire(import.meta.url)(
  "../electron/mcp.ts"
) as typeof import("../electron/mcp.ts");

test("host recovers from a stale descriptor file, refuses to clobber a live host, and serves full 4-tool lifecycle", {
  timeout: 20000
}, async t => {
  const dir = await mkdtemp(join(tmpdir(), "fmg-mcp-"));
  const cleanup: Array<() => Promise<void>> = [() => rm(dir, { recursive: true, force: true })];
  t.after(async () => {
    for (const release of cleanup.reverse()) await release();
  });
  const descriptor = join(dir, "private", "connection.json");
  const dist = join(dir, "public");
  await mkdir(join(dir, "private"), { recursive: true, mode: 0o700 });
  await mkdir(dist);
  await writeFile(join(dist, "index.html"), "<!doctype html><title>MCP map fixture</title>");

  // Seed a stale connection.json pointing to an unused closed port (or corrupt content):
  await writeFile(descriptor, JSON.stringify({ origin: "http://127.0.0.1:1", secret: "dead-host-secret" }));

  const host = await startMapHost({ port: 0, descriptor, dist });
  cleanup.push(async () => {
    await host.close();
    await assert.rejects(readFile(descriptor), { code: "ENOENT" });
  });

  // Attempting to start a second host on the same active descriptor must fail without overwriting it:
  await assert.rejects(startMapHost({ port: 0, descriptor, dist }), /already in use/);

  const map = await fetch(`${host.origin}/Fantasy-Map-Generator/?mcp=1`);
  assert.equal(map.status, 200);
  assert.equal(map.headers.get("x-frame-options"), "DENY");
  assert.match(map.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
  assert.match(await map.text(), /MCP map fixture/);

  // Root redirects cleanly to the MCP-enabled map URL; path traversal and non-GET static requests are rejected:
  const rootRedirect = await fetch(`${host.origin}/`, { redirect: "manual" });
  assert.equal(rootRedirect.status, 302);
  assert.equal(rootRedirect.headers.get("location"), "/Fantasy-Map-Generator/?mcp=1");
  const hostUrl = new URL(host.origin);
  const traversal = await new Promise<number>((resolveStatus, rejectStatus) => {
    const req = httpRequest(
      {
        host: hostUrl.hostname,
        port: Number(hostUrl.port),
        path: "/Fantasy-Map-Generator/..%2fprivate/connection.json"
      },
      res => {
        res.resume();
        resolveStatus(res.statusCode ?? 0);
      }
    );
    req.on("error", rejectStatus);
    req.end();
  });
  assert.equal(traversal, 403);
  const badMethod = await fetch(`${host.origin}/Fantasy-Map-Generator/`, { method: "DELETE" });
  assert.equal(badMethod.status, 405);

  const page = async (action: string, body: object, token?: string) => {
    const res = await fetch(`${host.origin}/__fmg_mcp/page/${action}`, {
      method: "POST",
      headers: {
        Origin: host.origin,
        "content-type": "application/json",
        "x-fmg-page": "1",
        ...(token ? { authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(7000)
    });
    return { status: res.status, data: await res.json() };
  };

  const stdio = spawn(process.execPath, [join(import.meta.dirname, "stdio.mts")], {
    cwd: dir,
    env: { ...process.env, FMG_MCP_DESCRIPTOR: descriptor },
    stdio: ["pipe", "pipe", "inherit"]
  });
  const exited = new Promise<void>((resolve, reject) => {
    stdio.once("exit", () => resolve());
    stdio.once("error", reject);
  });
  cleanup.push(async () => {
    stdio.stdin.end();
    await exited;
  });
  const lines = createInterface({ input: stdio.stdout })[Symbol.asyncIterator]();
  let sequence = 0;
  const rpc = async (method: string, params: object = {}) => {
    const id = ++sequence;
    stdio.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    const line = await lines.next();
    assert.equal(line.done, false);
    const reply = JSON.parse(line.value!);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  };
  const tool = async (name: string, args: object = {}) => {
    const result = await rpc("tools/call", { name, arguments: args });
    return result.structuredContent ?? JSON.parse(result.content[0].text);
  };

  await rpc("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "generic-client", version: "1" }
  });
  stdio.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  const listing = await rpc("tools/list");
  assert.deepEqual(
    listing.tools.map((item: { name: string }) => item.name),
    ["map_context", "map_query", "map_propose", "map_proposal_status"]
  );

  const pending = await tool("map_context");
  assert.equal(pending.error, "NOT_PAIRED");
  const paired = await page("pair", { code: pending.pairingCode });
  assert.equal(paired.status, 200);
  const { token, sessionId } = paired.data;

  const burgSummary = {
    id: "burg:19",
    name: "曲水",
    population: 12000,
    stateId: "state:1",
    stateName: "吴越",
    cultureId: "culture:1",
    cultureName: "江南",
    capital: false,
    port: true,
    locked: false
  };
  const snapshot = {
    mapName: "示例地图",
    seed: "321",
    busy: false,
    viewOnly: false,
    counts: { states: 1, provinces: 2, cultures: 1, burgs: 5, rivers: 3 },
    activeBurg: burgSummary,
    selectedBurgs: [burgSummary],
    lexicons: [{ id: "zh.jiangnan.burg", name: "江南城镇", language: "zh-CN", style: "jiangnan" }]
  };

  const answerSnapshot = async () => {
    const poll = await page("poll", {}, token);
    assert.equal(poll.status, 200);
    assert.equal((await page("reply", { requestId: poll.data.requestId, snapshot }, token)).status, 200);
  };
  const answerCommand = async (expectedCommand: object, result: object) => {
    const poll = await page("poll", {}, token);
    assert.equal(poll.status, 200);
    assert.deepEqual(poll.data, { requestId: poll.data.requestId, command: expectedCommand });
    assert.equal((await page("reply", { requestId: poll.data.requestId, result }, token)).status, 200);
  };

  const [context] = await Promise.all([tool("map_context"), answerSnapshot()]);
  assert.equal(context.sessionId, sessionId);
  assert.deepEqual(context.capabilities, ["read"]);

  // Read-only rejects propose:
  const proposePayload = {
    requestId: "edit-1",
    operations: [
      { kind: "rename_burg", id: "burg:19", name: "烟雨渡" },
      { kind: "set_burg_population", id: "burg:19", people: 15000 }
    ]
  };
  assert.equal((await tool("map_propose", { sessionId, ...proposePayload })).error, "FORBIDDEN");

  // Enable proposals live from the page without disconnecting or re-pairing:
  assert.equal((await page("permissions", { allowProposals: true }, token)).status, 200);

  const proposalView = {
    proposalId: "proposal-1",
    summary: "Update burg names and population",
    status: "pending",
    changes: [
      { id: "burg:19", name: "曲水", field: "name", before: "曲水", after: "烟雨渡" },
      { id: "burg:19", name: "曲水", field: "population", before: 12000, after: 15000 }
    ],
    skipped: []
  };
  const [draft] = await Promise.all([
    tool("map_propose", { sessionId, ...proposePayload }),
    answerCommand({ kind: "propose", ...proposePayload }, proposalView)
  ]);
  assert.deepEqual(draft, proposalView);

  const [status] = await Promise.all([
    tool("map_proposal_status", { sessionId, proposalId: "proposal-1" }),
    answerCommand({ kind: "status", proposalId: "proposal-1" }, { ...proposalView, status: "applied" })
  ]);
  assert.deepEqual(status, { ...proposalView, status: "applied" });

  assert.equal((await page("revoke", {}, token)).status, 200);
  assert.equal((await tool("map_proposal_status", { sessionId, proposalId: "proposal-1" })).error, "INVALID_SESSION");
});

test("stdio --print-config outputs valid client JSON and DesktopMcpBridge proxies page routes safely", async t => {
  const printed = spawnSync(process.execPath, [join(import.meta.dirname, "stdio.mts"), "--print-config"], {
    encoding: "utf8"
  });
  assert.equal(printed.status, 0);
  const parsed = JSON.parse(printed.stdout);
  assert.equal(parsed.mcpServers["fmg-map"].command, "node");
  assert.match(parsed.mcpServers["fmg-map"].args[0], /stdio\.mts$/);

  const dir = await mkdtemp(join(tmpdir(), "fmg-desktop-mcp-"));
  const descriptor = join(dir, "connection.json");
  const prevDescriptor = process.env.FMG_MCP_DESCRIPTOR;
  const prevPort = process.env.FMG_PORT;
  process.env.FMG_MCP_DESCRIPTOR = descriptor;
  process.env.FMG_PORT = "0";
  const bridge = new DesktopMcpBridge();
  t.after(async () => {
    await bridge.stop();
    if (prevDescriptor === undefined) delete process.env.FMG_MCP_DESCRIPTOR;
    else process.env.FMG_MCP_DESCRIPTOR = prevDescriptor;
    if (prevPort === undefined) delete process.env.FMG_PORT;
    else process.env.FMG_PORT = prevPort;
    await rm(dir, { recursive: true, force: true });
  });

  // Stopped bridge refuses page forwarding:
  const stoppedRes = await bridge.forwardPageRequest(
    "/__fmg_mcp/page/pair",
    new Request("app://fmg/__fmg_mcp/page/pair", { method: "POST", headers: { "X-FMG-Page": "1" }, body: "{}" })
  );
  assert.equal(stoppedRes.status, 404);

  const { origin } = await bridge.start();
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const saved = JSON.parse(await readFile(descriptor, "utf8")) as { origin: string; secret: string };
  assert.equal(saved.origin, origin);

  // Renderer proxy MUST reject agent routes, non-POST, and missing X-FMG-Page:
  const agentBlocked = await bridge.forwardPageRequest(
    "/__fmg_mcp/agent/context",
    new Request("app://fmg/__fmg_mcp/agent/context", { method: "POST", headers: { "X-FMG-Page": "1" }, body: "{}" })
  );
  assert.equal(agentBlocked.status, 404);
  const headerBlocked = await bridge.forwardPageRequest(
    "/__fmg_mcp/page/pair",
    new Request("app://fmg/__fmg_mcp/page/pair", { method: "POST", body: "{}" })
  );
  assert.equal(headerBlocked.status, 403);
  const methodBlocked = await bridge.forwardPageRequest(
    "/__fmg_mcp/page/pair",
    new Request("app://fmg/__fmg_mcp/page/pair", { method: "GET", headers: { "X-FMG-Page": "1" } })
  );
  assert.equal(methodBlocked.status, 405);

  // Valid agent context request yields pairing code; DesktopMcpBridge forwards page/pair cleanly:
  const clientId = "11111111-1111-4111-8111-111111111111";
  const pending = await fetch(`${origin}/__fmg_mcp/agent/context`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${saved.secret}`,
      "X-FMG-Client": clientId
    },
    body: "{}"
  });
  assert.equal(pending.status, 409);
  const { pairingCode } = (await pending.json()) as { pairingCode: string };

  const pairedRes = await bridge.forwardPageRequest(
    "/__fmg_mcp/page/pair",
    new Request("app://fmg/__fmg_mcp/page/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-FMG-Page": "1" },
      body: JSON.stringify({ code: pairingCode, allowProposals: true })
    })
  );
  assert.equal(pairedRes.status, 200);
  const pairedData = (await pairedRes.json()) as { token: string; sessionId: string; allowProposals: boolean };
  assert.equal(pairedData.allowProposals, true);
  assert.ok(pairedData.token.length > 10);

  // Packaged client config uses Electron binary with ELECTRON_RUN_AS_NODE=1 and unpacked mcp-stdio.js:
  const packaged = bridge.clientConfig(true, { execPath: "/opt/fmg/fmg", resourcesPath: "/opt/fmg/resources" });
  assert.equal(packaged.mcpServers["fmg-map"].command, "/opt/fmg/fmg");
  assert.equal(packaged.mcpServers["fmg-map"].env?.ELECTRON_RUN_AS_NODE, "1");
  assert.match(packaged.mcpServers["fmg-map"].args[0], /app\.asar\.unpacked[\\/]dist-electron[\\/]mcp-stdio\.js$/);

  await bridge.stop();
  await assert.rejects(readFile(descriptor), { code: "ENOENT" });
});
