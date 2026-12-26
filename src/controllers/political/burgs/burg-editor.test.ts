// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/renderers/layers", () => ({ Layers: { show: vi.fn(), draw: vi.fn() } }));
vi.mock("@/ui/tooltips", () => ({ tip: vi.fn(), clearMainTip: vi.fn(), loadingTip: { start: vi.fn(), end: vi.fn() } }));
vi.mock("@/ui/map/viewbox-events", () => ({ applyDefaultViewboxEvents: vi.fn() }));
vi.mock("@/controllers", () => ({ Controllers: {} }));
vi.mock("@/renderers/draw-emblems", () => ({ removeEmblem: vi.fn() }));
vi.mock("@/renderers/emblems/renderer", () => ({ EmblemRenderer: { trigger: vi.fn() } }));
vi.mock("@/ui/dialog/dialog-helpers", async importActual => ({
  noteButton: (await importActual<typeof import("@/ui/dialog/dialog-helpers")>()).noteButton
}));

import { Production } from "@/model/economy/production-generator";
import { burgNameOrigin } from "@/model/political/burg-name-origin";
import { Burgs } from "@/model/political/burgs-generator";
import { Names } from "@/model/society/names-generator";
import { Dialog } from "@/ui/dialog/dialog";
import { BurgEditor } from "./burg-editor";

const preview = "https://watabou.github.io/city-generator/?seed=1&size=55&preview=1";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

it("does not reparent a loaded preview when opening or closing the dialog", () => {
  document.body.innerHTML = '<div id="dialogs"></div><svg id="labels"></svg><svg id="burgIcons"></svg>';
  options.app.mode = null;
  vi.stubGlobal("grid", { cells: { temp: [20] } });
  vi.stubGlobal("pack", {
    burgs: [null, { i: 1, cell: 0, state: 0, name: "Polmabas", group: "city", population: 10 }],
    cells: { province: [0], g: [0], h: [30] },
    states: [{ name: "Neutrals" }],
    cultures: []
  });
  Object.assign(Burgs, { getPreview: () => ({ link: preview, preview }) });
  Object.assign(Production, { getBurgProduction: () => ({}) });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

  const reparentedPreviews: string[] = [];
  const append = HTMLElement.prototype.append;
  vi.spyOn(HTMLElement.prototype, "append").mockImplementation(function (this: HTMLElement, ...nodes) {
    for (const node of nodes) {
      if (node instanceof HTMLElement && node.id === "burgEditor")
        reparentedPreviews.push(...Array.from(node.querySelectorAll("iframe"), frame => frame.src));
    }
    return append.apply(this, nodes);
  });

  BurgEditor.open(1);

  expect(reparentedPreviews).toEqual([]);
  expect(Dialog.isOpen("burgEditor")).toBe(true);
  expect(document.querySelector<HTMLInputElement>("#burgName")!.value).toBe("Polmabas");
  const frames = document.querySelectorAll<HTMLIFrameElement>(".dialog-window #burgPreviewObject iframe");
  expect(frames).toHaveLength(1);
  expect(frames[0].src).toBe(preview);

  Dialog.close("burgEditor");

  expect(reparentedPreviews).toEqual([]);
  expect(document.getElementById("burgEditor")).toBeNull();
});

it("preserves manual provenance when random or culture name regeneration falls back to the existing name", () => {
  document.body.innerHTML = '<div id="dialogs"></div><svg id="labels"></svg><svg id="burgIcons"></svg>';
  options.app.mode = null;
  const burg = { i: 1, cell: 0, state: 0, culture: 1, name: "Handwritten", group: "city", population: 10 };
  vi.stubGlobal("grid", { cells: { temp: [20] } });
  vi.stubGlobal("pack", {
    burgs: [null, burg],
    cells: { province: [0], g: [0], h: [30] },
    states: [{ name: "Neutrals" }],
    cultures: [
      { i: 0, name: "Wildlands" },
      { i: 1, name: "Riverfolk" }
    ]
  });
  Object.assign(Burgs, { getPreview: () => ({ link: preview, preview }) });
  Object.assign(Production, { getBurgProduction: () => ({}) });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);

  Burgs.rename(1, "Handwritten");
  expect(burgNameOrigin(burg)).toBe("manual");

  BurgEditor.open(1);
  const resolveSpy = vi.spyOn(Names, "resolveResourceName").mockReturnValue({ kind: "preserved", name: "Handwritten" });

  document.getElementById("burgNameReRandom")!.click();
  expect(burg.name).toBe("Handwritten");
  expect(burgNameOrigin(burg)).toBe("manual");

  document.getElementById("burgNameReCulture")!.click();
  expect(burg.name).toBe("Handwritten");
  expect(burgNameOrigin(burg)).toBe("manual");

  resolveSpy.mockReturnValue({ kind: "generated", name: "NewRiver" });
  document.getElementById("burgNameReCulture")!.click();
  expect(burg.name).toBe("NewRiver");
  expect(burgNameOrigin(burg)).toBe("generated");

  Dialog.close("burgEditor");
});
