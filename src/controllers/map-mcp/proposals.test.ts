// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { burgNameOrigin, markGeneratedBurgName } from "@/model/political/burg-name-origin";
import { type Burg, Burgs } from "@/model/political/burgs-generator";
import { MapText } from "@/model/text-resources/resources";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { Layers } from "@/renderers/layers";
import { isProposalResult, isQueryResult } from "@/utils/map-mcp-protocol";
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
      cultures: { set: "World" },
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
  if ("error" in ports || ports.scope !== "burgs") throw new Error("Expected burgs result");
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

it("enforces protocol limits, rejects duplicate rename collisions before storing, supports atomic swaps, and reconciles net no-ops", () => {
  const proposals = new McpProposals();

  // 1. State population > 1 billion in overview stays valid under isQueryResult:
  options.map.units.population = { scale: 100_000, urbanization: { rate: 1, density: 10 } };
  pack.states[1].rural = 15_000;
  pack.states[1].urban = 0;
  const bigOverview = executeQuery(
    readWorld()!,
    { kind: "query", scope: "overview" },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", readWorld()!, ids)
  );
  expect(isQueryResult(bigOverview)).toBe(true);
  if ("error" in bigOverview || bigOverview.scope !== "overview") throw new Error("Expected overview");
  expect(bigOverview.states[0].population).toBe(1_500_000_000);

  // 2. Rounding-to-same-raw population and intra-batch cancellation return NO_CHANGE (not UNSUPPORTED_VALUE):
  pack.burgs[1].population = 0.1235;
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "round-noop",
        operations: [{ kind: "set_burg_population", id: "burg:1", people: 12351 }]
      },
      []
    )
  ).toEqual({ error: "NO_CHANGE" });
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "cancel-noop",
        operations: [
          { kind: "rename_burg", id: "burg:1", name: "TempName" },
          { kind: "rename_burg", id: "burg:1", name: "Alder" }
        ]
      },
      []
    )
  ).toEqual({ error: "NO_CHANGE" });

  // 3. Duplicate rename_burg is rejected BEFORE creating a born-dead stale draft:
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "dup-rename",
        operations: [{ kind: "rename_burg", id: "burg:1", name: "Harbor" }]
      },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });
  expect(proposals.list()).toHaveLength(0);

  // 4. Atomic name swap between two burgs succeeds and round-trips apply/undo/redo:
  const swap = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "swap-names",
      operations: [
        { kind: "rename_burg", id: "burg:1", name: "Harbor" },
        { kind: "rename_burg", id: "burg:2", name: "Alder" }
      ]
    },
    []
  );
  expect(isProposalResult(swap)).toBe(true);
  if ("error" in swap) throw new Error(swap.error);
  expect(swap.status).toBe("pending");
  expect(proposals.act(swap.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect([pack.burgs[1].name, pack.burgs[2].name]).toEqual(["Harbor", "Alder"]);
  expect(proposals.act(swap.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect([pack.burgs[1].name, pack.burgs[2].name]).toEqual(["Alder", "Harbor"]);

  // 5. Custom lexicon generating an 85-char name passes isProposalResult:
  const longName = "城".repeat(85);
  MapText.install(
    resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: "custom.long",
      name: "Long Names",
      language: "zh-CN",
      lexicons: [
        {
          id: "custom.long.burg",
          name: "Long Pool",
          language: "zh-CN",
          entities: ["burg"],
          min: 1,
          max: 90,
          samples: [longName],
          strategies: [{ kind: "sample" }]
        }
      ]
    })
  );
  const longDraft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "long-85",
      operations: [{ kind: "rename_burgs_by_style", lexiconId: "custom.long.burg", ids: ["burg:3"] }]
    },
    []
  );
  expect(isProposalResult(longDraft)).toBe(true);
  if ("error" in longDraft) throw new Error(longDraft.error);
  expect(longDraft.changes[0].after).toBe(longName);

  // 6. Ref-counted usedNames prevents reusing a still-occupied duplicate name in the same batch:
  pack.burgs[1].name = "TwinTown";
  pack.burgs[2].name = "TwinTown";
  MapText.install(
    resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: "custom.twin",
      name: "Twin Test",
      language: "zh-CN",
      lexicons: [
        {
          id: "custom.twin.burg",
          name: "Twin Pool",
          language: "zh-CN",
          entities: ["burg"],
          samples: ["TwinTown", "FreshTown"],
          strategies: [{ kind: "sample" }]
        }
      ]
    })
  );
  const twinDraft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "twin-refcount",
      operations: [
        { kind: "rename_burg", id: "burg:1", name: "UniqueOne", allowManual: true },
        { kind: "rename_burgs_by_style", lexiconId: "custom.twin.burg", ids: ["burg:3"] }
      ]
    },
    []
  );
  expect(isProposalResult(twinDraft)).toBe(true);
  if ("error" in twinDraft) throw new Error(twinDraft.error);
  expect(twinDraft.status).toBe("pending");
  expect(twinDraft.changes.find(item => item.id === "burg:3")?.after).toBe("FreshTown");

  // 7. Skipped overflow (> 200 distinct skips) fails with CAPACITY without storing an invalid draft:
  const lockedBurgs: Burg[] = [0 as unknown as Burg];
  for (let i = 1; i <= 210; i++) {
    lockedBurgs.push(makeBurg(i, `Locked${i}`, { lock: true }));
  }
  pack.burgs = lockedBurgs;
  const countBefore = proposals.list().length;
  const overflow = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "skip-overflow",
      operations: [
        {
          kind: "rename_burgs_by_style",
          lexiconId: "zh.jiangnan.burg",
          ids: Array.from({ length: 70 }, (_, i) => `burg:${i + 1}`)
        },
        {
          kind: "rename_burgs_by_style",
          lexiconId: "zh.jiangnan.burg",
          ids: Array.from({ length: 70 }, (_, i) => `burg:${i + 71}`)
        },
        {
          kind: "rename_burgs_by_style",
          lexiconId: "zh.jiangnan.burg",
          ids: Array.from({ length: 70 }, (_, i) => `burg:${i + 141}`)
        }
      ]
    },
    []
  );
  expect(overflow).toEqual({ error: "CAPACITY" });
  expect(proposals.list()).toHaveLength(countBefore);
});

