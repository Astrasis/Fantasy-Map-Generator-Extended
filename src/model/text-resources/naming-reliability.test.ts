import Alea from "alea";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Rivers } from "@/model/physical/river-generator";
import { Burgs } from "@/model/political/burgs-generator";
import { Names } from "@/model/society/names-generator";
import { generateLexiconName, type NameAttemptReport } from "./name-engine";
import { MapText } from "./resources";
import { defaultTextSettings, lexiconSchema, resourcePackSchema } from "./schema";

const samplePack = resourcePackSchema.parse({
  format: "fmg-text-resources",
  version: 1,
  id: "sequence",
  name: "连续编辑",
  language: "zh-CN",
  lexicons: [
    {
      id: "sequence.burg",
      name: "城镇",
      language: "zh-CN",
      entities: ["burg", "river"],
      samples: ["临川", "白麓"],
      strategies: [{ kind: "sample" }]
    }
  ]
});
const request = { entity: "burg" as const, rule: { lexicon: "sequence.burg" } };

beforeEach(() => {
  vi.stubGlobal("options", { map: { seed: "naming-sequence", textResources: defaultTextSettings("zh-CN") } });
  vi.stubGlobal("pack", {
    burgs: [null, { i: 1, name: "旧城" }],
    rivers: [{ i: 7, name: "手写河名", mouth: 0 }],
    cells: { culture: [0] }
  });
  MapText.resetNames();
  MapText.install(samplePack);
});
afterEach(() => vi.unstubAllGlobals());

it("preserves explicitly supplied map and era names on strict failures without templating them twice", () => {
  MapText.settings.entityRules.map = { lexicon: "missing.map" };
  MapText.settings.entityRules.era = { lexicon: "missing.era" };
  expect(Names.getMapName("我的手写地图")).toBe("我的手写地图");
  expect(Names.getEra("手写纪年")).toBe("手写纪年");
  expect(Names.getEra("星辰纪元")).toBe("星辰纪元");
  expect(Names.getMapName()).toMatch(/^未命名/);
  expect(Names.getEra()).toMatch(/^未命名/);
  expect(MapText.settings.nameCounters["map:anonymous"]).toBe(2);
  expect(MapText.settings.nameCounters["era:anonymous"]).toBe(3);
  expect(Names.resolveResourceName({ entity: "map", previousName: "旧地图" })).toEqual({
    kind: "preserved",
    name: "旧地图"
  });
});

it("still generates fresh map names and eras when a resource succeeds or legacy is explicitly requested", () => {
  MapText.settings.packs[0].lexicons[0].entities = ["map", "era"];
  MapText.settings.entityRules.map = MapText.settings.entityRules.era = { lexicon: "sequence.burg" };
  expect(Names.getMapName("旧地图")).not.toBe("旧地图");
  expect(Names.getEra("旧纪年")).not.toBe("旧纪年");
  MapText.settings.entityRules.map = { lexicon: "missing", fallback: "legacy" };
  const legacy = vi.spyOn(Names, "getBase").mockReturnValue("Linden");
  expect(Names.getMapName("旧地图")).not.toBe("旧地图");
  expect(legacy).toHaveBeenCalled();
  legacy.mockRestore();
});

it("protects manual names through the actual model and releases names after renaming or removing an entity", async () => {
  Burgs.rename(1, "临川");
  expect(Names.generate({ ...request, id: 2 })).toBe("白麓");
  pack.burgs.push({ ...pack.burgs[1], i: 2, name: "白麓" });
  await Promise.resolve();
  expect(Names.generate({ ...request, id: 1 })).toBe("临川");
  Burgs.rename(1, "手写城");
  expect(Names.generate({ ...request, id: 3 })).toBe("临川");
  await Promise.resolve();
  pack.burgs[2].removed = true;
  MapText.settings.packs[0].lexicons[0].samples = ["白麓"];
  expect(Names.generate({ ...request, id: 4 })).toBe("白麓");
});

it("keeps remaining duplicates reserved and rebuilds from restored data without an old name history", async () => {
  pack.burgs.push({ ...pack.burgs[1], i: 2, name: "临川" });
  Burgs.rename(1, "临川");
  Burgs.rename(1, "新手写城");
  expect(Names.generate({ ...request, id: 3 })).toBe("白麓");
  await Promise.resolve();
  vi.stubGlobal("pack", JSON.parse(JSON.stringify(pack)));
  MapText.resetNames(false);
  expect(Names.generate({ ...request, id: 3 })).toBe("白麓");
  await Promise.resolve();
  pack.burgs[2].removed = true;
  MapText.settings.packs[0].lexicons[0].samples = ["临川"];
  expect(Names.generate({ ...request, id: 4 })).toBe("临川");
});

