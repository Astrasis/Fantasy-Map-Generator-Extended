// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { mapHistory, registerMap } from "@/model/map-history";
import { burgNameOrigin } from "@/model/political/burg-name-origin";
import { type Burg, Burgs } from "@/model/political/burgs-generator";
import { generateMap, living } from "@/model/real-map.testing";
import { MapText } from "@/model/text-resources/resources";
import { Layers } from "@/renderers/layers";
import { Load } from "@/services/io/load";
import { Save } from "@/services/io/save";
import { isProposalResult, isQueryResult } from "@/utils/map-mcp-protocol";
import { rn } from "@/utils/number-utils";
import { McpProposals } from "./proposals";
import { executeQuery, readWorld } from "./snapshot";

vi.mock("@/controllers", () => ({
  Controllers: { StylePresetsEditor: { init: vi.fn(), ensureGroupStyles: vi.fn() } }
}));
vi.mock("@/services/fonts", async importOriginal => ({
  ...(await importOriginal<typeof import("@/services/fonts")>()),
  declareFont: vi.fn()
}));
vi.mock("@/ui/app-commands", () => ({ App: { syncOptionInputs: vi.fn(), applyURLLayers: vi.fn() } }));
vi.mock("@/ui/dialog/dialog-helpers", () => ({ refreshEditors: vi.fn() }));
vi.mock("@/ui/map/canvas", () => ({ fitMapToScreen: vi.fn() }));
vi.mock("@/ui/map/viewbox-events", () => ({ applyDefaultViewboxEvents: vi.fn() }));
vi.mock("@/ui/map/zoom", () => ({ invokeActiveZooming: vi.fn(), resetZoom: vi.fn() }));

const BURGS_RECORD = 15;
const STYLES = ["zh.classical.burg", "zh.frontier.burg", "zh.jiangnan.burg", "zh.woodland.burg", "en.legacy"];

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
  mapHistory.length = 0;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function loadMap(data: string): Promise<void> {
  const historySize = mapHistory.length;
  const ended = new Promise<void>(resolve => {
    window.addEventListener("map:change-ended", () => resolve(), { once: true });
  });
  Load.uploadMap(new File([data], "mcp-scenario.map", { type: "text/plain" }));
  await ended;
  expect(document.querySelector("#errorBox")?.textContent).toBeUndefined();
  expect(mapHistory).toHaveLength(historySize + 1);
}

