import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer, type OutgoingHttpHeaders, request } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";
import { createBridge } from "./bridge.mts";

const SECRET = "bridge-test-secret";
const CLIENT_A = randomUUID();
const CLIENT_B = randomUUID();
const MAP_NAME = "Same-named map";
const BURG_A = {
  id: "burg:7",
  name: "Alder",
  population: 800,
  stateId: "state:1",
  stateName: "Nordland",
  cultureId: "culture:1",
  cultureName: "Norse",
  capital: true,
  port: true,
  locked: false
};
const BURG_B = { ...BURG_A, name: "Birch", population: 1_600 };
const DETAIL_A = {
  ...BURG_A,
  group: "capital",
  type: "Naval",
  nameOrigin: "generated" as const,
  customLabel: false,
  x: 120.5,
  y: 84.25,
  cell: 42
};
const LEXICON = { id: "zh.jiangnan.burg", name: "江南城镇", language: "zh-CN", style: "jiangnan" };
const PROPOSE = {
  requestId: "client-request_1",
  summary: "Grow and rename Alder",
  operations: [
    { kind: "set_burg_population" as const, id: BURG_A.id, people: 1_000 },
    { kind: "rename_burg" as const, id: BURG_A.id, name: "烟雨津" }
  ]
};
const PROPOSAL = {
  proposalId: "proposal-1",
  summary: "Grow and rename Alder",
  status: "pending" as const,
  changes: [
    { id: BURG_A.id, name: BURG_A.name, field: "population" as const, before: 800, after: 1_000 },
    { id: BURG_A.id, name: BURG_A.name, field: "name" as const, before: BURG_A.name, after: "烟雨津" }
  ],
  skipped: []
};
const QUERY_RESULT = {
  scope: "burgs" as const,
  total: 1,
  offset: 0,
  limit: 50,
  burgs: [DETAIL_A]
};

interface HttpOptions {
  headers?: OutgoingHttpHeaders;
  method?: string;
  body?: object;
  payload?: string | string[];
}

interface HttpResponse {
  status: number;
  headers: OutgoingHttpHeaders;
  body: unknown;
}

async function fixture(t: TestContext) {
  const bridge = createBridge(SECRET);
  const server = createServer((req, res) => bridge(req, res, () => res.writeHead(418).end("{}")));
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(
    () =>
      new Promise<void>(resolve => {
        server.close(() => resolve());
        server.closeAllConnections();
      })
  );
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;
  const agentHeaders = { authorization: `Bearer ${SECRET}`, "x-fmg-client": CLIENT_A };
  const pageHeaders = { origin, "x-fmg-page": "1" };

  function send(path: string, options: HttpOptions = {}) {
    const { method = "POST", body = {}, payload = JSON.stringify(body) } = options;
    return new Promise<HttpResponse>((resolve, reject) => {
      const headers = { "content-type": "application/json", ...options.headers };
      const req = request({ hostname: "127.0.0.1", port, path, method, headers, agent: false }, res => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", chunk => {
          text += chunk;
        });
        res.once("error", reject);
        res.once("end", () => {
          try {
            const body: unknown = JSON.parse(text);
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body });
          } catch (error) {
            reject(error);
          }
        });
      });
      req.setTimeout(6_000, () => req.destroy(new Error(`Timed out: ${path}`)));
      req.once("error", reject);
      if (Array.isArray(payload)) {
        for (const chunk of payload) req.write(chunk);
        req.end();
      } else {
        req.end(payload);
      }
    });
  }

  function agent(route: string, body?: object, clientId = CLIENT_A) {
    return send(`/__fmg_mcp/agent/${route}`, { body, headers: { ...agentHeaders, "x-fmg-client": clientId } });
  }

  function page(route: string, body?: object, token?: string, customHeaders?: OutgoingHttpHeaders) {
    const base = token === undefined ? pageHeaders : { ...pageHeaders, authorization: `Bearer ${token}` };
    return send(`/__fmg_mcp/page/${route}`, { body, headers: { ...base, ...customHeaders } });
  }

  async function code(clientId = CLIENT_A) {
    const response = await agent("context", {}, clientId);
    assert.equal(response.status, 409);
    const { body } = response;
    assert(body && typeof body === "object" && "pairingCode" in body && typeof body.pairingCode === "string");
    assert.deepEqual(body, { error: "NOT_PAIRED", pairingCode: body.pairingCode });
    assert.match(body.pairingCode, /^[0-9A-F]{8}$/);
    return body.pairingCode;
  }

  async function pair(clientId = CLIENT_A, allowProposals = false, allowNotes = false) {
    const pairingCode = await code(clientId);
    const response = await page("pair", {
      code: pairingCode,
      ...(allowProposals ? { allowProposals } : {}),
      ...(allowNotes ? { allowNotes } : {})
    });
    assert.equal(response.status, 200);
    const { body: paired } = response;
    assert(paired && typeof paired === "object" && "token" in paired && typeof paired.token === "string");
    assert("sessionId" in paired && typeof paired.sessionId === "string");
    assert.deepEqual(paired, { token: paired.token, sessionId: paired.sessionId, allowProposals, allowNotes });
    return { token: paired.token, sessionId: paired.sessionId, pairingCode };
  }

  async function poll(token: string, command?: object) {
    const response = await page("poll", {}, token);
    assert.equal(response.status, 200);
    const { body } = response;
    assert(body && typeof body === "object" && "requestId" in body && typeof body.requestId === "string");
    assert.deepEqual(body, command ? { requestId: body.requestId, command } : { requestId: body.requestId });
    return body.requestId;
  }

  return { port, origin, send, agentHeaders, pageHeaders, agent, page, code, pair, poll };
}

