// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { Names } from "@/model/society/names-generator";
import { MapText } from "@/model/text-resources/resources";
import { defaultTextSettings } from "@/model/text-resources/schema";
import { LoreEditor } from "./lore-editor";

vi.mock("@/ui/dialog/dialog", () => ({
  Dialog: {
    closeAll: vi.fn(),
    open: vi.fn(),
    destroy: (id: string) => document.querySelector(`#${id}`)?.remove()
  }
}));
vi.mock("@/ui/pin-icons", () => ({ bindPinIcons: vi.fn() }));
vi.mock("@/utils/i18n", () => ({ t: (value: string) => value }));

beforeEach(() => {
  options = Options.getDefaultOptions();
  options.map.textResources = defaultTextSettings("zh-CN");
  options.map.textResources.entityRules = { map: { lexicon: "missing" }, era: { lexicon: "missing" } };
  options.map.lore.name = "我的手写地图";
  options.map.lore.calendar.era = "我的手写纪元";
  MapText.resetNames();
  vi.spyOn(Options, "save").mockImplementation(() => {});
  document.body.innerHTML = '<div id="dialogs"></div>';
});
afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

it("passes existing lore through the actual regeneration buttons when strict naming fails", () => {
  const mapName = vi.spyOn(Names, "getMapName");
  const era = vi.spyOn(Names, "getEra");
  LoreEditor.open();
  document.querySelector<HTMLButtonElement>("#loreMapNameRegenerate")!.click();
  document.querySelector<HTMLButtonElement>("#loreEraRegenerate")!.click();
  expect(mapName).toHaveBeenCalledWith("我的手写地图");
  expect(era).toHaveBeenCalledWith("我的手写纪元");
  expect(options.map.lore.name).toBe("我的手写地图");
  expect(options.map.lore.calendar.era).toBe("我的手写纪元");
  expect(document.querySelector<HTMLInputElement>("#loreEra")!.value).toBe("我的手写纪元");
});