it("still allows undoing an applied style rename after its source lexicon is modified or disabled", () => {
  const proposals = new McpProposals();
  const originalName = pack.burgs[1].name;

  const appliedDraft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "style-undo-after-lexicon-change",
      operations: [{ kind: "rename_burgs_by_style", lexiconId: "custom.small", ids: ["burg:1"] }]
    },
    []
  );
  if ("error" in appliedDraft) throw new Error(appliedDraft.error);
  expect(proposals.act(appliedDraft.proposalId, "apply")).toMatchObject({ status: "applied" });
  const renamed = pack.burgs[1].name;
  expect(renamed).not.toBe(originalName);

  const pendingDraft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "style-pending-before-lexicon-change",
      operations: [{ kind: "rename_burgs_by_style", lexiconId: "custom.small", ids: ["burg:2"] }]
    },
    []
  );
  if ("error" in pendingDraft) throw new Error(pendingDraft.error);

  // Disabling the source pack invalidates the pending draft, but must NOT block undoing the applied rename:
  MapText.settings.disabled.push("custom.pack");
  expect(proposals.handle("s1", { kind: "status", proposalId: pendingDraft.proposalId }, [])).toMatchObject({
    status: "stale"
  });
  expect(proposals.handle("s1", { kind: "status", proposalId: appliedDraft.proposalId }, [])).toMatchObject({
    status: "applied"
  });

  const undone = proposals.act(appliedDraft.proposalId, "undo");
  expect(undone).toMatchObject({ status: "stale" });
  expect(pack.burgs[1].name).toBe(originalName);
  expect(burgNameOrigin(pack.burgs[1])).toBe("generated");
  expect(proposals.act(appliedDraft.proposalId, "redo")).toEqual({ error: "STALE_PROPOSAL" });
});