function expectReply(response: HttpResponse, status: number, body: object) {
  assert.equal(response.status, status);
  assert.equal(response.headers["content-type"], "application/json; charset=utf-8");
  assert.equal(response.headers["cache-control"], "no-store");
  assert.deepEqual(response.body, body);
}

function snapshot(activeBurg: typeof BURG_A | null, busy = false) {
  return {
    mapName: MAP_NAME,
    seed: "321",
    busy,
    viewOnly: false,
    counts: { states: 2, provinces: 4, cultures: 3, burgs: 12, rivers: 5 },
    activeBurg,
    selectedBurgs: activeBurg ? [activeBurg] : [],
    lexicons: [LEXICON]
  };
}

test("agent context and structured queries relay fresh snapshots and results", async t => {
  const { agent, page, pair, poll } = await fixture(t);
  const { token, sessionId, pairingCode } = await pair();
  expectReply(await page("pair", { code: pairingCode }), 403, { error: "INVALID_PAIRING_CODE" });

  const context = agent("context");
  const contextId = await poll(token);
  expectReply(await page("reply", { requestId: contextId, snapshot: snapshot(BURG_A, true) }, token), 200, {});
  expectReply(await context, 200, {
    sessionId,
    ...snapshot(BURG_A, true),
    capabilities: ["read"]
  });

  const query = agent("query", { sessionId, scope: "burgs", stateId: "state:1", portOnly: true });
  const queryId = await poll(token, { kind: "query", scope: "burgs", stateId: "state:1", portOnly: true });
  assert.notEqual(queryId, contextId);
  expectReply(await page("reply", { requestId: queryId, result: QUERY_RESULT }, token), 200, {});
  expectReply(await query, 200, QUERY_RESULT);
  expectReply(await page("reply", { requestId: queryId, result: QUERY_RESULT }, token), 404, {
    error: "UNKNOWN_REQUEST"
  });
});