it("reserves pending batch names but discards an unused candidate before the next interaction", async () => {
  MapText.settings.packs[0].lexicons[0].samples = ["临川"];
  expect(MapText.name({ ...request, id: 2 })).toBe("临川");
  expect(MapText.name({ ...request, id: 3 })).toBeUndefined();
  await Promise.resolve();
  expect(MapText.name({ ...request, id: 3 })).toBe("临川");
});

it("reserves anonymous candidates when entity arrays contain empty slots", () => {
  const first = MapText.name(request);
  const second = MapText.name(request);
  expect(new Set([first, second])).toEqual(new Set(["临川", "白麓"]));
});

it("keeps river identity, the old name and its independent counter when an explicit rule fails", () => {
  MapText.settings.entityRules["river:7"] = { lexicon: "missing" };
  Rivers.rename(7, "我的手写河名");
  expect(Rivers.getName(0, 7)).toBe("我的手写河名");
  expect(MapText.settings.nameCounters["river:7"]).toBe(1);
  expect(MapText.settings.nameCounters["river:anonymous"]).toBeUndefined();
});

it("selects an available low-weight sample instead of retrying the used high-weight sample", () => {
  const base = lexiconSchema.parse({
    ...samplePack.lexicons[0],
    samples: [
      { text: "临川", weight: 100000 },
      { text: "白麓", weight: 1 }
    ]
  });
  const report: NameAttemptReport = { attempts: 0, rejected: {} };
  const used = new Set(["临川"]);
  expect(generateLexiconName(base, Alea("review-skewed"), used, undefined, report)).toBe("白麓");
  expect(report.attempts).toBe(1);
  expect(report.filtered).toBe(1);
  expect(generateLexiconName(base, Alea("review-skewed"), used)).toBeUndefined();
});

it.each(["sample", "template"] as const)("checks projected display names for %s strategies", kind => {
  const base = lexiconSchema.parse({
    ...samplePack.lexicons[0],
    tokens: { a: ["临川", "白麓"] },
    strategies: [kind === "sample" ? { kind } : { kind, templates: ["{a}"] }]
  });
  const used = new Set<string>();
  const key = () => "同一个完整名称";
  expect(generateLexiconName(base, () => 0, used, undefined, undefined, key)).toBe("临川");
  expect([...used]).toEqual(["同一个完整名称"]);
  const report: NameAttemptReport = { attempts: 0, rejected: {} };
  expect(generateLexiconName(base, () => 0, used, undefined, report, key)).toBeUndefined();
  expect(report.rejected.duplicate).toBe(kind === "sample" ? 2 : 80);
});

it("distinguishes the combination attempt limit from finite sample exhaustion", () => {
  MapText.settings.packs[0].lexicons[0].strategies = [{ kind: "template", weight: 1, templates: ["{a}"] }];
  MapText.settings.packs[0].lexicons[0].tokens = { a: ["临川"] };
  Burgs.rename(1, "临川");
  expect(MapText.name(request)).toBeUndefined();
  expect(MapText.namingDiagnostics.at(-1)).toMatchObject({ reason: "attempt-limit", attempts: 80 });
  MapText.settings.packs[0].lexicons[0].strategies = [{ kind: "sample", weight: 1 }];
  MapText.settings.packs[0].lexicons[0].samples = ["临川"];
  expect(MapText.name(request)).toBeUndefined();
  expect(MapText.namingDiagnostics.at(-1)).toMatchObject({ reason: "exhausted", attempts: 0 });
});

it("retains an eligible finite sample when a mixed strategy hits its attempt limit", () => {
  const base = lexiconSchema.parse({
    ...samplePack.lexicons[0],
    samples: ["白麓"],
    tokens: { a: ["临川"] },
    strategies: [
      { kind: "template", weight: 100000, templates: ["{a}"] },
      { kind: "sample", weight: 1 }
    ]
  });
  expect(generateLexiconName(base, () => 0, new Set(["临川"]))).toBe("白麓");
});
