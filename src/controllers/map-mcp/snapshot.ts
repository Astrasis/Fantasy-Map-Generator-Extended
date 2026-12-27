import type { Feature } from "@/model/physical/features-generator";
import type { River } from "@/model/physical/river-generator";
import { burgNameOrigin } from "@/model/political/burg-name-origin";
import type { Burg } from "@/model/political/burgs-generator";
import type { Province } from "@/model/political/provinces-generator";
import type { State } from "@/model/political/states-generator";
import type { Culture } from "@/model/society/cultures-generator";
import type { Religion } from "@/model/society/religions-generator";
import type { Marker } from "@/model/story/markers-generator";
import { MapText } from "@/model/text-resources/resources";
import type { Lexicon, NameEntity } from "@/model/text-resources/schema";
import { Dialog } from "@/ui/dialog/dialog";
import {
  type BurgDetail,
  type BurgSummary,
  type LexiconSummary,
  type LoreSummary,
  MAX_DESCRIPTION_LENGTH,
  type MapContextSnapshot,
  type MapCounts,
  type MapSize,
  safeSlice
} from "@/utils/map-mcp-protocol";
import { findEl } from "@/utils/node-utils";
import { rn } from "@/utils/number-utils";

export function readWorld() {
  if (!globalThis.pack?.cells || !pack.burgs || !globalThis.options?.map) return null;
  return {
    map: options.map,
    cells: pack.cells,
    burgs: pack.burgs,
    states: pack.states ?? [],
    provinces: pack.provinces ?? [],
    cultures: pack.cultures ?? [],
    religions: pack.religions ?? [],
    rivers: pack.rivers ?? [],
    features: pack.features ?? [],
    markers: pack.markers ?? [],
    biomes: pack.biomes ?? []
  };
}

export type MapWorld = NonNullable<ReturnType<typeof readWorld>>;

export function sameWorld(left: MapWorld | null, right: MapWorld | null): boolean {
  return Boolean(left && right && left.map === right.map && left.cells === right.cells && left.burgs === right.burgs);
}

export function getBurgEditor(): HTMLElement | null {
  return findEl("burgEditor");
}

export function isLivingBurg(world: MapWorld, id: number): (Burg & { name: string }) | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const burg = world.burgs[id];
  if (!burg || burg.removed || burg.i !== id || typeof burg.name !== "string") return undefined;
  return burg as Burg & { name: string };
}

export function isLivingState(world: MapWorld, id: number): State | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const state = world.states[id];
  return state && !state.removed && state.i === id ? state : undefined;
}

export function isLivingProvince(world: MapWorld, id: number): Province | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const province = world.provinces[id];
  return province && !province.removed && province.i === id ? province : undefined;
}

export function isLivingCulture(world: MapWorld, id: number): Culture | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const culture = world.cultures[id];
  return culture && !culture.removed && culture.i === id ? culture : undefined;
}

export function isLivingReligion(world: MapWorld, id: number): Religion | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const religion = world.religions[id];
  return religion && !religion.removed && religion.i === id ? religion : undefined;
}

export function isLivingRiver(world: MapWorld, id: number): River | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  return world.rivers.find(river => river && river.i === id);
}

export function isLivingFeature(world: MapWorld, id: number): Feature | undefined {
  if (!Number.isSafeInteger(id) || id <= 0) return undefined;
  const feature = world.features[id];
  if (!feature || feature.i !== id) return undefined;
  if (feature.type !== "ocean" && feature.type !== "island" && feature.type !== "lake") return undefined;
  return feature;
}

export function isLivingMarker(world: MapWorld, id: number): Marker | undefined {
  if (!Number.isSafeInteger(id) || id < 0) return undefined;
  return world.markers.find(marker => marker && marker.i === id);
}

export function featureLexiconEntity(feature: Pick<Feature, "type" | "subtype">): NameEntity {
  if (feature.type === "lake") return "lake";
  if (feature.type === "ocean") {
    return feature.subtype === "sea" ? "sea" : feature.subtype === "gulf" ? "gulf" : "ocean";
  }
  return feature.subtype === "continent" ? "continent" : "island";
}

export function burgPeople(world: MapWorld, rawPopulation = 0): number {
  const { scale, urbanization } = world.map.units.population;
  const value = rn(rawPopulation * scale * urbanization.rate);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 1_000_000_000) : 0;
}

export function readMapSize(world: MapWorld): MapSize {
  const width = world.map.graph?.width;
  const height = world.map.graph?.height;
  return {
    width: typeof width === "number" && Number.isFinite(width) && width >= 0 ? rn(width, 2) : 0,
    height: typeof height === "number" && Number.isFinite(height) && height >= 0 ? rn(height, 2) : 0
  };
}

export function readLore(world: MapWorld): LoreSummary {
  const lore = world.map.lore;
  const calendar = lore?.calendar;
  const year = typeof calendar?.year === "number" && Number.isFinite(calendar.year) ? Math.round(calendar.year) : 0;
  return {
    name: typeof lore?.name === "string" ? lore.name : "",
    description: typeof lore?.description === "string" ? safeSlice(lore.description, MAX_DESCRIPTION_LENGTH) : "",
    year,
    era: typeof calendar?.era === "string" ? calendar.era : "",
    eraShort: typeof calendar?.eraShort === "string" ? calendar.eraShort : ""
  };
}

