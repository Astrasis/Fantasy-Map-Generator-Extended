// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { Rivers } from "@/model/physical/river-generator";
import { MapText } from "@/model/text-resources/resources";
import { defaultTextSettings } from "@/model/text-resources/schema";
import { RiverEditor } from "./river-editor";

vi.mock("@/controllers", () => ({ Controllers: {} }));
vi.mock("@/renderers/layers", () => ({ Layers: { show: vi.fn(), isOn: () => true, draw: vi.fn() } }));
vi.mock("@/renderers/draw-rivers", () => ({ setEditedRiver: vi.fn(), redrawRiver: vi.fn() }));
vi.mock("@/ui/tooltips", () => ({ tip: vi.fn(), clearMainTip: vi.fn() }));
vi.mock("@/ui/dialog/dialog", () => ({
  Dialog: {
    closeAll: vi.fn(),
    open: vi.fn(),
    destroy: (id: string) => document.querySelector(`#${id}`)?.remove()
  }
}));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("passes the selected river identity through its culture-name button and preserves a hand-written name on failure", () => {
  vi.stubGlobal("options", Options.getDefaultOptions());
  options.map.textResources = defaultTextSettings("zh-CN");
  options.map.textResources.entityRules["river:7"] = { lexicon: "missing" };
  vi.stubGlobal("pack", {
    rivers: [{ i: 7, mouth: 0, name: "我的手写河名", type: "River", cells: [], tags: [], basin: 7 }],
    cells: { i: [], culture: [0] }
  });
  MapText.resetNames();
  vi.spyOn(Rivers, "getRiverPoints").mockReturnValue([]);
  vi.spyOn(Rivers, "updateWidth").mockImplementation(() => {});
  const getName = vi.spyOn(Rivers, "getName");
  document.body.innerHTML = '<div id="dialogs"></div><svg><g id="debug"></g><path id="river7"></path></svg>';
  Object.assign(document.querySelector("#river7")!, { getTotalLength: () => 20 });
  RiverEditor.open("river7");
  document.querySelector<HTMLElement>("#riverNameCulture")!.click();
  expect(getName).toHaveBeenCalledWith(0, 7);
  expect(pack.rivers[0].name).toBe("我的手写河名");
  expect(document.querySelector<HTMLInputElement>("#riverName")!.value).toBe("我的手写河名");
  expect(MapText.settings.nameCounters["river:7"]).toBe(1);
});
