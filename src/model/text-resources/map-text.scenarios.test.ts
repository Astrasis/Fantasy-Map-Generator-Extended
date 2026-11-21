import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { Burgs } from "@/model/political/burgs-generator";
import { generateMap, living } from "@/model/real-map.testing";
import { Names } from "@/model/society/names-generator";
import { Catalog } from "@/utils/i18n";
import { MapText } from "./resources";
import { defaultTextSettings, type NameEntity, resourcePackSchema } from "./schema";

beforeEach(() => {
  globalThis.options = Options.getDefaultOptions();
  options.generation.states.limit = 8;
  MapText.resetNames();
  Catalog.use("en", {});
});

afterEach(() => vi.unstubAllGlobals());

const names = (): Record<string, string[]> => ({
  burgs: living(pack.burgs).map(item => item.name || ""),
  states: living(pack.states).map(item => item.fullName || item.name),
  provinces: living(pack.provinces).map(item => item.fullName || item.name),
  cultures: living(pack.cultures).map(item => item.name),
  religions: living(pack.religions).map(item => item.name),
  rivers: pack.rivers.map(item => item.name || ""),
  features: pack.features.filter(Boolean).map(item => item.name || ""),
  routes: pack.routes.map(item => item.name || ""),
  markers: pack.markers.map(item => item.name || ""),
  zones: pack.zones.map(item => item.name || ""),
  journeys: pack.journeys.flatMap(item => [item.name, ...item.segments.map(segment => segment.name)]),
  military: living(pack.states).flatMap(state => state.military?.map(item => item.name) ?? [])
});