test("proposal permission can be toggled live on the page without disconnecting", async t => {
  const { agent, page, pair, poll } = await fixture(t);
  const { token, sessionId } = await pair();

  expectReply(await agent("propose", { sessionId, ...PROPOSE }), 403, { error: "FORBIDDEN" });
  expectReply(await agent("query", { sessionId, scope: "notes" }), 403, { error: "FORBIDDEN" });
  expectReply(await page("permissions", {}, token), 400, { error: "INVALID_BODY" });
  expectReply(await page("permissions", { allowProposals: "yes" as unknown as boolean }, token), 400, {
    error: "INVALID_BODY"
  });
  expectReply(await page("permissions", { allowProposals: true }, token), 200, {
    allowProposals: true,
    allowNotes: false
  });
  expectReply(
    await agent("propose", {
      sessionId,
      requestId: "req-note-denied",
      operations: [{ kind: "set_note", id: "burg:1", html: "<p>Secret</p>" }]
    }),
    403,
    { error: "FORBIDDEN" }
  );
  expectReply(
    await agent("propose", {
      sessionId,
      requestId: "req-marker-note-denied",
      operations: [{ kind: "place_marker", cell: 3, type: "lighthouse", note: "<p>Hidden HTML</p>" }]
    }),
    403,
    { error: "FORBIDDEN" }
  );

  const context = agent("context");
  const contextId = await poll(token);
  expectReply(await page("reply", { requestId: contextId, snapshot: snapshot(BURG_A) }, token), 200, {});
  expectReply(await context, 200, {
    sessionId,
    ...snapshot(BURG_A),
    capabilities: ["read", "propose"]
  });

  const propose = agent("propose", { sessionId, ...PROPOSE });
  const proposeId = await poll(token, { kind: "propose", ...PROPOSE });
  expectReply(await page("reply", { requestId: proposeId, result: PROPOSAL }, token), 200, {});
  expectReply(await propose, 200, PROPOSAL);

  // Enabling allowNotes unlocks notes queries and set_note proposals and reports "notes" capability.
  expectReply(await page("permissions", { allowNotes: true }, token), 200, {
    allowProposals: true,
    allowNotes: true
  });
  const noteContext = agent("context");
  const noteContextId = await poll(token);
  expectReply(await page("reply", { requestId: noteContextId, snapshot: snapshot(BURG_A) }, token), 200, {});
  expectReply(await noteContext, 200, {
    sessionId,
    ...snapshot(BURG_A),
    capabilities: ["read", "propose", "notes"]
  });
  const notesQuery = agent("query", { sessionId, scope: "notes", entityType: "burg" });
  const notesQueryId = await poll(token, { kind: "query", scope: "notes", entityType: "burg" });
  const notesResult = {
    scope: "notes",
    total: 1,
    offset: 0,
    limit: 10,
    notes: [{ id: "burg:1", entityType: "burg", name: "Alder", html: "<p>Harbor log</p>" }]
  };
  expectReply(await page("reply", { requestId: notesQueryId, result: notesResult }, token), 200, {});
  expectReply(await notesQuery, 200, notesResult);

  const notePropose = agent("propose", {
    sessionId,
    requestId: "req-note-ok",
    operations: [{ kind: "set_note", id: "burg:1", html: "<p>Updated</p>" }]
  });
  const noteProposeId = await poll(token, {
    kind: "propose",
    requestId: "req-note-ok",
    operations: [{ kind: "set_note", id: "burg:1", html: "<p>Updated</p>" }]
  });
  const noteProposal = {
    proposalId: "proposal-2",
    summary: "Update entity notes",
    status: "pending",
    changes: [{ id: "burg:1", name: "Alder", field: "note", before: "<p>Harbor log</p>", after: "<p>Updated</p>" }],
    skipped: []
  };
  expectReply(await page("reply", { requestId: noteProposeId, result: noteProposal }, token), 200, {});
  expectReply(await notePropose, 200, noteProposal);

  // Toggling proposals back off blocks new proposals while still allowing status checks on existing ones.
  expectReply(await page("permissions", { allowProposals: false }, token), 200, {
    allowProposals: false,
    allowNotes: true
  });
  expectReply(await agent("propose", { sessionId, ...PROPOSE, requestId: "req-2" }), 403, { error: "FORBIDDEN" });

  const status = agent("status", { sessionId, proposalId: PROPOSAL.proposalId });
  const statusId = await poll(token, { kind: "status", proposalId: PROPOSAL.proposalId });
  expectReply(await page("reply", { requestId: statusId, result: { ...PROPOSAL, status: "applied" } }, token), 200, {});
  expectReply(await status, 200, { ...PROPOSAL, status: "applied" });
});

test("same-named maps isolate tokens, session IDs and crossed replies between two agents", async t => {
  const { agent, page, pair, poll } = await fixture(t);
  const a = await pair(CLIENT_A);
  const b = await pair(CLIENT_B);
  assert.notEqual(a.token, b.token);
  assert.notEqual(a.sessionId, b.sessionId);
  expectReply(await agent("query", { sessionId: b.sessionId }, CLIENT_A), 403, { error: "INVALID_SESSION" });
  expectReply(await agent("query", { sessionId: a.sessionId }, CLIENT_B), 403, { error: "INVALID_SESSION" });
  expectReply(await page("poll", {}, SECRET), 401, { error: "UNAUTHORIZED" });

  const queryA = agent("query", { sessionId: a.sessionId }, CLIENT_A);
  const queryB = agent("query", { sessionId: b.sessionId }, CLIENT_B);
  const [idA, idB] = await Promise.all([poll(a.token, { kind: "query" }), poll(b.token, { kind: "query" })]);
  assert.notEqual(idA, idB);
  expectReply(await page("reply", { requestId: idA, result: QUERY_RESULT }, b.token), 404, {
    error: "UNKNOWN_REQUEST"
  });
  expectReply(await page("reply", { requestId: idA, result: QUERY_RESULT }, a.token), 200, {});
  const resultB = { ...QUERY_RESULT, burgs: [{ ...DETAIL_A, ...BURG_B }] };
  expectReply(await page("reply", { requestId: idB, result: resultB }, b.token), 200, {});
  expectReply(await queryA, 200, QUERY_RESULT);
  expectReply(await queryB, 200, resultB);
});