it("supports M3-A multi-entity queries, entity naming, burg updates, lore, opt-in notes, and draft cleanup", () => {
  const proposals = new McpProposals();
  // Enrich stub pack with religions, features, markers, rivers, and notes:
  pack.religions = [
    {
      i: 0,
      name: "No religion",
      type: "Folk",
      form: "",
      deity: null,
      culture: 0,
      center: 0,
      expansion: "global",
      expansionism: 0,
      color: "#000"
    },
    {
      i: 1,
      name: "Sun Path",
      code: "SP",
      type: "Organized",
      form: "Monotheism",
      deity: "Sol",
      culture: 1,
      center: 1,
      expansion: "state",
      expansionism: 1,
      rural: 5,
      urban: 5,
      color: "#ff0"
    }
  ];
  pack.features = [
    0 as never,
    {
      i: 1,
      type: "ocean",
      subtype: "sea",
      land: false,
      border: true,
      cells: 20,
      firstCell: 0,
      vertices: [],
      area: 100,
      shoreline: [],
      height: 0,
      group: "ocean",
      temp: 10,
      flux: 0,
      evaporation: 0,
      name: "East Sea"
    },
    {
      i: 2,
      type: "lake",
      subtype: "freshwater",
      land: false,
      border: false,
      cells: 3,
      firstCell: 0,
      vertices: [],
      area: 15,
      shoreline: [],
      height: 15,
      group: "freshwater",
      temp: 10,
      flux: 0,
      evaporation: 0,
      name: "Mirror Lake"
    }
  ];
  pack.rivers = [
    {
      i: 1,
      source: 1,
      mouth: 2,
      parent: 0,
      basin: 1,
      length: 42,
      discharge: 120,
      width: 1.5,
      widthFactor: 1,
      sourceWidth: 0.2,
      name: "Clearwater",
      type: "River",
      cells: [1, 2],
      note: "<p>River lore</p>"
    }
  ];
  pack.markers = [
    { i: 0, type: "ruins", icon: "🏛️", x: 15, y: 20, cell: 1, name: "Old Keep", note: "<p>Ancient ruins</p>" }
  ];
  pack.burgs[1].note = "<p>Capital secret</p>";
  pack.states[1].formName = "Kingdom";
  options.map.lore = {
    name: "Test Realm",
    description: "Old desc",
    calendar: { year: 1000, era: "First Age", eraShort: "FA" }
  };
  options.map.graph = { width: 500, height: 400, points: 100, sampling: "square", jitter: 0.9 };

  const world = readWorld()!;
  const runQ = (cmd: Parameters<typeof executeQuery>[1], allowNotes = false) =>
    executeQuery(
      world,
      cmd,
      [],
      id => proposals.resolveSelection("s1", id),
      ids => proposals.freezeSelection("s1", world, ids),
      allowNotes
    );

  // Multi-entity queries validate cleanly under isQueryResult:
  for (const cmd of [
    { kind: "query", scope: "overview" },
    { kind: "query", scope: "states" },
    { kind: "query", scope: "provinces", stateId: "state:1" },
    { kind: "query", scope: "cultures" },
    { kind: "query", scope: "religions", cultureId: "culture:1" },
    { kind: "query", scope: "rivers" },
    { kind: "query", scope: "features", featureType: "lake" },
    { kind: "query", scope: "markers", markerType: "ruins" },
    { kind: "query", scope: "lore" }
  ] as const) {
    const res = runQ(cmd);
    expect(isQueryResult(res)).toBe(true);
    expect("error" in res).toBe(false);
  }

  // Notes query is forbidden without allowNotes, allowed with allowNotes:
  expect(runQ({ kind: "query", scope: "notes" }, false)).toEqual({ error: "FORBIDDEN" });
  const notesRes = runQ({ kind: "query", scope: "notes", query: "Ancient" }, true);
  expect(isQueryResult(notesRes)).toBe(true);
  if ("error" in notesRes || notesRes.scope !== "notes") throw new Error("Expected notes");
  expect(notesRes.notes).toEqual([
    { id: "marker:0", entityType: "marker", name: "Old Keep", html: "<p>Ancient ruins</p>" }
  ]);

  // Feature lexicon mismatch (lake feature with island lexicon) is rejected cleanly:
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "bad-feature-lex",
        operations: [
          {
            kind: "rename_entities_by_style",
            entityType: "feature",
            lexiconId: "zh.jiangnan.island",
            ids: ["feature:2"]
          }
        ]
      },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_LEXICON" });

  // Unsafe HTML note is rejected cleanly:
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "xss-note",
        operations: [{ kind: "set_note", id: "burg:1", html: '<img src="x" onerror="alert(1)">' }]
      },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });

  // Composed M3-A proposal: rename state/river/lake/marker, update_burg, set_lore, set_note:
  const draft = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "m3a-combo",
      operations: [
        { kind: "rename_entity", id: "state:1", name: "大楚" },
        { kind: "rename_entities_by_style", entityType: "river", lexiconId: "zh.jiangnan.river", ids: ["river:1"] },
        { kind: "rename_entities_by_style", entityType: "feature", lexiconId: "zh.jiangnan.lake", ids: ["feature:2"] },
        { kind: "rename_entity", id: "marker:0", name: "望江古垒" },
        { kind: "update_burg", id: "burg:2", capital: true, type: "River", buildings: { walls: true, temple: true } },
        { kind: "set_lore", name: "山河志", year: 1402, era: "永安纪", eraShort: "永安", description: "天下九州" },
        { kind: "set_note", id: "river:1", html: "<p>江水东流</p>" }
      ]
    },
    []
  );
  expect(isProposalResult(draft)).toBe(true);
  if ("error" in draft) throw new Error(draft.error);
  expect(draft.status).toBe("pending");

  expect(proposals.act(draft.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.states[1].name).toBe("大楚");
  expect(pack.states[1].fullName).toContain("大楚");
  expect(pack.rivers[0].name).toMatch(/\p{Script=Han}/u);
  expect(pack.features[2].name).toMatch(/\p{Script=Han}/u);
  expect(pack.markers[0].name).toBe("望江古垒");
  expect(pack.burgs[2].capital).toBe(1);
  expect(pack.burgs[1].capital).toBe(0);
  expect(pack.burgs[2].walls).toBe(1);
  expect(pack.burgs[2].temple).toBe(1);
  expect(options.map.lore.name).toBe("山河志");
  expect(options.map.lore.calendar).toEqual({ year: 1402, era: "永安纪", eraShort: "永安" });
  expect(options.map.lore.description).toBe("天下九州");
  expect(pack.rivers[0].note).toBe("<p>江水东流</p>");

  // Undo restores everything atomically:
  expect(proposals.act(draft.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(pack.states[1].name).toBe("Yanzhou");
  expect(pack.states[1].fullName).toBe("State of Yanzhou");
  expect(pack.rivers[0].name).toBe("Clearwater");
  expect(pack.rivers[0].note).toBe("<p>River lore</p>");
  expect(pack.features[2].name).toBe("Mirror Lake");
  expect(pack.markers[0].name).toBe("Old Keep");
  expect(pack.burgs[1].capital).toBe(1);
  expect(pack.burgs[2].capital).toBe(0);
  expect(options.map.lore.name).toBe("Test Realm");
  expect(options.map.lore.calendar.year).toBe(1000);

  // Dismiss & auto-eviction of finished drafts keeps draft capacity unblocked:
  expect(proposals.dismiss(draft.proposalId)).toBe(true);
  expect(proposals.list()).toHaveLength(0);

  for (let i = 0; i < 50; i++) {
    const d = proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: `fill-${i}`,
        operations: [{ kind: "set_lore", year: 1001 + i }]
      },
      []
    );
    if ("error" in d) throw new Error(d.error);
    if (i === 0) proposals.act(d.proposalId, "discard");
  }
  expect(proposals.list()).toHaveLength(50);
  // 51st draft auto-evicts the discarded 1st draft instead of deadlocking with CAPACITY:
  const extra = proposals.handle(
    "s1",
    { kind: "propose", requestId: "fill-50", operations: [{ kind: "set_lore", year: 1999 }] },
    []
  );
  expect("error" in extra).toBe(false);
  expect(proposals.list()).toHaveLength(50);
  expect(proposals.clearFinished()).toBe(0);
});