export function readCounts(world: MapWorld): MapCounts {
  const countLive = (items: { i?: number; removed?: boolean }[]) =>
    items.filter(item => item && Number.isSafeInteger(item.i) && (item.i ?? 0) > 0 && !item.removed).length;
  return {
    states: countLive(world.states),
    provinces: countLive(world.provinces),
    cultures: countLive(world.cultures),
    burgs: countLive(world.burgs),
    rivers: world.rivers.filter(river => river && Number.isSafeInteger(river.i)).length,
    religions: countLive(world.religions),
    features: world.features.filter(
      feature =>
        feature &&
        Number.isSafeInteger(feature.i) &&
        feature.i > 0 &&
        (feature.type === "ocean" || feature.type === "island" || feature.type === "lake")
    ).length,
    markers: world.markers.filter(marker => marker && Number.isSafeInteger(marker.i) && marker.i >= 0).length
  };
}

export function toBurgSummary(world: MapWorld, burg: Burg & { name: string }): BurgSummary {
  const stateNum = Number.isSafeInteger(burg.state) && (burg.state ?? 0) >= 0 ? (burg.state ?? 0) : 0;
  const state = world.states[stateNum];
  const stateName = state && !state.removed ? state.fullName || state.name || "" : "";
  const cultureNum = Number.isSafeInteger(burg.culture) && (burg.culture ?? 0) >= 0 ? (burg.culture ?? 0) : 0;
  const culture = world.cultures[cultureNum];
  const cultureName = culture && !culture.removed ? culture.name || "" : "";
  return {
    id: `burg:${burg.i}`,
    name: burg.name,
    population: burgPeople(world, burg.population ?? 0),
    stateId: `state:${stateNum}`,
    stateName,
    cultureId: `culture:${cultureNum}`,
    cultureName,
    capital: Boolean(burg.capital),
    port: Boolean(burg.port),
    locked: Boolean(burg.lock)
  };
}

export function toBurgDetail(world: MapWorld, burg: Burg & { name: string }): BurgDetail {
  const cell = Number.isSafeInteger(burg.cell) && burg.cell >= 0 ? burg.cell : 0;
  const provNum = world.cells.province?.[cell] ?? 0;
  const portNum = Number.isSafeInteger(burg.port) && (burg.port ?? 0) > 0 ? burg.port! : 0;
  return {
    ...toBurgSummary(world, burg),
    group: burg.group ?? "",
    type: burg.type ?? "Generic",
    nameOrigin: burgNameOrigin(burg),
    customLabel: burg.label?.text !== undefined && burg.label.text !== burg.name,
    x: typeof burg.x === "number" && Number.isFinite(burg.x) ? rn(burg.x, 2) : 0,
    y: typeof burg.y === "number" && Number.isFinite(burg.y) ? rn(burg.y, 2) : 0,
    cell,
    provinceId: provNum > 0 && isLivingProvince(world, provNum) ? `province:${provNum}` : null,
    provinceCapital: world.provinces.some(
      province => province && !province.removed && province.i > 0 && province.burg === burg.i
    ),
    portWaterId: portNum > 0 ? `feature:${portNum}` : null,
    buildings: {
      citadel: Boolean(burg.citadel),
      plaza: Boolean(burg.plaza),
      shanty: Boolean(burg.shanty),
      temple: Boolean(burg.temple),
      walls: Boolean(burg.walls)
    },
    hasNote: Boolean(burg.note)
  };
}

export function availableLexicons(entity?: NameEntity): Lexicon[] {
  return MapText.lexicons().filter(
    ({ enabled, entities, strategies }) =>
      enabled && (!entity || entities.includes(entity)) && strategies.some(strategy => strategy.weight > 0)
  );
}

export function availableBurgLexicons(): Lexicon[] {
  return availableLexicons("burg");
}

export function listLexiconSummaries(entity?: NameEntity): LexiconSummary[] {
  return availableLexicons(entity)
    .slice(0, 256)
    .map(({ id, name, language, style, entities }) => ({
      id,
      name,
      language,
      style: style ?? "default",
      entities: [...entities]
    }));
}

export function readOpenBurgId(world: MapWorld, retiredEditors: WeakSet<HTMLElement>): number | null {
  if (options.app.mode) return null;
  const editor = getBurgEditor();
  if (!editor || retiredEditors.has(editor) || !Dialog.isOpen("burgEditor")) return null;
  if (editor.closest("[hidden], .dialog-minimized")) return null;
  const { visibility } = getComputedStyle(editor);
  if (visibility === "hidden" || visibility === "collapse") return null;
  for (let element: HTMLElement | null = editor; element; element = element.parentElement) {
    const style = getComputedStyle(element);
    if (style.display === "none" || style.opacity === "0") return null;
  }
  const id = Number(editor.dataset.burgId);
  return isLivingBurg(world, id) ? id : null;
}

export function readSnapshot(
  world: MapWorld,
  retiredEditors: WeakSet<HTMLElement>,
  selectedIds: readonly number[]
): MapContextSnapshot {
  const busy = Boolean(options.app.mode);
  const openId = busy ? null : readOpenBurgId(world, retiredEditors);
  const openBurg = openId ? isLivingBurg(world, openId) : undefined;
  const selectedBurgs = busy
    ? []
    : selectedIds.flatMap(id => {
        const burg = isLivingBurg(world, id);
        return burg ? [toBurgSummary(world, burg)] : [];
      });
  return {
    mapName: world.map.lore?.name ?? "",
    seed: String(world.map.seed ?? ""),
    busy,
    viewOnly: Boolean(world.map.viewOnly),
    counts: readCounts(world),
    activeBurg: openBurg ? toBurgSummary(world, openBurg) : null,
    selectedBurgs,
    lexicons: listLexiconSummaries(),
    mapSize: readMapSize(world)
  };
}

export { executeQuery } from "./queries";
