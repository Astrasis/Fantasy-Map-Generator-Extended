// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { burgNameOrigin, markGeneratedBurgName } from "@/model/political/burg-name-origin";
import { type Burg, Burgs } from "@/model/political/burgs-generator";
import { MapText } from "@/model/text-resources/resources";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { Layers } from "@/renderers/layers";
import { McpProposals } from "./proposals";
import { executeQuery, readWorld } from "./snapshot";

vi.mock("@/controllers", () => ({ Controllers: {} }));
vi.mock("@/ui/dialog/dialog-helpers", () => ({ refreshEditors: vi.fn() }));
vi.mock("@/ui/map/zoom", () => ({ invokeActiveZooming: vi.fn(), resetZoom: vi.fn() }));

function makeBurg(i: number, name: string, overrides: Partial<Burg> = {}): Burg {
  return {
    i,
    cell: i,
    x: i * 10,
    y: i * 15,
    name,
    population: i * 2,
    state: 1,
    culture: 1,
    capital: i === 1 ? 1 : 0,
    port: i === 2 ? 1 : 0,
    group: "town",
    type: i === 2 ? "Naval" : "Generic",
    ...overrides
  };
}

beforeEach(() => {
  vi.spyOn(Layers, "draw").mockImplementation(() => {});
  const b1 = makeBurg(1, "Alder");
  const b2 = makeBurg(2, "Harbor");
  const b3 = makeBurg(3, "Imported Old Town");
  const b4 = makeBurg(4, "Ironhold", { lock: true });
  markGeneratedBurgName(b1);
  markGeneratedBurgName(b2);
  // b3 deliberately has "unknown" origin (simulating a reloaded .map file!)

  vi.stubGlobal("pack", {
    cells: {
      i: [0, 1, 2, 3, 4],
      p: [
        [0, 0],
        [10, 15],
        [20, 30],
        [30, 45],
        [40, 60]
      ],
      burg: [0, 1, 2, 3, 4]
    },
    burgs: [0, b1, b2, b3, b4],
    states: [
      { i: 0, name: "Neutrals" },
      {
        i: 1,
        name: "Yanzhou",
        fullName: "State of Yanzhou",
        form: "Monarchy",
        culture: 1,
        capital: 1,
        burgs: 4,
        rural: 10,
        urban: 20
      }
    ],
    provinces: [0, { i: 1, name: "North", fullName: "North Province", state: 1, burg: 1 }],
    cultures: [
      { i: 0, name: "Wildlands", type: "Generic" },
      { i: 1, name: "Huaxia", type: "River" }
    ],
    rivers: [{ i: 1, name: "Clearwater" }],
    markets: []
  });
  vi.stubGlobal("options", {
    app: { mode: null },
    map: {
      seed: "42",
      viewOnly: false,
      lore: { name: "Test Realm" },
      units: { population: { scale: 1000, urbanization: { rate: 1, density: 10 } } },
      burgs: { groups: [{ name: "town", active: true, order: 1, isDefault: true }] },
      textResources: defaultTextSettings("zh-CN")
    }
  });
  MapText.install(
    resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: "custom.pack",
      name: "Custom Pack",
      language: "zh-CN",
      lexicons: [
        {
          id: "custom.small",
          name: "Small Pool",
          language: "zh-CN",
          entities: ["burg"],
          samples: ["青溪", "白石"],
          strategies: [{ kind: "sample" }]
        }
      ]
    })
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("runs structured overview, filtered burg queries, and frozen selection handles", () => {
  const proposals = new McpProposals();
  const world = readWorld()!;

  const overview = executeQuery(
    world,
    { kind: "query", scope: "overview" },
    [1, 2],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world, ids)
  );
  expect(overview).toMatchObject({
    scope: "overview",
    states: [{ id: "state:1", name: "Yanzhou", capitalId: "burg:1", burgs: 4, population: 30000 }],
    provinces: [{ id: "province:1", stateId: "state:1", capitalId: "burg:1" }],
    cultures: [
      { id: "culture:0", name: "Wildlands" },
      { id: "culture:1", name: "Huaxia", type: "River" }
    ]
  });
  if ("error" in overview || overview.scope !== "overview") throw new Error("Expected overview");
  // Legacy lexicons (like en.legacy) are included rather than blocked:
  expect(overview.lexicons.some(item => item.id === "en.legacy")).toBe(true);
  expect(overview.lexicons.some(item => item.id === "zh.jiangnan.burg")).toBe(true);

  const ports = executeQuery(
    world,
    { kind: "query", scope: "burgs", stateId: "state:1", portOnly: true, freezeSelection: true },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world, ids)
  );
  if ("error" in ports || ports.scope === "overview") throw new Error("Expected burgs result");
  expect(ports.total).toBe(1);
  expect(ports.selectionId).toBe("selection-1");
  expect(ports.burgs).toEqual([
    expect.objectContaining({ id: "burg:2", name: "Harbor", port: true, stateName: "State of Yanzhou" })
  ]);
});

