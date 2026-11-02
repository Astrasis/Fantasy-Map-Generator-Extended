import Alea from "alea";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEMAND_CATEGORY_LABELS, TRANSPORT_DOMAIN_LABELS } from "@/data/id-labels";
import english from "@/data/text-resources/en.json";
import chinese from "@/data/text-resources/zh-CN.json";
import { Names } from "@/model/society/names-generator";
import { generateLexiconName, joinName } from "./name-engine";
import { MapText, TextResourceManager } from "./resources";
import { defaultTextSettings, lexiconSchema, parseResourcePack, resourcePackSchema } from "./schema";

beforeEach(() => {
  vi.stubGlobal("options", { map: { textResources: defaultTextSettings("zh-CN") } });
  MapText.resetNames();
});

describe("portable map text resources", () => {
  it.each([
    { priorities: [0, 0], disabled: [], winner: "user.a", loser: "user.b" },
    { priorities: [0, 5], disabled: [], winner: "user.b", loser: "user.a" },
    { priorities: [5, 0], disabled: ["user.a"], winner: "user.b", loser: undefined }
  ])(
    "resolves terms, templates and same-ID lexicons with one pack precedence: %j",
    ({ priorities, disabled, winner, loser }) => {
      const settings = defaultTextSettings("zh-CN");
      const packs = ["user.b", "user.a"].map(id =>
        resourcePackSchema.parse({
          format: "fmg-text-resources",
          version: 1,
          id,
          name: id,
          language: "zh-CN",
          priority: priorities[id === "user.a" ? 0 : 1],
          terms: { "custom.term": id },
          templates: { "custom.template": id },
          lexicons: [
            {
              id: "custom.shared",
              name: id,
              language: "zh-CN",
              entities: ["burg"],
              samples: [id],
              strategies: [{ kind: "sample" }]
            }
          ]
        })
      );
      settings.packs = packs;
      settings.disabled = disabled;
      const manager = new TextResourceManager(() => settings);
      for (const section of ["terms", "templates"] as const)
        expect(manager.resolve(section, section === "terms" ? "custom.term" : "custom.template").packId).toBe(winner);
      expect(manager.lexicons().find(base => base.id === "custom.shared")?.name).toBe(winner);
      expect(manager.resolveLexicon("custom.shared")).toEqual({ packId: winner, shadowed: loser ? [loser] : [] });
      settings.packs.reverse();
      expect(manager.lexicons().find(base => base.id === "custom.shared")?.name).toBe(winner);
    }
  );

  it("keeps exact terminology language and existing nonconflicting lexicon order", () => {
    const settings = defaultTextSettings("zh-CN");
    const manager = new TextResourceManager(() => settings);
    const original = manager.lexicons().map(base => base.id);
    for (const [id, language] of [
      ["user.a", "zh"],
      ["user.b", "zh-CN"]
    ])
      manager.install(
        resourcePackSchema.parse({
          format: "fmg-text-resources",
          version: 1,
          id,
          name: id,
          language,
          terms: { "custom.term": id },
          lexicons: [
            { id, name: id, language, entities: ["burg"], samples: ["临川"], strategies: [{ kind: "sample" }] }
          ]
        })
      );
    expect(manager.resolve("terms", "custom.term").packId).toBe("user.b");
    expect(manager.lexicons().map(base => base.id)).toEqual([...original, "user.a", "user.b"]);
    manager.install(resourcePackSchema.parse({ ...chinese, priority: -1000, terms: { "biome.tundra": "本机副本" } }));
    expect(manager.term("biome.tundra")).toBe("本机副本");
    settings.packs = settings.packs.filter(pack => pack.id !== chinese.id);
    expect(manager.term("biome.tundra")).toBe("苔原");
  });

  it("keeps identical translated choices distinct and preserves literal canonical-looking text", () => {
    MapText.settings.overrides.zh = { terms: { "river.river": "水道", "river.creek": "水道" }, templates: {} };
    expect(
      MapText.choices("river")
        .filter(item => item.label === "水道")
        .map(item => item.code)
    ).toEqual(["River", "Creek"]);
    const river = { type: "River" };
    MapText.setLiteral(river, "type", true);
    const restored = JSON.parse(JSON.stringify(river));
    expect(MapText.field(restored, "type", "river")).toBe("River");
    MapText.settings.contentLanguage = "en";
    expect(MapText.field(restored, "type", "river")).toBe("River");
  });

  it("validates known template parameters and counts import limits as UTF-8 bytes", () => {
    expect(() => parseResourcePack(JSON.stringify({ ...english, templates: { "state.full_of": "{typo}" } }))).toThrow(
      /parameters/
    );
    expect(() => parseResourcePack(`"${"汉".repeat(1_700_000)}"`)).toThrow("Resource pack exceeds 5 MB");
    expect(MapText.format("state.full_of", {})).not.toMatch(/[{}]/);
    expect([...MapText.missing].some(key => key.startsWith("template:parameters:"))).toBe(true);
  });

  it("explains overrides and fallback sources using the same resolution as rendering", () => {
    MapText.settings.overrides.zh = { terms: { "biome.tundra": "冻原" }, templates: {} };
    const result = MapText.resolve("terms", "biome.tundra");
    expect(result.source).toBe("override");
    expect(result.value).toBe(MapText.term("biome.tundra"));
    expect(result.shadowed.length).toBeGreaterThan(0);
    expect(MapText.resolve("terms", "biome.tundra", "fr")).toMatchObject({ language: "en", fallback: true });
  });

  it("keeps an explicit missing lexicon strict, protects old names and diagnoses new failures", () => {
    const request = { entity: "burg" as const, id: 999999, rule: { lexicon: "missing" } };
    expect(Names.generate(request)).toBe("未命名（999999）");
    expect(Names.generate({ ...request, previousName: "手写城" })).toBe("手写城");
    expect(MapText.namingStatistics.failed).toBe(2);
    expect(MapText.namingDiagnostics[0]).toMatchObject({ reason: "missing", lexicons: [] });
    const fallback = Names.generate({ ...request, rule: { ...request.rule, fallback: "language" } });
    expect(fallback).toMatch(/\p{Script=Han}/u);
    expect(fallback).not.toMatch(/未命名/);
    expect(MapText.namingStatistics.fallbacks).toBe(1);
  });

  it("does not revive disabled name packs or consume global randomness", () => {
    const random = vi.spyOn(Math, "random");
    const first = MapText.name({ entity: "burg", id: 17 });
    expect(first).toBeTruthy();
    expect(random).not.toHaveBeenCalled();
    MapText.resetNames();
    MapText.name({ entity: "river", id: 2 });
    expect(MapText.name({ entity: "burg", id: 17 })).toBe(first);
    const counters = { ...MapText.settings.nameCounters };
    const stats = { ...MapText.namingStatistics };
    MapText.preview({ entity: "burg", rule: { lexicon: "missing" } });
    expect(MapText.settings.nameCounters).toEqual(counters);
    expect(MapText.namingStatistics).toEqual(stats);
    MapText.resetNames(false);
    expect(MapText.settings.nameCounters).toEqual(counters);
    MapText.settings.disabled = MapText.packs().map(pack => pack.id);
    expect(Names.generate({ entity: "burg", id: 999999 })).toBe("未命名（999999）");
    random.mockRestore();
  });

  it("validates both complete builtin packs", () => {
    expect(resourcePackSchema.safeParse(chinese).success).toBe(true);
    expect(resourcePackSchema.safeParse(english).success).toBe(true);
    expect(Object.keys(chinese.terms).sort()).toEqual(Object.keys(english.terms).sort());
    expect(Object.keys(chinese.templates).sort()).toEqual(Object.keys(english.templates).sort());
  });

  it("rejects unsupported formats, markup, invalid rules and missing tokens", () => {
    expect(() => parseResourcePack(JSON.stringify({ ...chinese, version: 99 }))).toThrow();
    expect(() => parseResourcePack(JSON.stringify({ ...chinese, terms: { unsafe: "<script>" } }))).toThrow();
    const base = { ...chinese.lexicons[0], min: 20, max: 2 };
    expect(lexiconSchema.safeParse(base).success).toBe(false);
    expect(
      lexiconSchema.safeParse({ ...base, min: 2, strategies: [{ kind: "template", templates: ["{missing}"] }] }).success
    ).toBe(false);
  });

  it("resolves user overrides, installed priorities, disabling and English fallback", () => {
    MapText.install(
      resourcePackSchema.parse({
        ...chinese,
        id: "custom",
        priority: 5,
        terms: { "biome.tundra": "冻原" },
        lexicons: []
      })
    );
    expect(MapText.term("biome.tundra")).toBe("冻原");
    MapText.settings.overrides["zh-CN"] = { terms: { "biome.tundra": "用户苔原" }, templates: {} };
    expect(MapText.term("biome.tundra")).toBe("用户苔原");
    delete MapText.settings.overrides["zh-CN"];
    MapText.settings.disabled.push("custom");
    expect(MapText.term("biome.tundra")).toBe("苔原");
    MapText.settings.contentLanguage = "fr";
    expect(MapText.term("biome.tundra")).toBe("Tundra");
  });

  it("refreshes only generated fields, keeps proper names and manually edited text", () => {
    const biome = { name: "Tundra" };
    const manual = { name: "Grassland" };
    const city = { name: "云州" };
    MapText.bind(biome, "name", "biome.tundra");
    MapText.bind(manual, "name", "biome.grassland");
    manual.name = "我的草甸";
    const restored = JSON.parse(JSON.stringify({ biome, manual, city }));
    MapText.settings.contentLanguage = "en";
    MapText.refresh([restored]);
    expect(restored.biome.name).toBe("Tundra");
    expect(restored.manual.name).toBe("我的草甸");
    expect(restored.city.name).toBe("云州");
  });

  it("changes displayed classifications without changing their canonical codes", () => {
    expect(TRANSPORT_DOMAIN_LABELS.land).toBe("陆地");
    expect(DEMAND_CATEGORY_LABELS.food).toBe("食品");
    expect(MapText.choices("transport.domain")).toContainEqual({ code: "land", label: "陆地" });
    expect(MapText.label("feature", "")).toBe("");
    MapText.settings.contentLanguage = "en";
    expect(TRANSPORT_DOMAIN_LABELS.land).toBe("land");
    expect(DEMAND_CATEGORY_LABELS.food).toBe("food");
    expect(MapText.missing.size).toBe(0);
  });

  it("keeps naming and content language independent", () => {
    MapText.settings.naming.language = "legacy";
    expect(MapText.name({ entity: "burg" })).toBeUndefined();
    expect(MapText.term("biome.tundra")).toBe("苔原");
    MapText.settings.naming.language = "zh-CN";
    MapText.settings.contentLanguage = "en";
    expect(MapText.preview({ entity: "burg" })[0]).toMatch(/\p{Script=Han}/u);
    expect(MapText.term("biome.tundra")).toBe("Tundra");
  });

  it("honors individual rules over entity and culture defaults", () => {
    MapText.settings.cultureRules["3"] = { language: "en", style: "cultural" };
    MapText.settings.entityRules.river = { language: "zh-CN" };
    MapText.settings.entityRules["river:5"] = { lexicon: "zh.classical.river" };
    expect(MapText.rule({ entity: "river", id: 5, culture: 3 })).toEqual({
      language: "zh-CN",
      style: "cultural",
      lexicon: "zh.classical.river"
    });
  });

  it("produces deterministic previews without consuming the global random stream", () => {
    const random = vi.spyOn(Math, "random");
    const first = MapText.preview({ entity: "burg" }, 20, "seed-a");
    expect(MapText.preview({ entity: "burg" }, 20, "seed-a")).toEqual(first);
    expect(MapText.preview({ entity: "burg" }, 20, "seed-b")).not.toEqual(first);
    expect(random).not.toHaveBeenCalled();
    random.mockRestore();
  });

  it("generates diverse Chinese names for each supported entity without duplicate generics", () => {
    for (const base of resourcePackSchema.parse(chinese).lexicons) {
      const used = new Set<string>();
      const random = Alea(base.id);
      for (let i = 0; i < 80; i++) {
        const name = generateLexiconName(base, random, used);
        expect(name, base.id).toBeDefined();
        expect(name).toMatch(/\p{Script=Han}/u);
        expect(name).not.toMatch(/湖湖|山山|河河|城城|镇镇|泽泽|岭岭/);
      }
      expect(used.size).toBe(80);
    }
  });

  it("reserves loaded and manually entered names before generating new ones", () => {
    MapText.install(
      resourcePackSchema.parse({
        format: "fmg-text-resources",
        version: 1,
        id: "custom.loaded",
        name: "保存后的词库",
        language: "zh-CN",
        lexicons: [
          {
            id: "custom.names",
            name: "城镇",
            language: "zh-CN",
            entities: ["burg"],
            samples: ["临川", "白麓"],
            strategies: [{ kind: "sample" }]
          }
        ]
      })
    );
    MapText.reserveNames("burg", ["临川"]);
    expect(MapText.name({ entity: "burg", rule: { lexicon: "custom.names" } }, undefined, Alea("loaded"))).toBe("白麓");
    expect(
      MapText.name({ entity: "burg", rule: { lexicon: "custom.names" } }, undefined, Alea("loaded"))
    ).toBeUndefined();
  });

  it("retains built-in fallback when all packs are disabled", () => {
    MapText.settings.disabled = MapText.packs().map(pack => pack.id);
    expect(MapText.term("biome.tundra")).toBe("Tundra");
    expect(MapText.missing.has("zh-CN:terms:biome.tundra")).toBe(true);
  });

  it("samples complete names, enforces weights, exclusions and exhaustion", () => {
    const base = lexiconSchema.parse({
      id: "test",
      name: "测试",
      language: "zh",
      entities: ["river"],
      strategies: [{ kind: "sample" }],
      samples: [{ text: "禁河", weight: 0 }, "清溪", "长河"],
      forbidden: ["长"]
    });
    const used = new Set<string>();
    expect(generateLexiconName(base, Alea("test"), used)).toBe("清溪");
    expect(generateLexiconName(base, Alea("test"), used)).toBeUndefined();
    expect(joinName("清溪", "河", ["溪", "江", "河"])).toBe("清溪");
    expect(joinName("镜湖", "湖")).toBe("镜湖");
  });
});
