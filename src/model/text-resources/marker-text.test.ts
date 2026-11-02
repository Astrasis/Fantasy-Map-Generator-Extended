import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { Names } from "@/model/society/names-generator";
import type { Marker } from "@/model/story/markers-generator";
import type { PackedGraph } from "@/types/packed-graph";
import { generateMarkerText } from "./marker-text";
import { MapText } from "./resources";
import { defaultTextSettings, resourcePackSchema } from "./schema";

vi.mock("@/model/units", () => ({ getFriendlyHeight: () => "100m", convertTemperature: () => "20°C" }));

beforeEach(() => {
  vi.stubGlobal("options", Options.getDefaultOptions());
  options.map.textResources = defaultTextSettings("zh-CN");
  vi.stubGlobal("pack", {
    cells: { culture: [0], burg: [0], state: [0], religion: [0], f: [0], r: [0], p: [[0, 0]], g: [0] },
    markers: [],
    burgs: [],
    states: [],
    religions: [],
    features: [],
    rivers: []
  } as unknown as PackedGraph);
  vi.stubGlobal("grid", { cells: { temp: [20] } });
  MapText.resetNames();
  MapText.install(
    resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: "user.markers",
      name: "标记",
      language: "zh-CN",
      lexicons: [
        {
          id: "test.markers",
          name: "标记名",
          language: "zh-CN",
          entities: ["marker", "mountain", "forest"],
          samples: ["临川", "白麓"],
          strategies: [{ kind: "sample" }]
        }
      ]
    })
  );
  for (const entity of ["marker", "mountain", "forest"])
    options.map.textResources.entityRules[entity] = { lexicon: "test.markers" };
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function marker(i: number, name = "", type = "inns", attach = true): Marker {
  const item = { i, type, name, x: 0, y: 0, cell: 0 } as Marker;
  if (attach) pack.markers.push(item);
  return item;
}

it("reserves final displayed names both before attachment and after committing to map data", async () => {
  const first = marker(1, "", "inns", false);
  const second = marker(2, "", "inns", false);
  generateMarkerText(first, 0);
  generateMarkerText(second, 0);
  expect(new Set([first.name, second.name])).toEqual(new Set(["临川客栈", "白麓客栈"]));
  pack.markers.push(first, second);
  await Promise.resolve();
  const third = marker(3, "我的手写客栈");
  generateMarkerText(third, 0);
  expect(third.name).toBe("我的手写客栈");
  expect(MapText.namingStatistics.failed).toBe(1);
  expect(MapText.namingDiagnostics.at(-1)?.reason).toBe("exhausted");
});

it("protects names restored from JSON and releases their old final names after manual renaming", () => {
  const existing = marker(1, "临川客栈");
  vi.stubGlobal("pack", JSON.parse(JSON.stringify(pack)));
  MapText.resetNames(false);
  const next = marker(2);
  generateMarkerText(next, 0);
  expect(next.name).toBe("白麓客栈");
  pack.markers.find(item => item.i === existing.i)!.name = "手写客栈";
  const third = marker(3);
  generateMarkerText(third, 0);
  expect(third.name).toBe("临川客栈");
});

it("keeps fixed party titles out of the proper-name generator", () => {
  const generate = vi.spyOn(Names, "resolveResourceName");
  const item = marker(1, "冒险队", "party");
  generateMarkerText(item, 0);
  expect(item.name).toBe("冒险队");
  expect(item.note).toBe("冒险队目前驻留的位置。");
  expect(generate).not.toHaveBeenCalled();
  expect(MapText.namingStatistics.requests).toBe(0);
  expect(MapText.namingStatistics.failed).toBe(0);
});

it("uses a contextual place title directly and generates a name only when the place is absent", () => {
  const generate = vi.spyOn(Names, "resolveResourceName");
  pack.states.push({ i: 0, name: "南城" } as PackedGraph["states"][number]);
  const first = marker(1, "", "mines");
  generateMarkerText(first, 0);
  expect(first.name).toBe("南城矿场");
  expect(generate).not.toHaveBeenCalled();
  pack.states = [];
  const second = marker(2, "", "mines");
  generateMarkerText(second, 0);
  expect(["临川矿场", "白麓矿场"]).toContain(second.name);
  expect(generate).toHaveBeenCalledTimes(1);
  expect(MapText.namingStatistics.failed).toBe(0);
});

it("uses a valid custom template for live-name deduplication", () => {
  MapText.settings.overrides["zh-CN"] = { terms: {}, templates: { "marker.inns.name": "{name}旅店" } };
  marker(1, "临川旅店");
  const second = marker(2);
  generateMarkerText(second, 0);
  expect(second.name).toBe("白麓旅店");
  const third = marker(3, "保留原完整名称");
  generateMarkerText(third, 0);
  expect(third.name).toBe("保留原完整名称");
  expect(MapText.namingDiagnostics.at(-1)?.rejected.duplicate).toBe(2);
});

it.each(["volcanoes", "sacred-mountains", "sacred-forests"])(
  "keeps final %s names unique with no extra projection randomness",
  type => {
    const random = vi.spyOn(Math, "random").mockReturnValue(0);
    const first = marker(1, "", type);
    const second = marker(2, "", type);
    generateMarkerText(first, 0);
    generateMarkerText(second, 0);
    expect(first.name).not.toBe(second.name);
    expect(random).toHaveBeenCalledTimes(2);
    expect(MapText.namingStatistics.failed).toBe(0);
  }
);