it("composes population, custom Agent rename, and lexicon style rename into one atomic proposal", () => {
  const proposals = new McpProposals();
  const session = "session-1";

  // Mark burg 2 as manually named, then verify default protection vs allowManual override:
  Burgs.rename(2, "Handcrafted Port");
  expect(burgNameOrigin(pack.burgs[2])).toBe("manual");

  const draft = proposals.handle(
    session,
    {
      kind: "propose",
      requestId: "combo-1",
      summary: "Upgrade capital and localize towns",
      operations: [
        { kind: "rename_burg", id: "burg:1", name: "临安京" },
        { kind: "set_burg_population", id: "burg:1", people: 25432 },
        // Reloaded .map burg:3 ("unknown" origin) is renamed by default; manual burg:2 & locked burg:4 are skipped!
        { kind: "rename_burgs_by_style", lexiconId: "zh.jiangnan.burg", ids: ["burg:2", "burg:3", "burg:4"] }
      ]
    },
    []
  );
  if ("error" in draft) throw new Error(draft.error);

  expect(draft.status).toBe("pending");
  expect(draft.summary).toBe("Upgrade capital and localize towns");
  expect(draft.skipped).toEqual([
    { id: "burg:2", name: "Handcrafted Port", op: "rename_burgs_by_style", reason: "manual" },
    { id: "burg:4", name: "Ironhold", op: "rename_burgs_by_style", reason: "locked" }
  ]);
  expect(draft.changes).toHaveLength(3);
  expect(draft.changes[0]).toEqual({
    id: "burg:1",
    name: "Alder",
    field: "population",
    before: 2000,
    after: 25432
  });
  expect(draft.changes[1]).toEqual({
    id: "burg:1",
    name: "Alder",
    field: "name",
    before: "Alder",
    after: "临安京"
  });
  const styleNewName = String(draft.changes[2].after);
  expect(styleNewName).toMatch(/\p{Script=Han}/u);
  expect(draft.changes[2]).toEqual({
    id: "burg:3",
    name: "Imported Old Town",
    field: "name",
    before: "Imported Old Town",
    after: styleNewName
  });

  // Idempotent retry with same requestId returns identical view; different payload conflicts:
  expect(
    proposals.handle(
      session,
      {
        kind: "propose",
        requestId: "combo-1",
        summary: "Upgrade capital and localize towns",
        operations: [
          { kind: "rename_burg", id: "burg:1", name: "临安京" },
          { kind: "set_burg_population", id: "burg:1", people: 25432 },
          { kind: "rename_burgs_by_style", lexiconId: "zh.jiangnan.burg", ids: ["burg:2", "burg:3", "burg:4"] }
        ]
      },
      []
    )
  ).toEqual(draft);
  expect(
    proposals.handle(
      session,
      { kind: "propose", requestId: "combo-1", operations: [{ kind: "set_burg_population", id: "burg:1", people: 1 }] },
      []
    )
  ).toEqual({ error: "REQUEST_CONFLICT" });

  // Disconnecting the client MUST NOT invalidate pending local proposals!
  proposals.disconnect(session);
  expect(proposals.list()[0].status).toBe("pending");

  // Apply atomically updates live map and provenance:
  const applied = proposals.act(draft.proposalId, "apply");
  expect(applied).toMatchObject({ status: "applied" });
  expect(pack.burgs[1].name).toBe("临安京");
  expect(burgNameOrigin(pack.burgs[1])).toBe("manual");
  expect(pack.burgs[3].name).toBe(styleNewName);
  expect(burgNameOrigin(pack.burgs[3])).toBe("generated");
  expect(pack.burgs[2].name).toBe("Handcrafted Port");

  // Undo restores exact names, populations, and original provenance ("generated" for burg 1, "unknown" for burg 3):
  const undone = proposals.act(draft.proposalId, "undo");
  expect(undone).toMatchObject({ status: "undone" });
  expect(pack.burgs[1].name).toBe("Alder");
  expect(burgNameOrigin(pack.burgs[1])).toBe("generated");
  expect(pack.burgs[3].name).toBe("Imported Old Town");
  expect(burgNameOrigin(pack.burgs[3])).toBe("unknown");

  // Redo re-applies cleanly:
  expect(proposals.act(draft.proposalId, "redo")).toMatchObject({ status: "applied" });
  expect(pack.burgs[1].name).toBe("临安京");
});

it("supports partial exhaustion without failing earlier targets, onlyGenerated opt-in, and rounding-tolerant population", () => {
  const proposals = new McpProposals();
  // Large scale where 12,345 people rounds to 12,340 in 4-decimal raw points: should succeed instead of UNSUPPORTED_VALUE!
  options.map.units.population = { scale: 100_000, urbanization: { rate: 1, density: 10 } };
  const popDraft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "round-pop",
      operations: [{ kind: "set_burg_population", id: "burg:1", people: 12345 }]
    },
    []
  );
  if ("error" in popDraft) throw new Error(popDraft.error);
  expect(popDraft.status).toBe("pending");
  expect(popDraft.changes[0]).toMatchObject({ id: "burg:1", field: "population", after: 12350 });

  // Small lexicon with 2 samples applied to 3 unlocked burgs: 2 change, 1 skipped as "exhausted"!
  pack.burgs[4].lock = false;
  const partial = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "partial-exhaust",
      operations: [{ kind: "rename_burgs_by_style", lexiconId: "custom.small", ids: ["burg:1", "burg:3", "burg:4"] }]
    },
    []
  );
  if ("error" in partial) throw new Error(partial.error);
  expect(partial.status).toBe("pending");
  expect(partial.changes).toHaveLength(2);
  expect(partial.skipped).toEqual([expect.objectContaining({ id: "burg:4", reason: "exhausted" })]);

  // Explicit onlyGenerated: true skips unknown-origin burgs:
  const strictOrigin = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "strict-origin",
      operations: [
        { kind: "rename_burgs_by_style", lexiconId: "zh.jiangnan.burg", ids: ["burg:3"], onlyGenerated: true }
      ]
    },
    []
  );
  expect(strictOrigin).toMatchObject({
    status: "unchanged",
    changes: [],
    skipped: [{ id: "burg:3", name: "Imported Old Town", op: "rename_burgs_by_style", reason: "unknown" }]
  });
});
