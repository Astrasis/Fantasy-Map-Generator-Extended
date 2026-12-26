import { burgNameOrigin } from "@/model/political/burg-name-origin";
import type { Burg } from "@/model/political/burgs-generator";
import { MapText } from "@/model/text-resources/resources";
import type { Lexicon } from "@/model/text-resources/schema";
import { getPeople } from "@/model/units";
import { Dialog } from "@/ui/dialog/dialog";
import type {
  BurgDetail,
  BurgSummary,
  CultureSummary,
  LexiconSummary,
  MapContextSnapshot,
  ProvinceSummary,
  QueryCommand,
  QueryResult,
  StateSummary
} from "@/utils/map-mcp-protocol";
import { DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT } from "@/utils/map-mcp-protocol";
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
    rivers: pack.rivers ?? []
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

export function burgPeople(world: MapWorld, rawPopulation = 0): number {
  const { scale, urbanization } = world.map.units.population;
  const value = rn(rawPopulation * scale * urbanization.rate);
  return Number.isFinite(value) && value >= 0 ? Math.min(value, 1_000_000_000) : 0;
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
  return {
    ...toBurgSummary(world, burg),
    group: burg.group ?? "",
    type: burg.type ?? "Generic",
    nameOrigin: burgNameOrigin(burg),
    customLabel: burg.label?.text !== undefined && burg.label.text !== burg.name,
    x: typeof burg.x === "number" && Number.isFinite(burg.x) ? rn(burg.x, 2) : 0,
    y: typeof burg.y === "number" && Number.isFinite(burg.y) ? rn(burg.y, 2) : 0,
    cell: Number.isSafeInteger(burg.cell) && burg.cell >= 0 ? burg.cell : 0
  };
}

export function availableBurgLexicons(): Lexicon[] {
  return MapText.lexicons().filter(
    ({ enabled, entities, strategies }) =>
      enabled && entities.includes("burg") && strategies.some(strategy => strategy.weight > 0)
  );
}

export function listLexiconSummaries(): LexiconSummary[] {
  return availableBurgLexicons()
    .slice(0, 256)
    .map(({ id, name, language, style }) => ({ id, name, language, style: style ?? "default" }));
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
  const countLive = (items: { i?: number; removed?: boolean }[]) =>
    items.filter(item => item && Number.isSafeInteger(item.i) && (item.i ?? 0) > 0 && !item.removed).length;
  return {
    mapName: world.map.lore?.name ?? "",
    seed: String(world.map.seed ?? ""),
    busy,
    viewOnly: Boolean(world.map.viewOnly),
    counts: {
      states: countLive(world.states),
      provinces: countLive(world.provinces),
      cultures: countLive(world.cultures),
      burgs: countLive(world.burgs),
      rivers: world.rivers.filter(river => river && Number.isSafeInteger(river.i)).length
    },
    activeBurg: openBurg ? toBurgSummary(world, openBurg) : null,
    selectedBurgs,
    lexicons: listLexiconSummaries()
  };
}