it("queries real maps, applies/undoes mixed proposals, round-trips .map saves, and renames reloaded maps", async () => {
  vi.stubGlobal("CSS", { escape: (id: string) => id });
  const html = readFileSync("src/index.html", "utf8");
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  Layers.init();
  vi.spyOn(Layers, "draw").mockImplementation(() => {});

  await generateMap({ seed: "mcp-unified-scenario" });
  registerMap();

  const proposals = new McpProposals();
  const session = "scenario-session";
  const world = readWorld()!;

  // 1. Structured overview query returns states, cultures, and all lexicons (including legacy):
  const overview = executeQuery(
    world,
    { kind: "query", scope: "overview" },
    [],
    id => proposals.resolveSelection(session, id),
    ids => proposals.freezeSelection(session, world, ids)
  );
  if ("error" in overview || overview.scope !== "overview") throw new Error("Expected overview");
  expect(overview.states.length).toBeGreaterThan(0);
  expect(overview.lexicons.map(item => item.id)).toEqual(expect.arrayContaining(STYLES));

  const unlocked = living(pack.burgs).filter(burg => !burg.lock && burg.population !== undefined);
  const [targetPop, styleA, styleB, manual] = unlocked;
  Burgs.rename(manual.i, "手写关城");

  const frozen = proposals.freezeSelection(session, world, [styleA.i, styleB.i, manual.i]);
  expect(frozen).toBe("selection-1");

  const originalMapData = Save.prepareMapData();
  const countersBefore = { ...MapText.settings.nameCounters };

  // 2. Test every built-in Chinese style + legacy lexicon on the frozen selection without mutating counters:
  for (const lexiconId of STYLES) {
    const res = proposals.handle(
      session,
      {
        kind: "propose",
        requestId: `style-${lexiconId.replaceAll(".", "_")}`,
        operations: [{ kind: "rename_burgs_by_style", lexiconId, selectionId: "selection-1" }]
      },
      []
    );
    if ("error" in res) throw new Error(res.error);
    expect(res.status).toBe("pending");
    expect(res.changes).toHaveLength(2);
    expect(res.skipped).toEqual([
      { id: `burg:${manual.i}`, name: "手写关城", op: "rename_burgs_by_style", reason: "manual" }
    ]);
    if (lexiconId.startsWith("zh.")) {
      for (const item of res.changes) expect(String(item.after)).toMatch(/\p{Script=Han}/u);
    }
    expect(Save.prepareMapData()).toBe(originalMapData);
    expect(proposals.act(res.proposalId, "apply")).toMatchObject({ status: "applied" });
    expect(proposals.act(res.proposalId, "undo")).toMatchObject({ status: "undone" });
    expect(Save.prepareMapData()).toBe(originalMapData);
  }
  expect(MapText.settings.nameCounters).toEqual(countersBefore);

  // 3. Apply a mixed proposal (custom Agent name + population), save to .map, and reload:
  const popUnits = options.map.units.population;
  const targetPeople = 18_000;
  const expectedRawPop = rn(targetPeople / popUnits.scale / popUnits.urbanization.rate, 4);

  const mixed = proposals.handle(
    session,
    {
      kind: "propose",
      requestId: "mixed-save",
      summary: "Rename and grow burg",
      operations: [
        { kind: "rename_burg", id: `burg:${targetPop.i}`, name: "星澜港" },
        { kind: "set_burg_population", id: `burg:${targetPop.i}`, people: targetPeople }
      ]
    },
    []
  );
  if ("error" in mixed) throw new Error(mixed.error);
  expect(proposals.act(mixed.proposalId, "apply")).toMatchObject({ status: "applied" });

  const savedData = Save.prepareMapData();
  expect(savedData).not.toContain(session);
  expect(savedData).not.toContain(mixed.proposalId);
  const savedBurgs: Burg[] = JSON.parse(savedData.split("\r\n")[BURGS_RECORD]);
  expect(savedBurgs[targetPop.i]).toMatchObject({ name: "星澜港", population: expectedRawPop });

  await loadMap(savedData);
  proposals.reset();

  // After reloading .map, all burgs have "unknown" origin — AND batch style rename now WORKS instead of deadlocking!
  expect(burgNameOrigin(pack.burgs[styleA.i])).toBe("unknown");
  const postLoadProposals = new McpProposals();
  const postLoadDraft = postLoadProposals.handle(
    "post-load-session",
    {
      kind: "propose",
      requestId: "rename-reloaded",
      operations: [
        { kind: "rename_burgs_by_style", lexiconId: "zh.jiangnan.burg", ids: [`burg:${styleA.i}`, `burg:${styleB.i}`] }
      ]
    },
    []
  );
  if ("error" in postLoadDraft) throw new Error(postLoadDraft.error);
  expect(postLoadDraft.status).toBe("pending");
  expect(postLoadDraft.changes).toHaveLength(2);
  expect(postLoadProposals.act(postLoadDraft.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.burgs[styleA.i].name).toBe(postLoadDraft.changes[0].after);
}, 40000);

it("runs M3-A multi-entity naming/lore and M3-B port candidate search, move/add burg, and marker placement on a real map", async () => {
  vi.stubGlobal("CSS", { escape: (id: string) => id });
  const html = readFileSync("src/index.html", "utf8");
  document.body.innerHTML = new DOMParser().parseFromString(html, "text/html").body.innerHTML;
  Layers.init();
  vi.spyOn(Layers, "draw").mockImplementation(() => {});

  await generateMap({ seed: "mcp-unified-scenario" });
  registerMap();

  const proposals = new McpProposals();
  const session = "m3-session";
  const world = readWorld()!;

  const runQ = (cmd: Parameters<typeof executeQuery>[1], allowNotes = false) =>
    executeQuery(
      world,
      cmd,
      [],
      id => proposals.resolveSelection(session, id),
      ids => proposals.freezeSelection(session, world, ids),
      allowNotes
    );

  // 1. Find an unlocked non-capital, non-province-capital inland burg and query nearest movable port candidate cells:
  const provinceCapitals = new Set(pack.provinces.filter(p => p && !p.removed).map(p => p.burg));
  const inland = living(pack.burgs).find(
    burg => !burg.lock && !burg.capital && !burg.port && !provinceCapitals.has(burg.i)
  );
  expect(inland).toBeDefined();
  const portSearch = runQ({
    kind: "query",
    scope: "cells",
    nearBurgId: `burg:${inland!.i}`,
    portOnly: true,
    freeOfBurg: true,
    movableOnly: true,
    limit: 5
  });
  expect(isQueryResult(portSearch)).toBe(true);
  if ("error" in portSearch || portSearch.scope !== "cells") throw new Error("Expected cells");
  expect(portSearch.cells.length).toBeGreaterThanOrEqual(2);
  const [moveTarget, addTarget] = portSearch.cells;
  expect(moveTarget.portWaterId).toMatch(/^feature:\d+$/);
  expect(moveTarget.canMoveHere).toBe(true);

  const statesQuery = runQ({ kind: "query", scope: "states", limit: 3 });
  const riversQuery = runQ({ kind: "query", scope: "rivers", limit: 3 });
  expect(isQueryResult(statesQuery) && !("error" in statesQuery) && statesQuery.scope === "states").toBe(true);
  expect(isQueryResult(riversQuery) && !("error" in riversQuery) && riversQuery.scope === "rivers").toBe(true);
  if ("error" in statesQuery || statesQuery.scope !== "states") throw new Error("Expected states");
  if ("error" in riversQuery || riversQuery.scope !== "rivers") throw new Error("Expected rivers");
  const stateId = statesQuery.states[0].id;
  const riverId = riversQuery.rivers[0].id;

  const beforeMapData = Save.prepareMapData();
  const beforeCounters = { ...MapText.settings.nameCounters };
  const initialBurgCount = pack.burgs.length;
  const initialMarkerCount = pack.markers.length;

  // 2. Propose one atomic M3-A + M3-B batch:
  const batch = proposals.handle(
    session,
    {
      kind: "propose",
      requestId: "m3-real-batch",
      summary: "Relocate inland town to port, found new port, localize state/river, update lore & place marker",
      operations: [
        { kind: "move_burg", id: `burg:${inland!.i}`, cell: moveTarget.cell, setPort: true },
        { kind: "rename_burg", id: `burg:${inland!.i}`, name: "临海新港", allowManual: true },
        { kind: "update_burg", id: `burg:${inland!.i}`, buildings: { walls: true, temple: true } },
        { kind: "add_burg", cell: addTarget.cell, name: "望潮镇", people: 6000, port: true },
        { kind: "rename_entities_by_style", entityType: "state", lexiconId: "zh.classical.state", ids: [stateId] },
        { kind: "rename_entities_by_style", entityType: "river", lexiconId: "zh.jiangnan.river", ids: [riverId] },
        {
          kind: "set_lore",
          name: "沧海九州图",
          year: 1488,
          era: "沧海纪",
          eraShort: "沧海",
          description: "海贸兴盛之世"
        },
        {
          kind: "place_marker",
          cell: addTarget.cell,
          type: "lighthouse",
          name: "望潮灯塔",
          note: "<p>守望航道</p>",
          icon: "🗼"
        }
      ]
    },
    []
  );
  expect(isProposalResult(batch)).toBe(true);
  if ("error" in batch) throw new Error(batch.error);
  expect(batch.status).toBe("pending");

  // Drafting MUST NOT touch live map data or nameCounters!
  expect(Save.prepareMapData()).toBe(beforeMapData);
  expect(MapText.settings.nameCounters).toEqual(beforeCounters);

  // 3. Apply -> verify live map mutations:
  expect(proposals.act(batch.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.burgs[inland!.i].cell).toBe(moveTarget.cell);
  expect(pack.burgs[inland!.i].port).toBeGreaterThan(0);
  expect(pack.burgs[inland!.i].name).toBe("临海新港");
  expect(pack.burgs[inland!.i].walls).toBe(1);
  expect(pack.burgs[inland!.i].temple).toBe(1);
  expect(pack.burgs).toHaveLength(initialBurgCount + 1);
  const addedBurg = pack.burgs[initialBurgCount];
  expect(addedBurg.name).toBe("望潮镇");
  expect(addedBurg.cell).toBe(addTarget.cell);
  expect(addedBurg.port).toBeGreaterThan(0);
  expect(burgNameOrigin(addedBurg)).toBe("manual");
  expect(pack.markers).toHaveLength(initialMarkerCount + 1);
  expect(pack.markers.at(-1)?.name).toBe("望潮灯塔");
  expect(options.map.lore.name).toBe("沧海九州图");
  expect(options.map.lore.calendar).toEqual({ year: 1488, era: "沧海纪", eraShort: "沧海" });

  // Verify opt-in notes query finds the newly placed marker's note:
  const notesAfter = runQ({ kind: "query", scope: "notes", query: "守望航道" }, true);
  expect(isQueryResult(notesAfter)).toBe(true);
  if ("error" in notesAfter || notesAfter.scope !== "notes") throw new Error("Expected notes");
  expect(notesAfter.notes.some(n => n.name === "望潮灯塔")).toBe(true);

  // 4. Undo MUST restore the exact byte-for-byte .map serialization!
  expect(proposals.act(batch.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(Save.prepareMapData()).toBe(beforeMapData);

  // 5. Redo -> Save -> Reload .map -> verify persistence!
  expect(proposals.act(batch.proposalId, "redo")).toMatchObject({ status: "applied" });
  const savedAfter = Save.prepareMapData();
  await loadMap(savedAfter);
  expect(pack.burgs[inland!.i]).toMatchObject({ cell: moveTarget.cell, name: "临海新港" });
  expect(pack.burgs[inland!.i].port).toBeGreaterThan(0);
  expect(pack.burgs[initialBurgCount]).toMatchObject({ cell: addTarget.cell, name: "望潮镇" });
  expect(pack.markers.some(m => m.name === "望潮灯塔" && m.note === "<p>守望航道</p>")).toBe(true);
  expect(options.map.lore.name).toBe("沧海九州图");
}, 40000);