it("supports M3-B spatial cell/port candidate queries and move_burg, set_burg_port, remove_burg, and marker ops", () => {
  const proposals = new McpProposals();
  // Build a small spatial grid: cell 0=ocean(feature 1), cell 1=inland(burg 1, capital, state 1),
  // cell 2=inland(burg 2, state 1), cell 3=free coast(state 1, haven=0), cell 4=free coast(state 2, haven=0)
  const b1 = makeBurg(1, "Capital", { cell: 1, x: 100, y: 100, state: 1, capital: 1, port: 0 });
  const b2 = makeBurg(2, "InlandTown", { cell: 2, x: 130, y: 100, state: 1, capital: 0, port: 0 });
  markGeneratedBurgName(b1);
  markGeneratedBurgName(b2);
  vi.stubGlobal("pack", {
    cells: {
      i: [0, 1, 2, 3, 4],
      p: [
        [20, 100],
        [100, 100],
        [130, 100],
        [160, 100],
        [220, 100]
      ],
      h: [10, 35, 30, 22, 22],
      f: [1, 2, 2, 2, 2],
      haven: [0, 0, 0, 0, 0],
      r: [0, 0, 0, 0, 0],
      fl: [0, 0, 0, 0, 0],
      s: [0, 20, 15, 40, 35],
      state: [0, 1, 1, 1, 2],
      province: [0, 1, 1, 1, 0],
      culture: [0, 1, 1, 1, 1],
      biome: [0, 1, 1, 1, 1],
      burg: [0, 1, 2, 0, 0],
      routes: {}
    },
    burgs: [0, b1, b2],
    states: [
      { i: 0, name: "Neutrals" },
      { i: 1, name: "Yanzhou", capital: 1, center: 1, culture: 1 },
      { i: 2, name: "Other", capital: 0, center: 4, culture: 1 }
    ],
    provinces: [0, { i: 1, name: "Core", state: 1, burg: 1, center: 1 }],
    cultures: [
      { i: 0, name: "Wildlands", type: "Generic" },
      { i: 1, name: "Huaxia", type: "River" }
    ],
    religions: [{ i: 0 }],
    biomes: [
      { i: 0, name: "Marine" },
      { i: 1, name: "Grassland" }
    ],
    features: [
      0 as never,
      { i: 1, type: "ocean", subtype: "ocean", land: false, name: "Blue Ocean" },
      { i: 2, type: "island", subtype: "continent", land: true, name: "Mainland" }
    ],
    rivers: [],
    routes: [],
    markets: [],
    markers: []
  });
  // Add water cell 5 (haven stores water cell index > 0) for coastal cells 3 and 4:
  pack.cells.i.push(5);
  pack.cells.p.push([20, 110]);
  pack.cells.h = new Uint8Array([10, 35, 30, 22, 22, 10]);
  pack.cells.f = new Uint16Array([1, 2, 2, 2, 2, 1]);
  pack.cells.haven = new Uint32Array([0, 0, 0, 5, 5, 0]);
  pack.cells.r = new Uint16Array([0, 0, 0, 0, 0, 0]);
  pack.cells.fl = new Uint16Array([0, 0, 0, 0, 0, 0]);
  pack.cells.s = new Int16Array([0, 20, 15, 40, 35, 0]);
  pack.cells.state = new Uint16Array([0, 1, 1, 1, 2, 0]);
  pack.cells.province = new Uint16Array([0, 1, 1, 1, 0, 0]);
  pack.cells.culture = new Uint16Array([0, 1, 1, 1, 1, 0]);
  pack.cells.biome = new Uint8Array([0, 1, 1, 1, 1, 0]);
  pack.cells.burg = new Uint16Array([0, 1, 2, 0, 0, 0]);
  options.map.graph = { width: 500, height: 400, points: 6, sampling: "square", jitter: 0.9 };

  const world = readWorld()!;
  // Query port candidates for Capital (burg:1) — cell 3 is movable (same state & province), cell 4 is NOT:
  const portCells = executeQuery(
    world,
    { kind: "query", scope: "cells", nearBurgId: "burg:1", portOnly: true, freeOfBurg: true },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world, ids)
  );
  expect(isQueryResult(portCells)).toBe(true);
  if ("error" in portCells || portCells.scope !== "cells") throw new Error("Expected cells");
  expect(
    portCells.cells.map(c => ({
      cell: c.cell,
      portWaterId: c.portWaterId,
      portKind: c.portKind,
      canMoveHere: c.canMoveHere
    }))
  ).toEqual([
    { cell: 3, portWaterId: "feature:1", portKind: "coast", canMoveHere: true },
    { cell: 4, portWaterId: "feature:1", portKind: "coast", canMoveHere: false }
  ]);

  // Moving capital across state boundary fails cleanly:
  expect(
    proposals.handle(
      "s1",
      { kind: "propose", requestId: "bad-cap-move", operations: [{ kind: "move_burg", id: "burg:1", cell: 4 }] },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });

  // Move burg:2 to coastal cell 3 + setPort: true + place custom marker at cell 3 in ONE atomic proposal:
  const spatial = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "move-port-marker",
      operations: [
        { kind: "move_burg", id: "burg:2", cell: 3, setPort: true },
        { kind: "place_marker", cell: 3, type: "lighthouse", name: "东海灯塔", note: "<p>指引归帆</p>", icon: "🗼" }
      ]
    },
    []
  );
  expect(isProposalResult(spatial)).toBe(true);
  if ("error" in spatial) throw new Error(spatial.error);
  expect(spatial.status).toBe("pending");
  expect(spatial.changes).toEqual([
    expect.objectContaining({
      id: "burg:2",
      field: "location",
      location: { x: 160, y: 100, fromX: 130, fromY: 100 }
    }),
    expect.objectContaining({ id: "burg:2", field: "port", before: false, after: true }),
    expect.objectContaining({ id: "marker:0", field: "marker", before: "", after: "东海灯塔 (lighthouse)" }),
    expect.objectContaining({ id: "marker:0", field: "note", before: "", after: "<p>指引归帆</p>" })
  ]);

  // Apply -> verify live map -> Undo -> verify exact restoration:
  expect(proposals.act(spatial.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.burgs[2].cell).toBe(3);
  expect(pack.burgs[2].port).toBe(1);
  expect(pack.cells.burg[2]).toBe(0);
  expect(pack.cells.burg[3]).toBe(2);
  expect(pack.markers).toHaveLength(1);
  expect(pack.markers[0]).toMatchObject({ i: 0, name: "东海灯塔", cell: 3 });

  // Move and remove marker:0:
  const moveRemoveMarker = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "move-m0",
      operations: [{ kind: "move_marker", id: "marker:0", cell: 4 }]
    },
    []
  );
  if ("error" in moveRemoveMarker) throw new Error(moveRemoveMarker.error);
  expect(proposals.act(moveRemoveMarker.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.markers[0].cell).toBe(4);
  expect(proposals.act(moveRemoveMarker.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(pack.markers[0].cell).toBe(3);

  expect(proposals.act(spatial.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(pack.burgs[2].cell).toBe(2);
  expect(pack.burgs[2].port).toBe(0);
  expect(pack.cells.burg[2]).toBe(2);
  expect(pack.cells.burg[3]).toBe(0);
  expect(pack.markers).toHaveLength(0);

  // Removing a capital fails cleanly; removing an ordinary burg succeeds and undo restores its provenance:
  expect(
    proposals.handle(
      "s1",
      { kind: "propose", requestId: "rm-cap", operations: [{ kind: "remove_burg", id: "burg:1" }] },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });
  const rmBurg = proposals.handle(
    "s1",
    { kind: "propose", requestId: "rm-b2", operations: [{ kind: "remove_burg", id: "burg:2" }] },
    []
  );
  if ("error" in rmBurg) throw new Error(rmBurg.error);
  expect(proposals.act(rmBurg.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.burgs[2].removed).toBe(true);
  expect(proposals.act(rmBurg.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(pack.burgs[2].removed).toBeFalsy();
  expect(burgNameOrigin(pack.burgs[2])).toBe("generated");
});

it("hardens UTF-8 byte budgets, oversized existing notes/lore, locked-capital demotion, freeOfBurg, and intra-batch conflicts", () => {
  const proposals = new McpProposals();
  // 1. Oversized existing note (> 8000 chars) and oversized lore.description (> 4000 chars) must NOT fail isProposalResult:
  const hugeNote = `<p>${"汉".repeat(9_000)}</p>`;
  const hugeDesc = "山".repeat(5_000);
  pack.burgs[1].note = hugeNote;
  options.map.lore = {
    name: "Test Realm",
    description: hugeDesc,
    calendar: { year: 1000, era: "First Age", eraShort: "FA" }
  };

  const replaceHuge = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "replace-oversized",
      operations: [
        { kind: "set_note", id: "burg:1", html: "<p>简记</p>" },
        { kind: "set_lore", description: "简要介绍" }
      ]
    },
    []
  );
  expect(isProposalResult(replaceHuge)).toBe(true);
  if ("error" in replaceHuge) throw new Error(replaceHuge.error);
  expect(proposals.act(replaceHuge.proposalId, "apply")).toMatchObject({ status: "applied" });
  expect(pack.burgs[1].note).toBe("<p>简记</p>");
  expect(options.map.lore.description).toBe("简要介绍");
  // Undo still restores the full original untruncated note & description:
  expect(proposals.act(replaceHuge.proposalId, "undo")).toMatchObject({ status: "undone" });
  expect(pack.burgs[1].note).toBe(hugeNote);
  expect(options.map.lore.description).toBe(hugeDesc);

  // 2. queryNotes enforces UTF-8 byte cap (below 256 KiB bridge body limit) and never splits surrogate pairs:
  const emojiChunk = `${"a".repeat(7999)}🗼`; // high surrogate at index 7999
  pack.burgs[1].note = emojiChunk;
  const world0 = readWorld()!;
  const emojiNotes = executeQuery(
    world0,
    { kind: "query", scope: "notes", ids: ["burg:1"] },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world0, ids),
    true
  );
  expect(isQueryResult(emojiNotes)).toBe(true);
  if ("error" in emojiNotes || emojiNotes.scope !== "notes") throw new Error("Expected notes");
  expect(emojiNotes.notes[0].truncated).toBe(true);
  expect(emojiNotes.notes[0].html.length).toBe(7999); // backed off before lone high surrogate

  const cjkNote = "海".repeat(8_000); // 24,000 UTF-8 bytes per note
  pack.markers = Array.from({ length: 15 }, (_, i) => ({
    i,
    type: "ruins",
    icon: "🏛️",
    x: 10 + i,
    y: 10,
    cell: 1,
    name: `遗迹${i}`,
    note: cjkNote
  }));
  const world1 = readWorld()!;
  const cjkNotes = executeQuery(
    world1,
    { kind: "query", scope: "notes", entityType: "marker", limit: 15 },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world1, ids),
    true
  );
  expect(isQueryResult(cjkNotes)).toBe(true);
  if ("error" in cjkNotes || cjkNotes.scope !== "notes") throw new Error("Expected notes");
  expect(cjkNotes.notes.length).toBeLessThan(15);
  expect(new TextEncoder().encode(JSON.stringify(cjkNotes)).byteLength).toBeLessThan(200_000);

  // Oversized multi-note proposal returns CAPACITY instead of producing a > 256 KiB bridge reply:
  const bigBatch = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "oversized-notes-batch",
      operations: Array.from({ length: 12 }, (_, i) => ({
        kind: "set_note" as const,
        id: `marker:${i}`,
        html: "云".repeat(8_000)
      }))
    },
    []
  );
  expect(bigBatch).toEqual({ error: "CAPACITY" });

  // 3. update_burg({ capital: true }) skips if existing state capital is locked, and surfaces demotion when unlocked:
  pack.burgs[1].lock = true;
  const lockedCap = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "demote-locked-cap",
      operations: [{ kind: "update_burg", id: "burg:2", capital: true }]
    },
    []
  );
  expect(lockedCap).toMatchObject({
    status: "unchanged",
    skipped: [{ id: "burg:2", op: "update_burg", reason: "locked" }]
  });
  pack.burgs[1].lock = false;
  const unlockedCap = proposals.handle(
    "s1",
    {
      kind: "propose",
      requestId: "demote-unlocked-cap",
      operations: [{ kind: "update_burg", id: "burg:2", capital: true }]
    },
    []
  );
  if ("error" in unlockedCap) throw new Error(unlockedCap.error);
  expect(unlockedCap.changes).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: "burg:2", field: "capital", before: false, after: true }),
      expect.objectContaining({ id: "burg:1", field: "capital", before: true, after: false })
    ])
  );

  // 4. Intra-batch net-cancelling set_note returns NO_CHANGE; edit+remove on same burg/marker returns UNSUPPORTED_VALUE:
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "cancel-note",
        operations: [
          { kind: "set_note", id: "burg:1", html: "<p>Temp</p>" },
          { kind: "set_note", id: "burg:1", html: emojiChunk }
        ]
      },
      []
    )
  ).toEqual({ error: "NO_CHANGE" });
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "note-then-remove-burg",
        operations: [
          { kind: "set_note", id: "burg:2", html: "<p>Hi</p>" },
          { kind: "remove_burg", id: "burg:2" }
        ]
      },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });
  expect(
    proposals.handle(
      "s1",
      {
        kind: "propose",
        requestId: "move-then-remove-marker",
        operations: [
          { kind: "move_marker", id: "marker:0", cell: 2 },
          { kind: "remove_marker", id: "marker:0" }
        ]
      },
      []
    )
  ).toEqual({ error: "UNSUPPORTED_VALUE" });

  // 5. queryCells with nearBurgId + freeOfBurg:true strictly excludes nearBurg's own occupied cell:
  pack.cells.p = [
    [0, 0],
    [10, 10],
    [20, 10],
    [30, 10]
  ];
  pack.cells.h = new Uint8Array([10, 30, 30, 30]);
  pack.cells.burg = new Uint16Array([0, 1, 2, 0]);
  pack.cells.state = new Uint16Array([0, 1, 1, 1]);
  pack.cells.province = new Uint16Array([0, 0, 0, 0]);
  pack.cells.culture = new Uint16Array([0, 1, 1, 1]);
  pack.cells.biome = new Uint8Array([0, 1, 1, 1]);
  pack.cells.haven = new Uint32Array([0, 0, 0, 0]);
  pack.cells.r = new Uint16Array([0, 0, 0, 0]);
  pack.cells.s = new Int16Array([0, 10, 10, 10]);
  const world2 = readWorld()!;
  const freeCells = executeQuery(
    world2,
    { kind: "query", scope: "cells", nearBurgId: "burg:1", freeOfBurg: true },
    [],
    id => proposals.resolveSelection("s1", id),
    ids => proposals.freezeSelection("s1", world2, ids)
  );
  if ("error" in freeCells || freeCells.scope !== "cells") throw new Error("Expected cells");
  expect(freeCells.cells.map(c => c.cell)).toEqual([3]);
});
