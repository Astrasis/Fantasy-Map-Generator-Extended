import { Pack } from "@/model/graph/pack-generator";
import { type Burg, Burgs } from "@/model/political/burgs-generator";
import { Markers } from "@/model/story/markers-generator";
import { getPeople } from "@/model/units";
import {
  type CellCandidate,
  type CultureDetail,
  type CultureSummary,
  DEFAULT_QUERY_LIMIT,
  type FeatureDetail,
  MAX_NOTE_LENGTH,
  MAX_NOTES_LIMIT,
  MAX_QUERY_LIMIT,
  type MarkerDetail,
  type NoteEntityType,
  type NoteItem,
  type PortKind,
  type ProvinceDetail,
  type ProvinceSummary,
  type QueryCommand,
  type QueryResult,
  type ReligionDetail,
  type ReligionSummary,
  type RiverDetail,
  type StateDetail,
  type StateSummary,
  safeSlice,
  utf8ByteLength
} from "@/utils/map-mcp-protocol";
import { rn } from "@/utils/number-utils";
import {
  isLivingBurg,
  isLivingCulture,
  isLivingFeature,
  isLivingProvince,
  isLivingReligion,
  isLivingRiver,
  isLivingState,
  listLexiconSummaries,
  type MapWorld,
  readCounts,
  readLore,
  readMapSize,
  toBurgDetail
} from "./snapshot";

const MAX_NOTES_PAGE_BYTES = 180_000;
const DEFAULT_CELLS_LIMIT = 20;
const DEFAULT_NOTES_LIMIT = 10;

function safePop(rural = 0, urban = 0): number {
  const raw = getPeople(rural, urban);
  return Number.isFinite(raw) && raw >= 0 ? Math.min(Math.round(raw), Number.MAX_SAFE_INTEGER) : 0;
}

function safeNonNeg(value: unknown, max = 1_000_000_000): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(rn(value, 2), max) : 0;
}

function safeInt(value: unknown, max = 1_000_000_000): number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.min(value, max) : 0;
}

function cellCoord(world: MapWorld, cell: number | undefined): [number | null, number | null] {
  if (cell === undefined || !Number.isSafeInteger(cell) || cell < 0) return [null, null];
  const point = world.cells.p?.[cell];
  if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return [null, null];
  return [rn(point[0], 2), rn(point[1], 2)];
}

function pointCoord(
  point: [number, number] | undefined,
  world: MapWorld,
  fallbackCell?: number
): [number | null, number | null] {
  if (point && Number.isFinite(point[0]) && Number.isFinite(point[1])) return [rn(point[0], 2), rn(point[1], 2)];
  return cellCoord(world, fallbackCell);
}

function normalizeNeedle(query: string | undefined): string {
  return query?.normalize("NFC").trim().toLowerCase() ?? "";
}

function matchesText(needle: string, ...fields: (string | undefined)[]): boolean {
  if (!needle) return true;
  return fields.some(field => field?.normalize("NFC").toLowerCase().includes(needle));
}

function parseIdSet(ids: readonly string[] | undefined, prefix: string): Set<number> | undefined {
  if (!ids) return undefined;
  return new Set(ids.map(key => Number(key.slice(prefix.length + 1))));
}

