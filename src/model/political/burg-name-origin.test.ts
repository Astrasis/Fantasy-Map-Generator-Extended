import Alea from "alea";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Change } from "@/controllers/assistant/change";
import { World } from "@/controllers/assistant/world";
import { Routes } from "@/model/economy/routes-generator";
import { Pack } from "@/model/graph/pack-generator";
import { Cultures } from "@/model/society/cultures-generator";
import { Names } from "@/model/society/names-generator";
import { Population } from "@/model/society/population-generator";
import { defaultTextSettings } from "@/model/text-resources/schema";
import { burgNameOrigin, markGeneratedBurgName, restoreBurgNameOrigin } from "./burg-name-origin";
import { Burgs } from "./burgs-generator";
import { Emblems } from "./emblems-generator";

beforeEach(() => {
  const i = Array.from({ length: 10 }, (_, i) => i);
  const p = i.map(x => [x * 250, 10]);
  const empty = i.map(() => 0);
  vi.stubGlobal("pack", {
    burgs: [0],
    cells: {
      i,
      p,
      s: i.map(() => 100),
      culture: i.map(() => 1),
      h: i.map(() => 30),
      f: empty,
      state: empty,
      religion: empty,
      haven: [],
      r: empty,
      biome: empty,
      pop: empty,
      burg: new Uint16Array(i.length),
      routes: {}
    },
    states: [{ i: 0 }],
    religions: [{ i: 0 }],
    provinces: [],
    markets: [],
    rivers: []
  });
  vi.stubGlobal("grid", { cells: { temp: [] } });
  vi.stubGlobal("options", {
    generation: { states: { limit: 1 }, burgs: { limit: 1 } },
    map: { graph: { width: 2300, height: 100 }, burgs: { groups: [] }, textResources: defaultTextSettings() }
  });
  vi.spyOn(Math, "random").mockImplementation(Alea("burg-name-origin"));
  vi.spyOn(Names, "getCultureShort").mockReturnValue("Short Name");
  vi.spyOn(Names, "getCulture").mockReturnValue("Generated Name");
  vi.spyOn(Emblems, "generate").mockImplementation(() => ({ t1: "argent" }));
  vi.spyOn(Emblems, "getShield").mockReturnValue("heater");
  vi.spyOn(Routes, "connect").mockReturnValue(undefined);
  vi.spyOn(Routes, "regenerate").mockImplementation(() => {});
  vi.spyOn(Population, "rankCells").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("tracks the exact name on the same object and supports restoring provenance", () => {
  const oldBurg = { i: 1, name: "Vel" };
  expect(burgNameOrigin(oldBurg)).toBe("unknown");
  markGeneratedBurgName(oldBurg);
  expect(burgNameOrigin(oldBurg)).toBe("generated");
  restoreBurgNameOrigin(oldBurg, "manual");
  expect(burgNameOrigin(oldBurg)).toBe("manual");
  restoreBurgNameOrigin(oldBurg, "unknown");
  expect(burgNameOrigin(oldBurg)).toBe("unknown");
  expect(JSON.stringify(oldBurg)).toBe(JSON.stringify({ i: 1, name: "Vel" }));
  markGeneratedBurgName(oldBurg);
  expect(burgNameOrigin(structuredClone(oldBurg))).toBe("unknown");
  oldBurg.name = "Orn";
  expect(burgNameOrigin(oldBurg)).toBe("unknown");
});

it("marks generated capitals, towns and newly founded burgs", () => {
  Burgs.generate();
  const [, capital, town] = pack.burgs;
  expect(capital).toMatchObject({ capital: 1, name: "Short Name" });
  expect(town).toMatchObject({ capital: 0, name: "Generated Name" });
  expect(burgNameOrigin(capital)).toBe("generated");
  expect(burgNameOrigin(town)).toBe("generated");

  const cell = pack.cells.burg.indexOf(0);
  vi.spyOn(Pack, "requireCell").mockReturnValue(cell);
  options.map.textResources = defaultTextSettings("zh-CN");
  const founded = pack.burgs[Burgs.add(...pack.cells.p[cell])];
  expect(founded.name).toMatch(/\p{Script=Han}/u);
  expect(burgNameOrigin(founded)).toBe("generated");
});

it("marks a valid same-text rename as manual, but not a rejected rename", () => {
  const burg = { i: 1, cell: 0, x: 0, y: 10, name: "Vel" };
  pack.burgs.push(burg);
  markGeneratedBurgName(burg);
  expect(() => Burgs.rename(1, " ")).toThrow("must not be empty");
  expect(burgNameOrigin(burg)).toBe("generated");
  Burgs.rename(1, " Vel ");
  expect(burg.name).toBe("Vel");
  expect(burgNameOrigin(burg)).toBe("manual");
});

it("marks new regeneration results without claiming a retained lock or an old name from a failed rule", () => {
  const locked = { i: 1, cell: 0, x: 0, y: 10, name: "Imported", lock: true };
  pack.burgs.push(locked, { i: 2, cell: 1, x: 250, y: 10, name: "Handwritten" });
  options.generation.burgs.limit = 4;
  options.map.textResources.entityRules["burg:2"] = { lexicon: "missing" };

  Burgs.regenerate();

  expect(pack.burgs[1]).toBe(locked);
  expect(burgNameOrigin(locked)).toBe("unknown");
  expect(pack.burgs[2].name).toBe("Handwritten");
  expect(burgNameOrigin(pack.burgs[2])).toBe("unknown");
  expect(burgNameOrigin(pack.burgs[3])).toBe("generated");
});

it("keeps assistant previews on draft identities and marks replayed assistant renames manual", () => {
  const burg = { i: 1, cell: 0, x: 0, y: 10, name: "Vel" };
  pack.burgs.push(burg);
  markGeneratedBurgName(burg);
  const live = World.live();
  const draft = live.draft();
  draft.asLive(() => Burgs.rename(1, "Saltmere"));
  const change = new Change(Change.record(live, draft).map(row => ({ ...row, entity: "Burg: Vel" })));

  expect(burg.name).toBe("Vel");
  expect(burgNameOrigin(burg)).toBe("generated");
  expect(burgNameOrigin(draft.pack.burgs[1])).toBe("manual");
  change.writeTo(live.draft(), "after");
  expect(burgNameOrigin(burg)).toBe("generated");

  change.writeTo(live, "after");
  expect(burg.name).toBe("Saltmere");
  expect(burgNameOrigin(burg)).toBe("manual");
  change.writeTo(live, "before");
  expect(burg.name).toBe("Vel");
  expect(burgNameOrigin(burg)).toBe("manual");
});

it("preserves burg object identity and manual provenance when Cultures.regenerate updates burg cultures", () => {
  const burg = { i: 1, cell: 2, x: 500, y: 10, name: "Handcrafted", culture: 1 };
  pack.burgs.push(burg);
  pack.cells.culture[2] = 3;
  Burgs.rename(1, "Handcrafted");
  expect(burgNameOrigin(burg)).toBe("manual");

  vi.spyOn(Cultures, "generate").mockImplementation(() => {});
  vi.spyOn(Cultures, "expand").mockImplementation(() => {});
  const originalArray = pack.burgs;
  Cultures.regenerate();

  expect(pack.burgs).toBe(originalArray);
  expect(pack.burgs[1]).toBe(burg);
  expect(burg.culture).toBe(3);
  expect(burgNameOrigin(burg)).toBe("manual");
});