test("revoke settles pending work, invalidates old credentials and allows localhost page origin", async t => {
  const { port, agent, page, code, pair, poll } = await fixture(t);
  const localhostCode = await code(CLIENT_B);
  const localhostPair = await page("pair", { code: localhostCode }, undefined, {
    host: `localhost:${port}`,
    origin: `http://localhost:${port}`
  });
  assert.equal(localhostPair.status, 200);

  const { token, sessionId } = await pair();
  const query = agent("query", { sessionId });
  const requestId = await poll(token, { kind: "query" });
  expectReply(await page("revoke", {}, token), 200, {});
  expectReply(await query, 403, { error: "INVALID_SESSION" });
  expectReply(await page("reply", { requestId, result: QUERY_RESULT }, token), 401, { error: "UNAUTHORIZED" });
  expectReply(await page("poll", {}, token), 401, { error: "UNAUTHORIZED" });
  expectReply(await agent("query", { sessionId }), 403, { error: "INVALID_SESSION" });
});

test("pairing rate-limits brute force and sessions survive background tab pauses up to 15 minutes", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const { agent, page, code, pair, poll } = await fixture(t);
  const pairingCode = await code();
  for (let i = 0; i < 8; i++)
    expectReply(await page("pair", { code: "not-a-code" }), 403, { error: "INVALID_PAIRING_CODE" });
  expectReply(await page("pair", { code: pairingCode }), 429, { error: "PAIRING_RATE_LIMITED" });
  t.mock.timers.tick(5 * 60_000 + 1);

  const { token, sessionId } = await pair();
  // Still alive after 2 minutes of background tab throttling:
  t.mock.timers.tick(2 * 60_000);
  const query = agent("query", { sessionId });
  const reqId = await poll(token, { kind: "query" });
  expectReply(await page("reply", { requestId: reqId, result: QUERY_RESULT }, token), 200, {});
  expectReply(await query, 200, QUERY_RESULT);

  // Expires after 15 minutes of complete inactivity:
  t.mock.timers.tick(15 * 60_000 + 1);
  expectReply(await page("poll", {}, token), 401, { error: "UNAUTHORIZED" });
  expectReply(await agent("query", { sessionId }), 403, { error: "INVALID_SESSION" });
});

test("broker enforces loopback host, same-origin page headers, POST JSON, and bounded bodies", async t => {
  const { origin, send, agentHeaders, pageHeaders } = await fixture(t);
  const agentUrl = "/__fmg_mcp/agent/context";
  const pageUrl = "/__fmg_mcp/page/pair";
  assert.equal((await send("/unrelated")).status, 418);
  expectReply(await send(agentUrl, { headers: { ...agentHeaders, host: "localhost:3000" } }), 403, {
    error: "INVALID_HOST"
  });
  expectReply(await send(agentUrl, { headers: { ...agentHeaders, origin } }), 403, { error: "INVALID_ORIGIN" });
  expectReply(await send(agentUrl, { headers: { ...agentHeaders, authorization: "Bearer wrong" } }), 401, {
    error: "UNAUTHORIZED"
  });
  expectReply(await send(agentUrl, { headers: { ...agentHeaders, "x-fmg-client": "not-a-uuid" } }), 400, {
    error: "INVALID_CLIENT"
  });
  expectReply(await send(pageUrl, { headers: { "x-fmg-page": "1" } }), 403, { error: "INVALID_ORIGIN" });
  expectReply(await send(pageUrl, { headers: { ...pageHeaders, origin: `${origin}/` } }), 403, {
    error: "INVALID_ORIGIN"
  });
  // Mismatched Host (127.0.0.1) vs Origin (localhost) is rejected:
  expectReply(
    await send(pageUrl, { headers: { ...pageHeaders, origin: origin.replace("127.0.0.1", "localhost") } }),
    403,
    { error: "INVALID_ORIGIN" }
  );
  expectReply(await send(pageUrl, { headers: { origin } }), 403, { error: "INVALID_PAGE_HEADER" });
  const preflight = await send(pageUrl, {
    method: "OPTIONS",
    payload: "",
    headers: { ...pageHeaders, origin: "http://other.test" }
  });
  expectReply(preflight, 405, { error: "METHOD_NOT_ALLOWED" });
  assert.equal(preflight.headers.allow, "POST");
  assert(!Object.keys(preflight.headers).some(name => name.startsWith("access-control-")));
  expectReply(await send(agentUrl, { headers: { ...agentHeaders, "content-type": "text/plain" } }), 415, {
    error: "UNSUPPORTED_MEDIA_TYPE"
  });
  expectReply(await send(agentUrl, { headers: agentHeaders, payload: "not JSON" }), 400, { error: "INVALID_JSON" });
  expectReply(await send(agentUrl, { headers: agentHeaders, payload: "[]" }), 400, { error: "INVALID_JSON" });
});