describe("map text in real generated worlds", () => {
  it("names a default-size world without exhausting Chinese lexicons", async () => {
    await generateMap({ seed: "default-text-capacity", template: "continents", points: 10000 });
    expect(pack.routes.length).toBeGreaterThan(100);
    expect(MapText.namingStatistics.failed, JSON.stringify(MapText.namingDiagnostics)).toBe(0);
    expect([...MapText.missing]).toEqual([]);
  }, 30000);
  it.each(["classical", "jiangnan", "frontier", "woodland"])(
    "names a default-size world using only the %s style",
    async style => {
      MapText.settings.naming = { language: "zh-CN", style, fallback: "none" };
      await generateMap({ seed: "regional-text-capacity", template: "continents", points: 10000 });
      expect(pack.routes.length).toBeGreaterThan(100);
      expect(MapText.namingStatistics.failed, JSON.stringify(MapText.namingDiagnostics)).toBe(0);
      expect([...MapText.missing]).toEqual([]);
    },
    30000
  );
  it("names a larger world with current-entity reservations", async () => {
    await generateMap({ seed: "large-text-reliability", template: "archipelago", points: 30000 });
    expect(grid.cells.i.length).toBeGreaterThan(25000);
    for (const items of [living(pack.burgs), living(pack.cultures), living(pack.religions), pack.rivers]) {
      const names = items.map(item => item.name).filter(Boolean);
      expect(new Set(names).size).toBe(names.length);
    }
    expect(MapText.namingStatistics.failed, JSON.stringify(MapText.namingDiagnostics)).toBe(0);
  }, 60000);

  it("preserves manual names and deterministic counters through twenty edit and model-save cycles", async () => {
    vi.stubGlobal("location", new URL("http://localhost/?options=default"));
    await generateMap({ seed: "text-edit-save-sequence", points: 3000 });
    const [manual, generated, replay] = living(pack.burgs);
    const resource = resourcePackSchema.parse({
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
          entities: ["burg"],
          samples: ["临川"],
          strategies: [{ kind: "sample" }]
        }
      ]
    });
    MapText.install(resource);
    MapText.settings.entityRules[`burg:${generated.i}`] = { lexicon: "sequence.burg" };
    for (let step = 0; step < 20; step++) {
      const manualName = `手写城${step}`;
      const candidate = `新城${step}`;
      Burgs.rename(manual.i, manualName);
      const base = MapText.settings.packs.find(pack => pack.id === resource.id)!.lexicons[0];
      base.samples = [
        { text: manualName, weight: 100000 },
        { text: candidate, weight: 1 }
      ];
      Burgs.rename(generated.i, Names.generate({ entity: "burg", id: generated.i, culture: generated.culture }));
      expect(pack.burgs[generated.i].name).toBe(candidate);
      const saved = JSON.stringify({ map: options.map, burgs: pack.burgs });
      const request = { entity: "burg" as const, id: replay.i, culture: replay.culture };
      const expected = Names.generate(request);
      await Promise.resolve();
      const restored = JSON.parse(saved);
      Options.applyLoaded(restored.map);
      pack.burgs = restored.burgs;
      MapText.resetNames(false);
      expect(Names.generate(request)).toBe(expected);
      expect(pack.burgs[manual.i].name).toBe(manualName);
      expect(pack.burgs[generated.i].name).toBe(candidate);
    }
    expect(MapText.settings.nameCounters[`burg:${generated.i}`]).toBeGreaterThanOrEqual(20);
  }, 30000);

  for (const template of ["continents", "archipelago", "pangea"]) {
    for (const culture of ["european", "oriental", "highFantasy"]) {
      for (const language of ["zh-CN", "en"]) {
        for (const seed of ["matrix-a", "matrix-b"]) {
          it(`covers ${template}/${culture}/${language}/${seed}`, async () => {
            options.generation.cultures.set = culture;
            MapText.settings.naming.language = language;
            MapText.settings.contentLanguage = language;
            await generateMap({ seed, template, points: 1500 });
            expect(living(pack.burgs).length).toBeGreaterThan(5);
            for (const name of living(pack.burgs).map(burg => burg.name!)) {
              expect(language === "en" ? /^[a-z -]+$/i.test(name) : /^\p{Script=Han}+$/u.test(name), name).toBe(true);
            }
            expect(MapText.namingStatistics.failed).toBe(0);
            expect([...MapText.missing]).toEqual([]);
          });
        }
      }
    }
  }
  for (const ui of ["en", "zh"])
    for (const content of ["en", "zh-CN"])
      for (const naming of ["en", "zh-CN"]) {
        it(`keeps interface ${ui}, content ${content}, names ${naming} independent`, async () => {
          await Catalog.load(ui);
          MapText.settings.contentLanguage = content;
          MapText.settings.naming.language = naming;
          await generateMap({ seed: "language-combinations", points: 1500 });
          expect(Catalog.language).toBe(ui);
          expect(pack.biomes[10].name).toBe(content === "en" ? "Tundra" : "苔原");
          expect(
            living(pack.burgs).every(burg =>
              naming === "en" ? /^[a-z -]+$/i.test(burg.name!) : /^\p{Script=Han}+$/u.test(burg.name!)
            )
          ).toBe(true);
        });
      }
  for (const [template, cultureSet] of [
    ["continents", "european"],
    ["archipelago", "oriental"],
    ["pangea", "highFantasy"]
  ]) {
    it(`generates Chinese text throughout ${template}`, async () => {
      options.generation.cultures.set = cultureSet;
      options.map.lore.calendar.era = Names.getEra();
      await generateMap({ seed: `text-${template}`, template, points: 1500 });
      const generated = names();
      expect(generated.burgs.length).toBeGreaterThan(10);
      for (const [kind, list] of Object.entries(generated)) {
        const english = list.filter(value => /[a-z]{3}/i.test(value));
        expect(english, `${kind} contains English`).toEqual([]);
      }
      expect(
        pack.markers.filter(marker => marker.note && /[a-z]{3}/i.test(marker.note)).map(marker => marker.note)
      ).toEqual([]);
      expect(MapText.missing.size, [...MapText.missing].join("\n")).toBe(0);
      const before = generated.burgs;
      const restored = JSON.parse(JSON.stringify(pack));
      restored.burgs[1].name = "用户自定义城";
      MapText.settings.contentLanguage = "en";
      MapText.refresh([restored]);
      expect(restored.burgs[1].name).toBe("用户自定义城");
      expect(restored.burgs.slice(2).map((burg: { name: string }) => burg.name)).toEqual(
        pack.burgs.slice(2).map(burg => burg.name)
      );
      expect(names().burgs).toEqual(before);
    });
  }

  it("reproduces names with the same seed and supports mixed naming rules", async () => {
    options.map.textResources.naming.language = "en";
    options.map.textResources.entityRules.river = { language: "zh-CN" };
    await generateMap({ seed: "text-mixed", template: "archipelago", points: 1500 });
    const first = names();
    expect(first.burgs.every(name => /^[a-z -]+$/i.test(name))).toBe(true);
    expect(first.rivers.every(name => /\p{Script=Han}/u.test(name))).toBe(true);
    expect(pack.biomes[10].name).toBe("苔原");
    MapText.resetNames();
    await generateMap({ seed: "text-mixed", template: "archipelago", points: 1500 });
    expect(names()).toEqual(first);
    const preview = () =>
      MapText.preview({ entity: "burg" }, 12, "english-preview", (base, min, max, random) =>
        Names.getBase(base, min, max, undefined, random)
      );
    expect(preview()).toEqual(preview());
    expect(preview().every(name => /^[a-z -]+$/i.test(name))).toBe(true);
  });

  it("honors individual entity naming rules during generation", async () => {
    const types: NameEntity[] = ["burg", "state", "province", "culture", "religion"];
    const samples = ["临照城", "南岐", "白岳", "昭阳", "归云教"];
    MapText.install(
      resourcePackSchema.parse({
        format: "fmg-text-resources",
        version: 1,
        id: "test.individual",
        name: "单体命名测试",
        language: "zh-CN",
        lexicons: types.map((entity, i) => ({
          id: `test.${entity}`,
          name: samples[i],
          language: "zh-CN",
          entities: [entity],
          samples: [samples[i]],
          strategies: [{ kind: "sample" }],
          unique: false
        }))
      })
    );
    types.forEach(entity => {
      options.map.textResources.entityRules[`${entity}:1`] = { lexicon: `test.${entity}` };
    });
    await generateMap({ seed: "text-individual", template: "continents", points: 1500 });
    expect([
      pack.burgs[1].name,
      pack.states[1].name,
      pack.provinces[1].name,
      pack.cultures[1].name,
      pack.religions[1].name
    ]).toEqual(samples);
  });

  it("retains English generation and culture-specific names", async () => {
    options.map.textResources = defaultTextSettings();
    await generateMap({ seed: "text-English", points: 1500 });
    expect(living(pack.burgs).some(burg => /[a-z]{3}/i.test(burg.name || ""))).toBe(true);
    expect(pack.biomes[10].name).toBe("Tundra");
    expect(pack.rivers.every(river => river.name)).toBe(true);
  });
});