function readOverview(world: MapWorld): Extract<QueryResult, { scope: "overview" }> {
  const states: StateSummary[] = world.states.flatMap(state => {
    if (!state || !Number.isSafeInteger(state.i) || state.i <= 0 || state.removed) return [];
    const cultureNum = safeInt(state.culture);
    const capitalNum = safeInt(state.capital);
    return [
      {
        id: `state:${state.i}`,
        name: state.name || "",
        fullName: state.fullName || state.name || "",
        form: state.form || "",
        cultureId: `culture:${cultureNum}`,
        capitalId: isLivingBurg(world, capitalNum) ? `burg:${capitalNum}` : null,
        burgs: safeInt(state.burgs),
        population: safePop(state.rural ?? 0, state.urban ?? 0)
      }
    ];
  });
  const provinces: ProvinceSummary[] = world.provinces.flatMap(province => {
    if (!province || !Number.isSafeInteger(province.i) || province.i <= 0 || province.removed) return [];
    const stateNum = safeInt(province.state);
    const capitalNum = safeInt(province.burg);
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
  const religions: ReligionSummary[] = world.religions.flatMap(religion => {
    if (!religion || !Number.isSafeInteger(religion.i) || religion.i <= 0 || religion.removed) return [];
    return [
      {
        id: `religion:${religion.i}`,
        name: religion.name || "",
        type: religion.type || "",
        form: religion.form || "",
        cultureId: `culture:${safeInt(religion.culture)}`
      }
    ];
  });
  const burgGroups = (world.map.burgs?.groups ?? [])
    .filter(group => group && !group.removed && typeof group.name === "string" && group.name.length > 0)
    .map(group => group.name);
  const markerTypes = world.map.cultures?.set ? Markers.getConfig().map(config => config.type) : [];
  return {
    scope: "overview",
    states,
    provinces,
    cultures,
    lexicons: listLexiconSummaries(),
    religions,
    lore: readLore(world),
    mapSize: readMapSize(world),
    burgGroups,
    markerTypes,
    counts: readCounts(world)
  };
}

function queryStates(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "states" }> {
  const idSet = parseIdSet(command.ids, "state");
  const cultureFilter = command.cultureId === undefined ? undefined : Number(command.cultureId.slice(8));
  const needle = normalizeNeedle(command.query);
  const items: StateDetail[] = world.states.flatMap(state => {
    if (!state || !Number.isSafeInteger(state.i) || state.i <= 0 || state.removed) return [];
    if (idSet && !idSet.has(state.i)) return [];
    const cultureNum = safeInt(state.culture);
    if (cultureFilter !== undefined && cultureNum !== cultureFilter) return [];
    if (!matchesText(needle, state.name, state.fullName)) return [];
    const capitalNum = safeInt(state.capital);
    const culture = world.cultures[cultureNum];
    const [x, y] = pointCoord(state.pole, world, state.center);
    return [
      {
        id: `state:${state.i}`,
        name: state.name || "",
        fullName: state.fullName || state.name || "",
        form: state.form || "",
        formName: state.formName || "",
        cultureId: `culture:${cultureNum}`,
        cultureName: culture && !culture.removed ? culture.name || "" : "",
        capitalId: isLivingBurg(world, capitalNum) ? `burg:${capitalNum}` : null,
        burgs: safeInt(state.burgs),
        provinces: Array.isArray(state.provinces)
          ? state.provinces.filter(id => isLivingProvince(world, id)).length
          : 0,
        population: safePop(state.rural ?? 0, state.urban ?? 0),
        color: state.color || "",
        locked: Boolean(state.lock),
        customLabel: Boolean(
          state.label?.text && state.label.text !== state.name && state.label.text !== state.fullName
        ),
        hasNote: Boolean(state.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "states", total: items.length, offset, limit, states: items.slice(offset, offset + limit) };
}

function queryProvinces(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "provinces" }> {
  const idSet = parseIdSet(command.ids, "province");
  const stateFilter = command.stateId === undefined ? undefined : Number(command.stateId.slice(6));
  const needle = normalizeNeedle(command.query);
  const items: ProvinceDetail[] = world.provinces.flatMap(province => {
    if (!province || !Number.isSafeInteger(province.i) || province.i <= 0 || province.removed) return [];
    if (idSet && !idSet.has(province.i)) return [];
    const stateNum = safeInt(province.state);
    if (stateFilter !== undefined && stateNum !== stateFilter) return [];
    if (!matchesText(needle, province.name, province.fullName)) return [];
    const capitalNum = safeInt(province.burg);
    const state = world.states[stateNum];
    const [x, y] = pointCoord(province.pole, world, province.center);
    return [
      {
        id: `province:${province.i}`,
        name: province.name || "",
        fullName: province.fullName || province.name || "",
        formName: province.formName || "",
        stateId: `state:${stateNum}`,
        stateName: state && !state.removed ? state.fullName || state.name || "" : "",
        capitalId: isLivingBurg(world, capitalNum) ? `burg:${capitalNum}` : null,
        locked: Boolean(province.lock),
        customLabel: Boolean(
          province.label?.text && province.label.text !== province.name && province.label.text !== province.fullName
        ),
        hasNote: Boolean(province.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "provinces", total: items.length, offset, limit, provinces: items.slice(offset, offset + limit) };
}

function queryCultures(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "cultures" }> {
  const idSet = parseIdSet(command.ids, "culture");
  const needle = normalizeNeedle(command.query);
  const items: CultureDetail[] = world.cultures.flatMap(culture => {
    if (!culture || !Number.isSafeInteger(culture.i) || culture.i < 0 || culture.removed) return [];
    if (idSet && !idSet.has(culture.i)) return [];
    if (!matchesText(needle, culture.name, culture.code)) return [];
    const [x, y] = cellCoord(world, culture.center);
    return [
      {
        id: `culture:${culture.i}`,
        name: culture.name || "",
        code: culture.code || "",
        type: culture.type || "Generic",
        base: safeInt(culture.base, 10_000),
        color: culture.color || "",
        population: safePop(culture.rural ?? 0, culture.urban ?? 0),
        locked: Boolean(culture.lock),
        hasNote: Boolean(culture.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "cultures", total: items.length, offset, limit, cultures: items.slice(offset, offset + limit) };
}

function queryReligions(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "religions" }> {
  const idSet = parseIdSet(command.ids, "religion");
  const cultureFilter = command.cultureId === undefined ? undefined : Number(command.cultureId.slice(8));
  const needle = normalizeNeedle(command.query);
  const items: ReligionDetail[] = world.religions.flatMap(religion => {
    if (!religion || !Number.isSafeInteger(religion.i) || religion.i <= 0 || religion.removed) return [];
    if (idSet && !idSet.has(religion.i)) return [];
    const cultureNum = safeInt(religion.culture);
    if (cultureFilter !== undefined && cultureNum !== cultureFilter) return [];
    if (!matchesText(needle, religion.name, religion.deity ?? undefined, religion.form)) return [];
    const culture = world.cultures[cultureNum];
    const [x, y] = cellCoord(world, religion.center);
    return [
      {
        id: `religion:${religion.i}`,
        name: religion.name || "",
        code: religion.code || "",
        type: religion.type || "",
        form: religion.form || "",
        deity: religion.deity || "",
        cultureId: `culture:${cultureNum}`,
        cultureName: culture && !culture.removed ? culture.name || "" : "",
        expansion: religion.expansion || "",
        population: safePop(religion.rural ?? 0, religion.urban ?? 0),
        color: religion.color || "",
        locked: Boolean(religion.lock),
        hasNote: Boolean(religion.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "religions", total: items.length, offset, limit, religions: items.slice(offset, offset + limit) };
}

function queryRivers(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "rivers" }> {
  const idSet = parseIdSet(command.ids, "river");
  const needle = normalizeNeedle(command.query);
  const items: RiverDetail[] = world.rivers.flatMap(river => {
    if (!river || !Number.isSafeInteger(river.i) || river.i <= 0) return [];
    if (idSet && !idSet.has(river.i)) return [];
    if (!matchesText(needle, river.name, river.type)) return [];
    const cells = Array.isArray(river.cells) ? river.cells : [];
    const midCell = cells.length ? cells[Math.floor(cells.length / 2)] : river.source;
    const [x, y] = cellCoord(world, midCell);
    return [
      {
        id: `river:${river.i}`,
        name: river.name || "",
        type: river.type || "",
        parentId: river.parent && isLivingRiver(world, river.parent) ? `river:${river.parent}` : null,
        basinId: river.basin && isLivingRiver(world, river.basin) ? `river:${river.basin}` : null,
        length: safeNonNeg(river.length),
        discharge: safeNonNeg(river.discharge),
        width: safeNonNeg(river.width),
        cellsCount: cells.length,
        sourceCell: safeInt(river.source),
        mouthCell: safeInt(river.mouth),
        locked: Boolean(river.lock),
        customLabel: Boolean(river.label?.text && river.label.text !== river.name),
        hasNote: Boolean(river.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "rivers", total: items.length, offset, limit, rivers: items.slice(offset, offset + limit) };
}

function queryFeatures(world: MapWorld, command: QueryCommand): Extract<QueryResult, { scope: "features" }> {
  const idSet = parseIdSet(command.ids, "feature");
  const needle = normalizeNeedle(command.query);
  const items: FeatureDetail[] = world.features.flatMap(feature => {
    if (!feature || !Number.isSafeInteger(feature.i) || feature.i <= 0) return [];
    if (feature.type !== "ocean" && feature.type !== "island" && feature.type !== "lake") return [];
    if (idSet && !idSet.has(feature.i)) return [];
    if (command.featureType && feature.type !== command.featureType) return [];
    if (!matchesText(needle, feature.name, feature.subtype)) return [];
    const [x, y] = cellCoord(world, feature.firstCell);
    return [
      {
        id: `feature:${feature.i}`,
        name: feature.name || "",
        type: feature.type,
        subtype: feature.subtype || "",
        land: Boolean(feature.land),
        cells: safeInt(feature.cells),
        area: safeNonNeg(feature.area, Number.MAX_SAFE_INTEGER),
        hasNote: Boolean(feature.note),
        x,
        y
      }
    ];
  });
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return { scope: "features", total: items.length, offset, limit, features: items.slice(offset, offset + limit) };
}

function queryMarkers(world: MapWorld, command: QueryCommand): QueryResult {
  const idSet = parseIdSet(command.ids, "marker");
  const needle = normalizeNeedle(command.query);
  const typeNeedle = command.markerType?.normalize("NFC").trim().toLowerCase();
  let center: [number, number] | undefined;
  if (command.nearBurgId !== undefined) {
    const burg = isLivingBurg(world, Number(command.nearBurgId.slice(5)));
    if (!burg) return { error: "NOT_FOUND" };
    center = [burg.x, burg.y];
  } else if (command.x !== undefined && command.y !== undefined) {
    center = [command.x, command.y];
  }
  const maxDist2 = command.radius !== undefined ? command.radius ** 2 : Infinity;

  const matched: { detail: MarkerDetail; dist2: number }[] = [];
  for (const marker of world.markers) {
    if (!marker || !Number.isSafeInteger(marker.i) || marker.i < 0) continue;
    if (idSet && !idSet.has(marker.i)) continue;
    if (typeNeedle && marker.type?.toLowerCase() !== typeNeedle) continue;
    if (!matchesText(needle, marker.name, marker.type)) continue;
    const x = Number.isFinite(marker.x) ? rn(marker.x, 2) : 0;
    const y = Number.isFinite(marker.y) ? rn(marker.y, 2) : 0;
    const dist2 = center ? (x - center[0]) ** 2 + (y - center[1]) ** 2 : 0;
    if (center && dist2 > maxDist2) continue;
    matched.push({
      dist2,
      detail: {
        id: `marker:${marker.i}`,
        name: marker.name || "",
        type: marker.type || "",
        icon: marker.icon || "",
        x,
        y,
        cell: safeInt(marker.cell),
        hidden: Boolean(marker.hidden),
        pinned: Boolean(marker.pinned),
        locked: Boolean(marker.lock),
        hasNote: Boolean(marker.note)
      }
    });
  }
  if (center) matched.sort((a, b) => a.dist2 - b.dist2);
  const limit = Math.min(command.limit ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  return {
    scope: "markers",
    total: matched.length,
    offset,
    limit,
    markers: matched.slice(offset, offset + limit).map(entry => entry.detail)
  };
}

function stripTags(html: string): string {
  return html.replace(/<[^>]*>/g, " ");
}

function queryNotes(world: MapWorld, command: QueryCommand, allowNotes: boolean): QueryResult {
  if (!allowNotes) return { error: "FORBIDDEN" };
  const idFilter = command.ids ? new Set(command.ids) : undefined;
  const needle = normalizeNeedle(command.query);
  const raw: { id: string; entityType: NoteEntityType; name: string; html: string }[] = [];

  const push = (entityType: NoteEntityType, id: string, name: string, note: string | undefined) => {
    if (!note) return;
    if (command.entityType && command.entityType !== entityType) return;
    if (idFilter && !idFilter.has(id)) return;
    if (needle && !matchesText(needle, name, stripTags(note))) return;
    raw.push({ id, entityType, name, html: note });
  };

  for (const burg of world.burgs) {
    if (burg && isLivingBurg(world, burg.i)) push("burg", `burg:${burg.i}`, burg.name || "", burg.note);
  }
  for (const state of world.states) {
    if (state && isLivingState(world, state.i)) {
      push("state", `state:${state.i}`, state.fullName || state.name || "", state.note);
    }
  }
  for (const province of world.provinces) {
    if (province && isLivingProvince(world, province.i)) {
      push("province", `province:${province.i}`, province.fullName || province.name || "", province.note);
    }
  }
  for (const culture of world.cultures) {
    if (culture && isLivingCulture(world, culture.i))
      push("culture", `culture:${culture.i}`, culture.name || "", culture.note);
  }
  for (const religion of world.religions) {
    if (religion && isLivingReligion(world, religion.i)) {
      push("religion", `religion:${religion.i}`, religion.name || "", religion.note);
    }
  }
  for (const river of world.rivers) {
    if (river && Number.isSafeInteger(river.i) && river.i > 0)
      push("river", `river:${river.i}`, river.name || "", river.note);
  }
  for (const feature of world.features) {
    if (feature && isLivingFeature(world, feature.i)) {
      push("feature", `feature:${feature.i}`, feature.name || "", feature.note);
    }
  }
  for (const marker of world.markers) {
    if (marker && Number.isSafeInteger(marker.i) && marker.i >= 0) {
      push("marker", `marker:${marker.i}`, marker.name || "", marker.note);
    }
  }

  const limit = Math.min(command.limit ?? DEFAULT_NOTES_LIMIT, MAX_NOTES_LIMIT);
  const offset = command.offset ?? 0;
  const page: NoteItem[] = [];
  let bytes = 0;
  for (const entry of raw.slice(offset, offset + limit)) {
    const truncated = entry.html.length > MAX_NOTE_LENGTH;
    const html = truncated ? safeSlice(entry.html, MAX_NOTE_LENGTH) : entry.html;
    const item: NoteItem = {
      id: entry.id,
      entityType: entry.entityType,
      name: entry.name,
      html,
      ...(truncated ? { truncated: true } : {})
    };
    const itemBytes = utf8ByteLength(JSON.stringify(item));
    if (page.length > 0 && bytes + itemBytes > MAX_NOTES_PAGE_BYTES) break;
    bytes += itemBytes;
    page.push(item);
  }
  return { scope: "notes", total: raw.length, offset, limit, notes: page };
}

function safePortWater(world: MapWorld, cell: number): { water: number; kind: PortKind } {
  const haven = world.cells.haven?.[cell] ?? 0;
  const river = world.cells.r?.[cell] ?? 0;
  if (!haven && !river) return { water: 0, kind: "none" };
  try {
    const water = Burgs.getPortWater(cell);
    if (!water || !Number.isSafeInteger(water) || water <= 0) return { water: 0, kind: "none" };
    return { water, kind: haven ? "coast" : "river" };
  } catch {
    return { water: 0, kind: "none" };
  }
}

function cellSafePoint(world: MapWorld, cell: number): [number, number] {
  const [px, py] = world.cells.p[cell];
  const rx = rn(px, 2);
  const ry = rn(py, 2);
  try {
    if (Pack.findCell(rx, ry) === cell) return [rx, ry];
  } catch {
    // Fall back to rounded coordinates when graph is partial in unit tests.
    return [rx, ry];
  }
  return [px, py];
}

function queryCells(world: MapWorld, command: QueryCommand): QueryResult {
  const { cells } = world;
  const limit = Math.min(command.limit ?? DEFAULT_CELLS_LIMIT, MAX_QUERY_LIMIT);
  const offset = command.offset ?? 0;
  if (!cells.p?.length || !cells.h?.length) return { scope: "cells", total: 0, offset, limit, cells: [] };

  let nearBurg: (Burg & { name: string }) | undefined;
  let nearBurgProvinceId = 0;
  if (command.nearBurgId !== undefined) {
    nearBurg = isLivingBurg(world, Number(command.nearBurgId.slice(5)));
    if (!nearBurg) return { error: "NOT_FOUND" };
    nearBurgProvinceId =
      world.provinces.find(province => province && !province.removed && province.i > 0 && province.burg === nearBurg!.i)
        ?.i ?? 0;
  }

  let center: [number, number] | undefined;
  if (command.x !== undefined && command.y !== undefined) center = [command.x, command.y];
  else if (nearBurg) center = [nearBurg.x, nearBurg.y];
  const maxDist2 = command.radius !== undefined ? command.radius ** 2 : Infinity;

  const landOnly = command.landOnly !== false;
  const stateFilter = command.stateId === undefined ? undefined : Number(command.stateId.slice(6));
  const provinceFilter = command.provinceId === undefined ? undefined : Number(command.provinceId.slice(9));
  const cultureFilter = command.cultureId === undefined ? undefined : Number(command.cultureId.slice(8));

  const matches: {
    cell: number;
    dist2: number;
    suitability: number;
    water: number;
    portKind: PortKind;
    canMove?: boolean;
  }[] = [];
  const totalCells = Math.min(cells.p.length, cells.h.length);

  for (let cell = 0; cell < totalCells; cell++) {
    const height = cells.h[cell] ?? 0;
    const land = height >= 20;
    if (landOnly && !land) continue;

    const stateNum = cells.state?.[cell] ?? 0;
    if (stateFilter !== undefined && stateNum !== stateFilter) continue;
    const provinceNum = cells.province?.[cell] ?? 0;
    if (provinceFilter !== undefined && provinceNum !== provinceFilter) continue;
    const cultureNum = cells.culture?.[cell] ?? 0;
    if (cultureFilter !== undefined && cultureNum !== cultureFilter) continue;

    const burgNum = cells.burg?.[cell] ?? 0;
    if (command.freeOfBurg && burgNum !== 0) continue;

    const riverNum = cells.r?.[cell] ?? 0;
    if (command.riverOnly && !riverNum) continue;

    let canMove: boolean | undefined;
    if (nearBurg) {
      canMove =
        land &&
        (burgNum === 0 || burgNum === nearBurg.i) &&
        (!nearBurg.capital || stateNum === (nearBurg.state ?? 0)) &&
        (!nearBurgProvinceId || provinceNum === nearBurgProvinceId);
      if (command.movableOnly && !canMove) continue;
    } else if (command.movableOnly && (!land || burgNum !== 0)) {
      continue;
    }

    const point = cells.p[cell];
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) continue;
    const dist2 = center ? (point[0] - center[0]) ** 2 + (point[1] - center[1]) ** 2 : 0;
    if (center && dist2 > maxDist2) continue;

    const { water, kind: portKind } = land ? safePortWater(world, cell) : { water: 0, kind: "none" as const };
    if (command.portOnly && !water) continue;

    const suitability = Number.isFinite(cells.s?.[cell]) ? cells.s[cell] : 0;
    matches.push({ cell, dist2, suitability, water, portKind, canMove });
  }

  if (center) {
    matches.sort((a, b) => a.dist2 - b.dist2 || b.suitability - a.suitability || a.cell - b.cell);
  } else {
    matches.sort((a, b) => b.suitability - a.suitability || a.cell - b.cell);
  }

  const page: CellCandidate[] = matches
    .slice(offset, offset + limit)
    .map(({ cell, dist2, suitability, water, portKind, canMove }) => {
      const [x, y] = cellSafePoint(world, cell);
      const height = Math.max(0, Math.min(100, cells.h[cell] ?? 0));
      const stateNum = safeInt(cells.state?.[cell] ?? 0);
      const state = world.states[stateNum];
      const provNum = safeInt(cells.province?.[cell] ?? 0);
      const cultureNum = safeInt(cells.culture?.[cell] ?? 0);
      const culture = world.cultures[cultureNum];
      const biomeNum = safeInt(cells.biome?.[cell] ?? 0);
      const biome = world.biomes[biomeNum];
      const riverNum = safeInt(cells.r?.[cell] ?? 0);
      const burgNum = safeInt(cells.burg?.[cell] ?? 0);
      const waterFeature = water > 0 ? world.features[water] : undefined;
      return {
        cell,
        x,
        y,
        ...(center ? { distance: rn(Math.sqrt(dist2), 2) } : {}),
        height,
        land: height >= 20,
        stateId: `state:${stateNum}`,
        stateName: state && !state.removed ? state.fullName || state.name || "" : "",
        provinceId: provNum > 0 && isLivingProvince(world, provNum) ? `province:${provNum}` : null,
        cultureId: `culture:${cultureNum}`,
        cultureName: culture && !culture.removed ? culture.name || "" : "",
        biomeId: `biome:${biomeNum}`,
        biomeName: biome?.name || "",
        riverId: riverNum > 0 && isLivingRiver(world, riverNum) ? `river:${riverNum}` : null,
        burgId: burgNum > 0 && isLivingBurg(world, burgNum) ? `burg:${burgNum}` : null,
        portWaterId: water > 0 ? `feature:${water}` : null,
        portWaterName: waterFeature?.name || "",
        portKind,
        suitability: rn(suitability, 2),
        ...(canMove !== undefined ? { canMoveHere: canMove } : {})
      };
    });

  return { scope: "cells", total: matches.length, offset, limit, cells: page };
}

export function executeQuery(
  world: MapWorld,
  command: QueryCommand,
  effectiveSelectionIds: readonly number[],
  resolveSelection: (id: string) => number[] | "UNKNOWN_SELECTION" | "STALE_SELECTION",
  freezeIds: (ids: number[]) => string | "CAPACITY" | "NOT_SELECTED",
  allowNotes = false
): QueryResult {
  if (options.app.mode) return { error: "MAP_BUSY" };
  const scope = command.scope ?? "burgs";
  switch (scope) {
    case "overview":
      return readOverview(world);
    case "states":
      return queryStates(world, command);
    case "provinces":
      return queryProvinces(world, command);
    case "cultures":
      return queryCultures(world, command);
    case "religions":
      return queryReligions(world, command);
    case "rivers":
      return queryRivers(world, command);
    case "features":
      return queryFeatures(world, command);
    case "markers":
      return queryMarkers(world, command);
    case "lore":
      return { scope: "lore", lore: readLore(world), mapSize: readMapSize(world) };
    case "notes":
      return queryNotes(world, command, allowNotes);
    case "cells":
      return queryCells(world, command);
    case "burgs":
    case "selection":
      break;
  }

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
  const provinceFilter = command.provinceId === undefined ? undefined : Number(command.provinceId.slice(9));
  const cultureFilter = command.cultureId === undefined ? undefined : Number(command.cultureId.slice(8));
  const needle = normalizeNeedle(command.query);

  const filtered = candidates.filter(burg => {
    if (stateFilter !== undefined && (burg.state ?? 0) !== stateFilter) return false;
    if (provinceFilter !== undefined && (world.cells.province?.[burg.cell] ?? 0) !== provinceFilter) return false;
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
    ...(selectionId ? { selectionId, lexicons: listLexiconSummaries("burg") } : {})
  };
}