function readOverview(world: MapWorld): Extract<QueryResult, { scope: "overview" }> {
  const states: StateSummary[] = world.states.flatMap(state => {
    if (!state || !Number.isSafeInteger(state.i) || state.i <= 0 || state.removed) return [];
    const cultureNum = Number.isSafeInteger(state.culture) && (state.culture ?? 0) >= 0 ? (state.culture ?? 0) : 0;
    const capitalNum = Number.isSafeInteger(state.capital) && (state.capital ?? 0) > 0 ? state.capital! : 0;
    const rawPop = getPeople(state.rural ?? 0, state.urban ?? 0);
    const population =
      Number.isFinite(rawPop) && rawPop >= 0 ? Math.min(Math.round(rawPop), Number.MAX_SAFE_INTEGER) : 0;
    return [
      {
        id: `state:${state.i}`,
        name: state.name || "",
        fullName: state.fullName || state.name || "",
        form: state.form || "",
        cultureId: `culture:${cultureNum}`,
        capitalId: isLivingBurg(world, capitalNum) ? `burg:${capitalNum}` : null,
        burgs: Number.isSafeInteger(state.burgs) && (state.burgs ?? 0) >= 0 ? (state.burgs ?? 0) : 0,
        population
      }
    ];
  });
  const provinces: ProvinceSummary[] = world.provinces.flatMap(province => {
    if (!province || !Number.isSafeInteger(province.i) || province.i <= 0 || province.removed) return [];
    const stateNum = Number.isSafeInteger(province.state) && (province.state ?? 0) >= 0 ? (province.state ?? 0) : 0;
    const capitalNum = Number.isSafeInteger(province.burg) && (province.burg ?? 0) > 0 ? province.burg! : 0;
    return [
      {
        id: `province:${province.i}`,
        name: province.name || "",
        fullName: province.fullName || province.name || "",
        stateId: `state:${stateNum}`,
        capitalId: isLivingBurg(world, capitalNum) ? `burg:${capitalNum}` : null
      }
    ];
  });
  const cultures: CultureSummary[] = world.cultures.flatMap(culture => {
    if (!culture || !Number.isSafeInteger(culture.i) || culture.i < 0 || culture.removed) return [];
    return [{ id: `culture:${culture.i}`, name: culture.name || "", type: culture.type || "Generic" }];
  });
  return { scope: "overview", states, provinces, cultures, lexicons: listLexiconSummaries() };
}

export function executeQuery(
  world: MapWorld,
  command: QueryCommand,
  effectiveSelectionIds: readonly number[],
  resolveSelection: (id: string) => number[] | "UNKNOWN_SELECTION" | "STALE_SELECTION",
  freezeIds: (ids: number[]) => string | "CAPACITY" | "NOT_SELECTED"
): QueryResult {
  if (options.app.mode) return { error: "MAP_BUSY" };
  const scope = command.scope ?? "burgs";
  if (scope === "overview") return readOverview(world);

  let candidates: (Burg & { name: string })[];
  if (command.selectionId !== undefined) {
    const resolved = resolveSelection(command.selectionId);
    if (resolved === "UNKNOWN_SELECTION" || resolved === "STALE_SELECTION") return { error: resolved };
    candidates = resolved.flatMap(id => {
      const burg = isLivingBurg(world, id);
      return burg ? [burg] : [];
    });
  } else if (scope === "selection") {
    candidates = effectiveSelectionIds.flatMap(id => {
      const burg = isLivingBurg(world, id);
      return burg ? [burg] : [];
    });
  } else if (command.ids !== undefined) {
    const seen = new Set<number>();
    candidates = [];
    for (const key of command.ids) {
      const id = Number(key.slice(5));
      if (seen.has(id)) continue;
      seen.add(id);
      const burg = isLivingBurg(world, id);
      if (burg) candidates.push(burg);
    }
  } else {
    candidates = world.burgs.filter((burg): burg is Burg & { name: string } =>
      Boolean(burg && Number.isSafeInteger(burg.i) && burg.i > 0 && !burg.removed && typeof burg.name === "string")
    );
  }

  const stateFilter = command.stateId === undefined ? undefined : Number(command.stateId.slice(6));
  const cultureFilter = command.cultureId === undefined ? undefined : Number(command.cultureId.slice(8));
  const needle = command.query?.normalize("NFC").trim().toLowerCase();

  const filtered = candidates.filter(burg => {
    if (stateFilter !== undefined && (burg.state ?? 0) !== stateFilter) return false;
    if (cultureFilter !== undefined && (burg.culture ?? 0) !== cultureFilter) return false;
    if (command.portOnly && !burg.port) return false;
    if (command.capitalOnly && !burg.capital) return false;
    if (needle && !burg.name.normalize("NFC").toLowerCase().includes(needle)) return false;
    return true;
  });

  let selectionId: string | undefined;
  if (command.freezeSelection) {
    const frozen = freezeIds(filtered.map(burg => burg.i));
    if (frozen === "CAPACITY" || frozen === "NOT_SELECTED") return { error: frozen };
    selectionId = frozen;
  }

  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  const page = filtered.slice(offset, offset + limit).map(burg => toBurgDetail(world, burg));
  return {
    scope,
    total: filtered.length,
    offset,
    limit,
    burgs: page,
    ...(selectionId ? { selectionId, lexicons: listLexiconSummaries() } : {})
  };
}
