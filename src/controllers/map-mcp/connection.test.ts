// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Dialog } from "@/ui/dialog/dialog";
import { MapMcpConnection } from "./connection";
import { initMapMcp } from "./panel";

const fetchPage = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
const json = (value: unknown, status = 200) => Response.json(value, { status });
const pairResponse = { token: "page-token", sessionId: "session-id", allowProposals: false };

function pending() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => {
    resolve = done;
  });
  return { promise, resolve };
}
const event = (type: string, target: EventTarget = window) => target.dispatchEvent(new Event(type));
const get = <T extends HTMLElement>(id: string) => document.querySelector<T>(`#${id}`)!;
const call = (index: number) => fetchPage.mock.calls[index];
const postBody = (index: number) => JSON.parse(String(call(index)[1].body));
const burg = { i: 1, name: "First Burg", population: 2.345, removed: false, x: 12, y: 34, cell: 5, notes: "private" };

function openEditor() {
  Dialog.destroy("burgEditor");
  const editor = document.createElement("div");
  editor.id = "burgEditor";
  editor.dataset.burgId = "1";
  editor.innerHTML = '<input id="burgName" value="stale input"><input id="burgPopulation" value="999">';
  get("dialogs").append(editor);
  Dialog.open(editor.id);
  return editor;
}

beforeEach(() => {
  document.body.innerHTML = '<div id="sticked"></div><div id="dialogs"></div>';
  fetchPage.mockReset();
  vi.stubGlobal("fetch", fetchPage);
  vi.stubGlobal("options", structuredClone(options));
  vi.stubGlobal("pack", { cells: {}, burgs: [null, { ...burg }] });
  options.map.lore.name = "Test World";
  options.map.seed = "777";
  options.map.units.population = { scale: 100, urbanization: { rate: 1.5, density: 10 } };
});

afterEach(() => {
  Dialog.destroy("burgEditor");
  Dialog.destroy("mapMcpPanel");
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("uses plaintext pairing input, posts same-origin requests, and supports live permission toggling", async () => {
  const poll = pending();
  fetchPage.mockResolvedValueOnce(json(pairResponse)).mockReturnValueOnce(poll.promise);
  initMapMcp();
  get("mapMcpToggle").click();
  const input = get<HTMLInputElement>("mapMcpCode");
  expect(input.type).toBe("text");
  expect(input.form?.hidden).toBe(true);

  event("map:changing");
  event("map:generated");
  event("map:change-ended");
  expect(input.form?.hidden).toBe(false);

  input.value = "abcdef12";
  event("submit", input.form!);
  expect(input.value).toBe("");
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(2));
  expect(call(0)[0]).toBe("/__fmg_mcp/page/pair");
  expect(postBody(0)).toEqual({ code: "ABCDEF12" });
  expect(call(1)[0]).toBe("/__fmg_mcp/page/poll");

  // Toggle proposal permission live without disconnecting:
  fetchPage.mockResolvedValueOnce(json({ allowProposals: true }));
  const consent = get<HTMLInputElement>("mapMcpAllowProposals");
  expect(consent.checked).toBe(false);
  consent.click();
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(3));
  expect(call(2)[0]).toBe("/__fmg_mcp/page/permissions");
  expect(postBody(2)).toEqual({ allowProposals: true });
  await vi.waitFor(() => expect(get("mapMcpPanel").textContent).toContain("can submit change proposals"));

  fetchPage.mockResolvedValueOnce(json({}));
  event("pagehide");
  expect(call(1)[1].signal?.aborted).toBe(true);
  expect(call(3)[0]).toBe("/__fmg_mcp/page/revoke");
  poll.resolve(json({ requestId: "too-late" }));
});

