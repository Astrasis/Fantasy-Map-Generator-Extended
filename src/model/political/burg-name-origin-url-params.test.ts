// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { focusOn } from "@/services/url-params";
import { burgNameOrigin, markGeneratedBurgName } from "./burg-name-origin";

vi.mock("@/controllers", () => ({ Controllers: {} }));
vi.mock("@/renderers/layers", () => ({ Layers: {} }));
vi.mock("@/services", () => ({ Services: {} }));
vi.mock("@/ui/app-commands", () => ({ App: { applyURLLayers: vi.fn() } }));
vi.mock("@/ui/assistant-bubble", () => ({ toggleAssistant: vi.fn() }));
vi.mock("@/ui/map/canvas", () => ({ fitMapToScreen: vi.fn() }));
vi.mock("@/ui/map/zoom", () => ({ zoomTo: vi.fn() }));
vi.mock("@/ui/tooltips", () => ({ tip: vi.fn() }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});

it.each([
  { linkName: "&name=Vel", referrerName: "", origin: "manual" },
  { linkName: "", referrerName: "&name=Vel", origin: "manual" },
  { linkName: "&name=null", referrerName: "", origin: "generated" },
  { linkName: "", referrerName: "", origin: "generated" }
])("tracks the MFCG link ($linkName) or referrer ($referrerName) as $origin", ({ linkName, referrerName, origin }) => {
  const burg = { i: 1, cell: 0, x: 0, y: 0, name: "Vel", population: 5 };
  vi.stubGlobal("pack", { cells: { t: [0], r: [0] }, burgs: [0, burg] });
  vi.spyOn(document, "referrer", "get").mockReturnValue(`https://example.test/?size=5${referrerName}`);
  history.replaceState(null, "", `/?from=MFCG&size=5${linkName}`);
  markGeneratedBurgName(burg);

  focusOn();

  expect(burg.name).toBe("Vel");
  expect(burgNameOrigin(burg)).toBe(origin);
});