it("replies to context snapshots and structured queries while hiding activeBurg when editor is hidden or busy", async () => {
  const events = new EventTarget();
  const connection = new MapMcpConnection(events, () => {});
  event("map:generated", events);
  const editor = openEditor();
  const frame = editor.closest<HTMLElement>(".dialog-window")!;
  const polls = [pending(), pending(), pending(), pending()];
  fetchPage.mockResolvedValueOnce(json(pairResponse));
  for (const request of polls.slice(0, -1))
    fetchPage.mockReturnValueOnce(request.promise).mockResolvedValueOnce(json({}));
  fetchPage.mockReturnValueOnce(polls.at(-1)!.promise);
  await connection.pair("ABCDEF12");

  // 1. Open editor appears in snapshot activeBurg (without leaking private notes):
  polls[0].resolve(json({ requestId: "req-0" }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));
  expect(postBody(2).snapshot.activeBurg).toEqual({
    id: "burg:1",
    name: "First Burg",
    population: 352,
    stateId: "state:0",
    stateName: "",
    cultureId: "culture:0",
    cultureName: "",
    capital: false,
    port: false,
    locked: false
  });
  expect(JSON.stringify(postBody(2))).not.toContain("private");

  // 2. Structured query returns detailed burg info:
  polls[1].resolve(json({ requestId: "req-1", command: { kind: "query", scope: "selection" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(6));
  expect(postBody(4).result).toMatchObject({
    scope: "selection",
    total: 1,
    burgs: [expect.objectContaining({ id: "burg:1", name: "First Burg", population: 352, x: 12, y: 34, cell: 5 })]
  });

  // 3. Minimized editor clears activeBurg:
  frame.classList.add("dialog-minimized");
  polls[2].resolve(json({ requestId: "req-2" }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(8));
  expect(postBody(6).snapshot.activeBurg).toBeNull();
});

it("refreshes on same-map partial burg rebuilds without locking unavailable, updates UI on status, and survives reply 404", async () => {
  const events = new EventTarget();
  const onChange = vi.fn();
  const connection = new MapMcpConnection(events, onChange);
  event("map:generated", events);
  expect(connection.status).toBe("disconnected");

  // Same-map partial rebuild (e.g. Burgs.regenerate) replaces pack.burgs without firing map:generated:
  pack.burgs = [null as never, { ...burg, name: "Rebuilt Burg" }];
  expect(connection.status).toBe("disconnected");

  const polls = [pending(), pending(), pending(), pending(), pending()];
  fetchPage
    .mockResolvedValueOnce(json({ ...pairResponse, allowProposals: true }))
    .mockReturnValueOnce(polls[0].promise)
    .mockResolvedValueOnce(json({})) // reply to propose
    .mockReturnValueOnce(polls[1].promise)
    .mockResolvedValueOnce(json({})) // reply to status
    .mockReturnValueOnce(polls[2].promise)
    .mockResolvedValueOnce(json({ error: "UNKNOWN_REQUEST" }, 404)) // late reply 404 should NOT kill session
    .mockReturnValueOnce(polls[3].promise)
    .mockResolvedValueOnce(json({})) // reply to query after second partial rebuild
    .mockReturnValueOnce(polls[4].promise);

  await connection.pair("ABCDEF12", true);
  expect(connection.status).toBe("paired");

  // 1. Propose a population edit:
  polls[0].resolve(
    json({
      requestId: "req-propose",
      command: {
        kind: "propose",
        requestId: "p-1",
        operations: [{ kind: "set_burg_population", id: "burg:1", people: 5000 }]
      }
    })
  );
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));
  expect(postBody(2).result.status).toBe("pending");
  const changesBeforeStatus = onChange.mock.calls.length;

  // 2. Manual edit makes proposal stale; status query MUST notify UI via onChange:
  pack.burgs[1].population = 9;
  polls[1].resolve(
    json({
      requestId: "req-status",
      command: { kind: "status", proposalId: "proposal-1" }
    })
  );
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(6));
  expect(postBody(4).result.status).toBe("stale");
  expect(onChange.mock.calls.length).toBeGreaterThan(changesBeforeStatus);

  // 3. A 404 UNKNOWN_REQUEST on reply keeps the session paired instead of tearing it down:
  polls[2].resolve(json({ requestId: "req-late", command: { kind: "query", scope: "burgs" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(8));
  expect(connection.status).toBe("paired");

  // 4. Another partial pack.burgs rebuild while paired serves the new burgs seamlessly:
  pack.burgs = [null as never, { ...burg, name: "Second Rebuild" }];
  polls[3].resolve(json({ requestId: "req-after-rebuild", command: { kind: "query", scope: "burgs" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(10));
  expect(postBody(8).result.burgs[0].name).toBe("Second Rebuild");
  expect(connection.status).toBe("paired");

  // 5. Replacing options.map itself (different map) still invalidates and revokes:
  fetchPage.mockResolvedValueOnce(json({}));
  options.map = structuredClone(options.map);
  polls[4].resolve(json({}));
  await vi.waitFor(() => expect(connection.status).toBe("unavailable"));
});

it("gates notes queries and set_note proposals behind opt-in allowNotes with live toggling", async () => {
  const events = new EventTarget();
  const connection = new MapMcpConnection(events, () => {});
  event("map:generated", events);
  pack.burgs[1].note = "<p>Secret tunnel</p>";

  const polls = [pending(), pending(), pending(), pending(), pending()];
  fetchPage
    .mockResolvedValueOnce(json({ ...pairResponse, allowProposals: true, allowNotes: false }))
    .mockReturnValueOnce(polls[0].promise)
    .mockResolvedValueOnce(json({})) // reply 1: notes query forbidden
    .mockReturnValueOnce(polls[1].promise)
    .mockResolvedValueOnce(json({})) // reply 2: set_note forbidden
    .mockReturnValueOnce(polls[2].promise)
    .mockResolvedValueOnce(json({ allowProposals: true, allowNotes: true })) // page/permissions
    .mockResolvedValueOnce(json({})) // reply 3: notes query allowed
    .mockReturnValueOnce(polls[3].promise)
    .mockResolvedValueOnce(json({})) // reply 4: set_note allowed
    .mockReturnValueOnce(polls[4].promise);

  await connection.pair("ABCDEF12", true, false);
  expect(connection.allowsNotes).toBe(false);

  polls[0].resolve(json({ requestId: "r-1", command: { kind: "query", scope: "notes" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));
  expect(postBody(2).result).toEqual({ error: "FORBIDDEN" });

  polls[1].resolve(
    json({
      requestId: "r-2",
      command: {
        kind: "propose",
        requestId: "n-denied",
        operations: [{ kind: "set_note", id: "burg:1", html: "<p>Overwrite</p>" }]
      }
    })
  );
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(6));
  expect(postBody(4).result).toEqual({ error: "FORBIDDEN" });

  expect(await connection.setAllowNotes(true)).toBe(true);
  expect(connection.allowsNotes).toBe(true);

  polls[2].resolve(json({ requestId: "r-3", command: { kind: "query", scope: "notes" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(9));
  expect(postBody(7).result).toMatchObject({
    scope: "notes",
    total: 1,
    notes: [{ id: "burg:1", entityType: "burg", name: "First Burg", html: "<p>Secret tunnel</p>" }]
  });

  polls[3].resolve(
    json({
      requestId: "r-4",
      command: {
        kind: "propose",
        requestId: "n-allowed",
        operations: [{ kind: "set_note", id: "burg:1", html: "<p>Public lore</p>" }]
      }
    })
  );
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(11));
  expect(postBody(9).result).toMatchObject({ status: "pending", changes: [{ id: "burg:1", field: "note" }] });
});

it("refreshes reassigned non-burg arrays (such as pack.markers) without disconnecting or clearing burg selection", async () => {
  const events = new EventTarget();
  const connection = new MapMcpConnection(events, () => {});
  pack.markers = [{ i: 0, type: "ruins", icon: "🏛️", x: 10, y: 10, cell: 1, name: "Old Keep" }];
  event("map:generated", events);
  openEditor();
  connection.addOpenBurg();
  expect(connection.selectedBurgs).toHaveLength(1);

  const polls = [pending(), pending(), pending()];
  fetchPage
    .mockResolvedValueOnce(json({ ...pairResponse, allowProposals: true, allowNotes: false }))
    .mockReturnValueOnce(polls[0].promise)
    .mockResolvedValueOnce(json({})) // reply 1: place_marker with note forbidden when allowNotes=false
    .mockReturnValueOnce(polls[1].promise)
    .mockResolvedValueOnce(json({})) // reply 2: markers query after pack.markers reassigned
    .mockReturnValueOnce(polls[2].promise);

  await connection.pair("ABCDEF12", true, false);

  polls[0].resolve(
    json({
      requestId: "r-marker-note",
      command: {
        kind: "propose",
        requestId: "pm-1",
        operations: [{ kind: "place_marker", cell: 1, type: "lighthouse", note: "<p>Blocked</p>" }]
      }
    })
  );
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));
  expect(postBody(2).result).toEqual({ error: "FORBIDDEN" });

  // Simulate UI Markers.remove() reassigning pack.markers while pack.burgs/cells stay untouched:
  pack.markers = [{ i: 1, type: "volcanoes", icon: "🌋", x: 30, y: 40, cell: 1, name: "Mount Ash" }];
  polls[1].resolve(json({ requestId: "r-markers", command: { kind: "query", scope: "markers" } }));
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(6));
  expect(postBody(4).result).toMatchObject({
    scope: "markers",
    total: 1,
    markers: [expect.objectContaining({ id: "marker:1", name: "Mount Ash" })]
  });
  expect(connection.status).toBe("paired");
  expect(connection.selectedBurgs).toHaveLength(1);
});
