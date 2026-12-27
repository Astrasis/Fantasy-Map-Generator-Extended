export const MAX_QUERY_LIMIT = 100;
export const DEFAULT_QUERY_LIMIT = 50;
export const MAX_NOTES_LIMIT = 25;
export const MAX_NOTE_LENGTH = 8_000;
export const MAX_DESCRIPTION_LENGTH = 4_000;
export const MAX_REPLY_BYTES = 200_000;
export const MAX_PROPOSAL_OPERATIONS = 100;
export const MAX_PROPOSAL_TARGETS = 100;
export const MAX_PROPOSAL_CHANGES = 400;
export const MAX_PROPOSAL_SKIPS = MAX_PROPOSAL_TARGETS * 2;
export const MAX_BURG_NAME_LENGTH = 100;

export const NAMED_ENTITY_TYPES = ["state", "province", "culture", "religion", "river", "feature", "marker"] as const;
export const NOTE_ENTITY_TYPES = ["burg", ...NAMED_ENTITY_TYPES] as const;
export const BURG_BUILDINGS = ["citadel", "plaza", "shanty", "temple", "walls"] as const;
export const FEATURE_TYPES = ["ocean", "island", "lake"] as const;

const SCOPES = [
  "burgs",
  "selection",
  "overview",
  "states",
  "provinces",
  "cultures",
  "religions",
  "rivers",
  "features",
  "markers",
  "lore",
  "notes",
  "cells"
] as const;
const ORIGINS = ["generated", "manual", "unknown"] as const;
const PORT_KINDS = ["coast", "river", "none"] as const;
const STATUSES = ["pending", "applied", "discarded", "stale", "undone", "unchanged"] as const;
const SKIP_REASONS = ["locked", "manual", "unknown", "label", "exhausted", "unchanged"] as const;
const CHANGE_FIELDS = [
  "name",
  "population",
  "location",
  "port",
  "capital",
  "group",
  "type",
  "culture",
  "buildings",
  "burg",
  "marker",
  "note",
  "lore_name",
  "lore_year",
  "lore_era",
  "lore_description"
] as const;
const OPERATION_KINDS = [
  "set_burg_population",
  "rename_burg",
  "rename_burgs_by_style",
  "rename_entity",
  "rename_entities_by_style",
  "update_burg",
  "set_lore",
  "set_note",
  "move_burg",
  "set_burg_port",
  "add_burg",
  "remove_burg",
  "place_marker",
  "move_marker",
  "remove_marker"
] as const;
const QUERY_ERRORS = [
  "MAP_BUSY",
  "FORBIDDEN",
  "NOT_FOUND",
  "UNKNOWN_SELECTION",
  "STALE_SELECTION",
  "NOT_SELECTED",
  "CAPACITY"
] as const;
const PROPOSAL_ERRORS = [
  "MAP_BUSY",
  "FORBIDDEN",
  "NOT_SELECTED",
  "NOT_FOUND",
  "LOCKED",
  "REQUEST_CONFLICT",
  "UNKNOWN_SELECTION",
  "UNKNOWN_PROPOSAL",
  "UNSUPPORTED_VALUE",
  "UNSUPPORTED_LEXICON",
  "NAMES_EXHAUSTED",
  "CAPACITY",
  "STALE_PROPOSAL",
  "NO_CHANGE"
] as const;

export type NamedEntityType = (typeof NAMED_ENTITY_TYPES)[number];
export type NoteEntityType = (typeof NOTE_ENTITY_TYPES)[number];
export type BurgBuilding = (typeof BURG_BUILDINGS)[number];
export type FeatureKind = (typeof FEATURE_TYPES)[number];
export type QueryScope = (typeof SCOPES)[number];
export type NameOrigin = (typeof ORIGINS)[number];
export type PortKind = (typeof PORT_KINDS)[number];
export type ProposalStatus = (typeof STATUSES)[number];
export type SkipReason = (typeof SKIP_REASONS)[number];
export type ChangeField = (typeof CHANGE_FIELDS)[number];
export type QueryError = (typeof QUERY_ERRORS)[number];
export type ProposalError = (typeof PROPOSAL_ERRORS)[number];

export interface MapSize {
  width: number;
  height: number;
}

export interface LoreSummary {
  name: string;
  description: string;
  year: number;
  era: string;
  eraShort: string;
}

export interface BurgBuildings {
  citadel: boolean;
  plaza: boolean;
  shanty: boolean;
  temple: boolean;
  walls: boolean;
}

export interface BurgSummary {
  id: string;
  name: string;
  population: number;
  stateId: string;
  stateName: string;
  cultureId: string;
  cultureName: string;
  capital: boolean;
  port: boolean;
  locked: boolean;
}

export interface BurgDetail extends BurgSummary {
  group: string;
  type: string;
  nameOrigin: NameOrigin;
  customLabel: boolean;
  x: number;
  y: number;
  cell: number;
  provinceId?: string | null;
  provinceCapital?: boolean;
  portWaterId?: string | null;
  buildings?: BurgBuildings;
  hasNote?: boolean;
}

export interface LexiconSummary {
  id: string;
  name: string;
  language: string;
  style: string;
  entities?: string[];
}

export interface StateSummary {
  id: string;
  name: string;
  fullName: string;
  form: string;
  cultureId: string;
  capitalId: string | null;
  burgs: number;
  population: number;
}

export interface StateDetail extends StateSummary {
  formName: string;
  cultureName: string;
  provinces: number;
  color: string;
  locked: boolean;
  customLabel: boolean;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface ProvinceSummary {
  id: string;
  name: string;
  fullName: string;
  stateId: string;
  capitalId: string | null;
}

export interface ProvinceDetail extends ProvinceSummary {
  formName: string;
  stateName: string;
  locked: boolean;
  customLabel: boolean;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface CultureSummary {
  id: string;
  name: string;
  type: string;
}

export interface CultureDetail extends CultureSummary {
  code: string;
  base: number;
  color: string;
  population: number;
  locked: boolean;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface ReligionSummary {
  id: string;
  name: string;
  type: string;
  form: string;
  cultureId: string;
}

export interface ReligionDetail extends ReligionSummary {
  code: string;
  deity: string;
  cultureName: string;
  expansion: string;
  population: number;
  color: string;
  locked: boolean;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface RiverDetail {
  id: string;
  name: string;
  type: string;
  parentId: string | null;
  basinId: string | null;
  length: number;
  discharge: number;
  width: number;
  cellsCount: number;
  sourceCell: number;
  mouthCell: number;
  locked: boolean;
  customLabel: boolean;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface FeatureDetail {
  id: string;
  name: string;
  type: FeatureKind;
  subtype: string;
  land: boolean;
  cells: number;
  area: number;
  hasNote: boolean;
  x: number | null;
  y: number | null;
}

export interface MarkerDetail {
  id: string;
  name: string;
  type: string;
  icon: string;
  x: number;
  y: number;
  cell: number;
  hidden: boolean;
  pinned: boolean;
  locked: boolean;
  hasNote: boolean;
}

export interface NoteItem {
  id: string;
  entityType: NoteEntityType;
  name: string;
  html: string;
  truncated?: boolean;
}

export interface CellCandidate {
  cell: number;
  x: number;
  y: number;
  distance?: number;
  height: number;
  land: boolean;
  stateId: string;
  stateName: string;
  provinceId: string | null;
  cultureId: string;
  cultureName: string;
  biomeId: string;
  biomeName: string;
  riverId: string | null;
  burgId: string | null;
  portWaterId: string | null;
  portWaterName: string;
  portKind: PortKind;
  suitability: number;
  canMoveHere?: boolean;
}

export interface MapCounts {
  states: number;
  provinces: number;
  cultures: number;
  burgs: number;
  rivers: number;
  religions?: number;
  features?: number;
  markers?: number;
}

export interface MapContextSnapshot {
  mapName: string;
  seed: string;
  busy: boolean;
  viewOnly: boolean;
  counts: MapCounts;
  activeBurg: BurgSummary | null;
  selectedBurgs: BurgSummary[];
  lexicons: LexiconSummary[];
  mapSize?: MapSize;
}

export interface QueryCommand {
  kind: "query";
  scope?: QueryScope;
  ids?: string[];
  selectionId?: string;
  query?: string;
  stateId?: string;
  provinceId?: string;
  cultureId?: string;
  featureType?: FeatureKind;
  markerType?: string;
  entityType?: NoteEntityType;
  portOnly?: boolean;
  capitalOnly?: boolean;
  landOnly?: boolean;
  freeOfBurg?: boolean;
  riverOnly?: boolean;
  movableOnly?: boolean;
  nearBurgId?: string;
  x?: number;
  y?: number;
  radius?: number;
  freezeSelection?: boolean;
  limit?: number;
  offset?: number;
}

export type SpatialTarget = { cell: number; x?: undefined; y?: undefined } | { cell?: undefined; x: number; y: number };

export type ProposalOperation =
  | { kind: "set_burg_population"; id: string; people: number }
  | { kind: "rename_burg"; id: string; name: string; allowManual?: boolean; allowCustomLabel?: boolean }
  | {
      kind: "rename_burgs_by_style";
      lexiconId: string;
      selectionId?: string;
      ids?: string[];
      onlyGenerated?: boolean;
      allowManual?: boolean;
      allowCustomLabel?: boolean;
    }
  | { kind: "rename_entity"; id: string; name: string; allowCustomLabel?: boolean }
  | {
      kind: "rename_entities_by_style";
      entityType: NamedEntityType;
      lexiconId: string;
      ids: string[];
      allowCustomLabel?: boolean;
    }
  | {
      kind: "update_burg";
      id: string;
      capital?: true;
      group?: string;
      type?: string;
      cultureId?: string;
      buildings?: Partial<BurgBuildings>;
    }
  | { kind: "set_lore"; name?: string; year?: number; era?: string; eraShort?: string; description?: string }
  | { kind: "set_note"; id: string; html: string }
  | ({ kind: "move_burg"; id: string; setPort?: boolean } & SpatialTarget)
  | { kind: "set_burg_port"; id: string; port: boolean }
  | ({
      kind: "add_burg";
      name?: string;
      people?: number;
      port?: boolean;
      group?: string;
      type?: string;
      cultureId?: string;
    } & SpatialTarget)
  | { kind: "remove_burg"; id: string }
  | ({ kind: "place_marker"; type: string; name?: string; note?: string; icon?: string } & SpatialTarget)
  | ({ kind: "move_marker"; id: string } & SpatialTarget)
  | { kind: "remove_marker"; id: string };

export interface ProposeCommand {
  kind: "propose";
  requestId: string;
  summary?: string;
  operations: ProposalOperation[];
}

export interface ProposalStatusCommand {
  kind: "status";
  proposalId: string;
}

export type McpPageCommand = QueryCommand | ProposeCommand | ProposalStatusCommand;

export type QueryView =
  | {
      scope: "overview";
      states: StateSummary[];
      provinces: ProvinceSummary[];
      cultures: CultureSummary[];
      lexicons: LexiconSummary[];
      religions?: ReligionSummary[];
      lore?: LoreSummary;
      mapSize?: MapSize;
      burgGroups?: string[];
      markerTypes?: string[];
      counts?: MapCounts;
    }
  | {
      scope: "selection" | "burgs";
      total: number;
      offset: number;
      limit: number;
      burgs: BurgDetail[];
      selectionId?: string;
      lexicons?: LexiconSummary[];
    }
  | { scope: "states"; total: number; offset: number; limit: number; states: StateDetail[] }
  | { scope: "provinces"; total: number; offset: number; limit: number; provinces: ProvinceDetail[] }
  | { scope: "cultures"; total: number; offset: number; limit: number; cultures: CultureDetail[] }
  | { scope: "religions"; total: number; offset: number; limit: number; religions: ReligionDetail[] }
  | { scope: "rivers"; total: number; offset: number; limit: number; rivers: RiverDetail[] }
  | { scope: "features"; total: number; offset: number; limit: number; features: FeatureDetail[] }
  | { scope: "markers"; total: number; offset: number; limit: number; markers: MarkerDetail[] }
  | { scope: "lore"; lore: LoreSummary; mapSize: MapSize }
  | { scope: "notes"; total: number; offset: number; limit: number; notes: NoteItem[] }
  | { scope: "cells"; total: number; offset: number; limit: number; cells: CellCandidate[] };

export type QueryResult = QueryView | { error: QueryError };

export interface ChangeLocation {
  x: number;
  y: number;
  fromX?: number;
  fromY?: number;
}

export interface ProposalChangeItem {
  id: string;
  name: string;
  field: ChangeField;
  before: string | number | boolean;
  after: string | number | boolean;
  location?: ChangeLocation;
}

export interface ProposalSkipItem {
  id: string;
  name: string;
  op: ProposalOperation["kind"];
  reason: SkipReason;
}

export interface ProposalView {
  proposalId: string;
  summary: string;
  status: ProposalStatus;
  changes: ProposalChangeItem[];
  skipped: ProposalSkipItem[];
}

export type ProposalResult = ProposalView | { error: ProposalError };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function allowedKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every(key => allowed.includes(key));
}

function exactKeys(value: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) {
  return required.every(key => Object.hasOwn(value, key)) && allowedKeys(value, [...required, ...optional]);
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value);
}

function isEntityId(prefix: string, allowZero = false) {
  const pattern = allowZero
    ? new RegExp(`^${prefix}:(?:0|[1-9][0-9]{0,9})$`)
    : new RegExp(`^${prefix}:[1-9][0-9]{0,9}$`);
  return (value: unknown): value is string => typeof value === "string" && pattern.test(value);
}

const isBurgId = isEntityId("burg");
const isStateId = isEntityId("state", true);
const isPositiveStateId = isEntityId("state");
const isProvinceId = isEntityId("province");
const isCultureId = isEntityId("culture", true);
const isPositiveCultureId = isEntityId("culture");
const isReligionId = isEntityId("religion", true);
const isPositiveReligionId = isEntityId("religion");
const isRiverId = isEntityId("river");
const isFeatureId = isEntityId("feature");
const isMarkerId = isEntityId("marker", true);
const isBiomeId = isEntityId("biome", true);

const NAMED_ID_CHECKERS: Record<NamedEntityType, (value: unknown) => value is string> = {
  state: isPositiveStateId,
  province: isProvinceId,
  culture: isPositiveCultureId,
  religion: isPositiveReligionId,
  river: isRiverId,
  feature: isFeatureId,
  marker: isMarkerId
};

export function isNamedEntityId(value: unknown): value is string {
  return (
    isPositiveStateId(value) ||
    isProvinceId(value) ||
    isPositiveCultureId(value) ||
    isPositiveReligionId(value) ||
    isRiverId(value) ||
    isFeatureId(value) ||
    isMarkerId(value)
  );
}

export function isNoteEntityId(value: unknown): value is string {
  return isBurgId(value) || isNamedEntityId(value);
}

function isChangeTargetId(value: unknown): value is string {
  return value === "lore" || isNoteEntityId(value);
}

function isNonNegativeInt(value: unknown, max = 1_000_000_000): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isFiniteNumber(value: unknown, min = -1_000_000, max = 1_000_000): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function isNullableCoord(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}

function isCleanText(value: unknown, maxLength = 128, allowEmpty = false): value is string {
  if (typeof value !== "string" || value.length > maxLength || /[\p{Cc}]/u.test(value)) return false;
  return allowEmpty || value.trim().length > 0;
}

function isMultilineText(value: unknown, maxLength: number, allowEmpty = true): value is string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional check rejecting non-whitespace control chars
  if (typeof value !== "string" || value.length > maxLength || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(value)) {
    return false;
  }
  return allowEmpty || value.trim().length > 0;
}

function isOptionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
}

function isSpatialTarget(value: Record<string, unknown>): boolean {
  const hasCell = value.cell !== undefined;
  const hasX = value.x !== undefined;
  const hasY = value.y !== undefined;
  if (hasCell) return !hasX && !hasY && isNonNegativeInt(value.cell, 10_000_000);
  return hasX && hasY && isFiniteNumber(value.x, 0, 100_000) && isFiniteNumber(value.y, 0, 100_000);
}

function isMapSize(value: unknown): value is MapSize {
  return (
    isRecord(value) &&
    exactKeys(value, ["width", "height"]) &&
    isFiniteNumber(value.width, 0, 100_000) &&
    isFiniteNumber(value.height, 0, 100_000)
  );
}

function isLoreSummary(value: unknown): value is LoreSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["name", "description", "year", "era", "eraShort"]) &&
    typeof value.name === "string" &&
    typeof value.description === "string" &&
    value.description.length <= MAX_DESCRIPTION_LENGTH &&
    typeof value.year === "number" &&
    Number.isSafeInteger(value.year) &&
    typeof value.era === "string" &&
    typeof value.eraShort === "string"
  );
}

function isBurgBuildings(value: unknown): value is BurgBuildings {
  return (
    isRecord(value) &&
    exactKeys(value, BURG_BUILDINGS) &&
    BURG_BUILDINGS.every(building => typeof value[building] === "boolean")
  );
}

function isPartialBuildings(value: unknown): value is Partial<BurgBuildings> {
  if (!isRecord(value) || !allowedKeys(value, BURG_BUILDINGS)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every(key => typeof value[key] === "boolean");
}

function isMapCounts(value: unknown): value is MapCounts {
  return (
    isRecord(value) &&
    exactKeys(value, ["states", "provinces", "cultures", "burgs", "rivers"], ["religions", "features", "markers"]) &&
    Object.values(value).every(count => isNonNegativeInt(count))
  );
}

function isBurgSummary(value: unknown): value is BurgSummary {
  return (
    isRecord(value) &&
    exactKeys(value, [
      "id",
      "name",
      "population",
      "stateId",
      "stateName",
      "cultureId",
      "cultureName",
      "capital",
      "port",
      "locked"
    ]) &&
    isBurgId(value.id) &&
    typeof value.name === "string" &&
    isNonNegativeInt(value.population) &&
    isStateId(value.stateId) &&
    typeof value.stateName === "string" &&
    isCultureId(value.cultureId) &&
    typeof value.cultureName === "string" &&
    typeof value.capital === "boolean" &&
    typeof value.port === "boolean" &&
    typeof value.locked === "boolean"
  );
}

function isBurgDetail(value: unknown): value is BurgDetail {
  if (!isRecord(value)) return false;
  const {
    group,
    type,
    nameOrigin,
    customLabel,
    x,
    y,
    cell,
    provinceId,
    provinceCapital,
    portWaterId,
    buildings,
    hasNote,
    ...summary
  } = value;
  return (
    isBurgSummary(summary) &&
    typeof group === "string" &&
    typeof type === "string" &&
    ORIGINS.some(origin => origin === nameOrigin) &&
    typeof customLabel === "boolean" &&
    isFiniteNumber(x) &&
    isFiniteNumber(y) &&
    isNonNegativeInt(cell) &&
    (provinceId === undefined || provinceId === null || isProvinceId(provinceId)) &&
    isOptionalBoolean(provinceCapital) &&
    (portWaterId === undefined || portWaterId === null || isFeatureId(portWaterId)) &&
    (buildings === undefined || isBurgBuildings(buildings)) &&
    isOptionalBoolean(hasNote)
  );
}

function isLexiconSummary(value: unknown): value is LexiconSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "language", "style"], ["entities"]) &&
    isCleanText(value.id) &&
    typeof value.name === "string" &&
    typeof value.language === "string" &&
    typeof value.style === "string" &&
    (value.entities === undefined ||
      (Array.isArray(value.entities) &&
        value.entities.length <= 32 &&
        value.entities.every(entry => typeof entry === "string" && entry.length > 0 && entry.length <= 32)))
  );
}

export function isMapContextSnapshot(value: unknown): value is MapContextSnapshot {
  if (!isRecord(value)) return false;
  if (
    !exactKeys(
      value,
      ["mapName", "seed", "busy", "viewOnly", "counts", "activeBurg", "selectedBurgs", "lexicons"],
      ["mapSize"]
    ) ||
    typeof value.mapName !== "string" ||
    typeof value.seed !== "string" ||
    typeof value.busy !== "boolean" ||
    typeof value.viewOnly !== "boolean" ||
    !isMapCounts(value.counts) ||
    (value.mapSize !== undefined && !isMapSize(value.mapSize))
  ) {
    return false;
  }
  if (value.activeBurg !== null && !isBurgSummary(value.activeBurg)) return false;
  return (
    Array.isArray(value.selectedBurgs) &&
    value.selectedBurgs.length <= MAX_PROPOSAL_TARGETS &&
    value.selectedBurgs.every(isBurgSummary) &&
    Array.isArray(value.lexicons) &&
    value.lexicons.length <= 256 &&
    value.lexicons.every(isLexiconSummary)
  );
}

function validQueryIds(scope: QueryScope, ids: unknown): boolean {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_QUERY_LIMIT) return false;
  if (scope === "burgs" || scope === "selection") return ids.every(isBurgId);
  if (scope === "states") return ids.every(isStateId);
  if (scope === "provinces") return ids.every(isProvinceId);
  if (scope === "cultures") return ids.every(isCultureId);
  if (scope === "religions") return ids.every(isReligionId);
  if (scope === "rivers") return ids.every(isRiverId);
  if (scope === "features") return ids.every(isFeatureId);
  if (scope === "markers") return ids.every(isMarkerId);
  if (scope === "notes") return ids.every(isNoteEntityId);
  return false;
}

export function isQueryCommand(value: unknown): value is QueryCommand {
  if (!isRecord(value) || value.kind !== "query") return false;
  const optional = [
    "scope",
    "ids",
    "selectionId",
    "query",
    "stateId",
    "provinceId",
    "cultureId",
    "featureType",
    "markerType",
    "entityType",
    "portOnly",
    "capitalOnly",
    "landOnly",
    "freeOfBurg",
    "riverOnly",
    "movableOnly",
    "nearBurgId",
    "x",
    "y",
    "radius",
    "freezeSelection",
    "limit",
    "offset"
  ];
  if (!exactKeys(value, ["kind"], optional)) return false;
  if (value.scope !== undefined && !SCOPES.some(scope => scope === value.scope)) return false;
  const scope: QueryScope = (value.scope as QueryScope | undefined) ?? "burgs";
  if (value.ids !== undefined && !validQueryIds(scope, value.ids)) return false;
  if (value.selectionId !== undefined && !isIdentifier(value.selectionId)) return false;
  if (value.query !== undefined && !isCleanText(value.query, 128, true)) return false;
  if (value.stateId !== undefined && !isStateId(value.stateId)) return false;
  if (value.provinceId !== undefined && !isProvinceId(value.provinceId)) return false;
  if (value.cultureId !== undefined && !isCultureId(value.cultureId)) return false;
  if (value.featureType !== undefined && !FEATURE_TYPES.some(type => type === value.featureType)) return false;
  if (value.markerType !== undefined && !isCleanText(value.markerType, 64)) return false;
  if (value.entityType !== undefined && !NOTE_ENTITY_TYPES.some(type => type === value.entityType)) return false;
  if (value.nearBurgId !== undefined && !isBurgId(value.nearBurgId)) return false;
  if ((value.x !== undefined) !== (value.y !== undefined)) return false;
  if (value.x !== undefined && (!isFiniteNumber(value.x, 0, 100_000) || !isFiniteNumber(value.y, 0, 100_000))) {
    return false;
  }
  if (value.radius !== undefined && (!isFiniteNumber(value.radius, 0, 100_000) || value.radius <= 0)) return false;
  if (
    !isOptionalBoolean(value.portOnly) ||
    !isOptionalBoolean(value.capitalOnly) ||
    !isOptionalBoolean(value.landOnly) ||
    !isOptionalBoolean(value.freeOfBurg) ||
    !isOptionalBoolean(value.riverOnly) ||
    !isOptionalBoolean(value.movableOnly) ||
    !isOptionalBoolean(value.freezeSelection)
  ) {
    return false;
  }
  const maxLimit = scope === "notes" ? MAX_NOTES_LIMIT : MAX_QUERY_LIMIT;
  if (value.limit !== undefined && (!isNonNegativeInt(value.limit, maxLimit) || value.limit < 1)) return false;
  if (value.offset !== undefined && !isNonNegativeInt(value.offset, 1_000_000)) return false;
  return true;
}

export function isProposalOperation(value: unknown): value is ProposalOperation {
  if (!isRecord(value) || typeof value.kind !== "string") return false;
  switch (value.kind) {
    case "set_burg_population":
      return (
        exactKeys(value, ["kind", "id", "people"]) &&
        isBurgId(value.id) &&
        isNonNegativeInt(value.people, 1_000_000_000)
      );
    case "rename_burg":
      return (
        exactKeys(value, ["kind", "id", "name"], ["allowManual", "allowCustomLabel"]) &&
        isBurgId(value.id) &&
        isCleanText(value.name, MAX_BURG_NAME_LENGTH) &&
        isOptionalBoolean(value.allowManual) &&
        isOptionalBoolean(value.allowCustomLabel)
      );
    case "rename_burgs_by_style": {
      const validIds =
        value.ids === undefined ||
        (Array.isArray(value.ids) &&
          value.ids.length > 0 &&
          value.ids.length <= MAX_PROPOSAL_TARGETS &&
          value.ids.every(isBurgId));
      return (
        exactKeys(
          value,
          ["kind", "lexiconId"],
          ["selectionId", "ids", "onlyGenerated", "allowManual", "allowCustomLabel"]
        ) &&
        isCleanText(value.lexiconId, 128) &&
        (value.selectionId === undefined || isIdentifier(value.selectionId)) &&
        validIds &&
        isOptionalBoolean(value.onlyGenerated) &&
        isOptionalBoolean(value.allowManual) &&
        isOptionalBoolean(value.allowCustomLabel)
      );
    }
    case "rename_entity":
      return (
        exactKeys(value, ["kind", "id", "name"], ["allowCustomLabel"]) &&
        isNamedEntityId(value.id) &&
        isCleanText(value.name, MAX_BURG_NAME_LENGTH) &&
        isOptionalBoolean(value.allowCustomLabel)
      );
    case "rename_entities_by_style": {
      if (
        !exactKeys(value, ["kind", "entityType", "lexiconId", "ids"], ["allowCustomLabel"]) ||
        !NAMED_ENTITY_TYPES.some(type => type === value.entityType) ||
        !isCleanText(value.lexiconId, 128) ||
        !isOptionalBoolean(value.allowCustomLabel) ||
        !Array.isArray(value.ids) ||
        value.ids.length === 0 ||
        value.ids.length > MAX_PROPOSAL_TARGETS
      ) {
        return false;
      }
      const checkId = NAMED_ID_CHECKERS[value.entityType as NamedEntityType];
      return value.ids.every(checkId);
    }
    case "update_burg": {
      if (
        !exactKeys(value, ["kind", "id"], ["capital", "group", "type", "cultureId", "buildings"]) ||
        !isBurgId(value.id)
      ) {
        return false;
      }
      const hasChange =
        value.capital !== undefined ||
        value.group !== undefined ||
        value.type !== undefined ||
        value.cultureId !== undefined ||
        value.buildings !== undefined;
      if (!hasChange) return false;
      if (value.capital !== undefined && value.capital !== true) return false;
      if (value.group !== undefined && !isCleanText(value.group, 64)) return false;
      if (value.type !== undefined && !isCleanText(value.type, 32)) return false;
      if (value.cultureId !== undefined && !isCultureId(value.cultureId)) return false;
      if (value.buildings !== undefined && !isPartialBuildings(value.buildings)) return false;
      return true;
    }
    case "set_lore": {
      if (!exactKeys(value, ["kind"], ["name", "year", "era", "eraShort", "description"])) return false;
      const hasField =
        value.name !== undefined ||
        value.year !== undefined ||
        value.era !== undefined ||
        value.eraShort !== undefined ||
        value.description !== undefined;
      if (!hasField) return false;
      if (value.eraShort !== undefined && value.era === undefined) return false;
      if (value.name !== undefined && !isCleanText(value.name, MAX_BURG_NAME_LENGTH)) return false;
      if (
        value.year !== undefined &&
        (typeof value.year !== "number" || !Number.isSafeInteger(value.year) || Math.abs(value.year) > 1_000_000_000)
      ) {
        return false;
      }
      if (value.era !== undefined && !isCleanText(value.era, MAX_BURG_NAME_LENGTH)) return false;
      if (value.eraShort !== undefined && !isCleanText(value.eraShort, 32)) return false;
      if (value.description !== undefined && !isMultilineText(value.description, MAX_DESCRIPTION_LENGTH, true)) {
        return false;
      }
      return true;
    }
    case "set_note":
      return (
        exactKeys(value, ["kind", "id", "html"]) &&
        isNoteEntityId(value.id) &&
        isMultilineText(value.html, MAX_NOTE_LENGTH, true)
      );
    case "move_burg":
      return (
        exactKeys(value, ["kind", "id"], ["cell", "x", "y", "setPort"]) &&
        isBurgId(value.id) &&
        isSpatialTarget(value) &&
        isOptionalBoolean(value.setPort)
      );
    case "set_burg_port":
      return exactKeys(value, ["kind", "id", "port"]) && isBurgId(value.id) && typeof value.port === "boolean";
    case "add_burg":
      return (
        exactKeys(value, ["kind"], ["cell", "x", "y", "name", "people", "port", "group", "type", "cultureId"]) &&
        isSpatialTarget(value) &&
        (value.name === undefined || isCleanText(value.name, MAX_BURG_NAME_LENGTH)) &&
        (value.people === undefined || isNonNegativeInt(value.people, 1_000_000_000)) &&
        isOptionalBoolean(value.port) &&
        (value.group === undefined || isCleanText(value.group, 64)) &&
        (value.type === undefined || isCleanText(value.type, 32)) &&
        (value.cultureId === undefined || isCultureId(value.cultureId))
      );
    case "remove_burg":
      return exactKeys(value, ["kind", "id"]) && isBurgId(value.id);
    case "place_marker":
      return (
        exactKeys(value, ["kind", "type"], ["cell", "x", "y", "name", "note", "icon"]) &&
        isSpatialTarget(value) &&
        isCleanText(value.type, 64) &&
        (value.name === undefined || isCleanText(value.name, MAX_BURG_NAME_LENGTH)) &&
        (value.note === undefined || isMultilineText(value.note, MAX_NOTE_LENGTH, true)) &&
        (value.icon === undefined || isCleanText(value.icon, 64))
      );
    case "move_marker":
      return exactKeys(value, ["kind", "id"], ["cell", "x", "y"]) && isMarkerId(value.id) && isSpatialTarget(value);
    case "remove_marker":
      return exactKeys(value, ["kind", "id"]) && isMarkerId(value.id);
    default:
      return false;
  }
}

export function isProposalCommand(value: unknown): value is ProposeCommand | ProposalStatusCommand {
  if (!isRecord(value)) return false;
  if (value.kind === "status") return exactKeys(value, ["kind", "proposalId"]) && isIdentifier(value.proposalId);
  return (
    value.kind === "propose" &&
    exactKeys(value, ["kind", "requestId", "operations"], ["summary"]) &&
    isIdentifier(value.requestId) &&
    (value.summary === undefined || isCleanText(value.summary, 160, true)) &&
    Array.isArray(value.operations) &&
    value.operations.length > 0 &&
    value.operations.length <= MAX_PROPOSAL_OPERATIONS &&
    value.operations.every(isProposalOperation)
  );
}

const textEncoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return textEncoder.encode(text).byteLength;
}

export function safeSlice(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 0) return "";
  const end = text.charCodeAt(maxLength - 1);
  return end >= 0xd800 && end <= 0xdbff ? text.slice(0, maxLength - 1) : text.slice(0, maxLength);
}

export function proposalRequiresNotes(command: ProposeCommand): boolean {
  return command.operations.some(op => op.kind === "set_note" || (op.kind === "place_marker" && op.note !== undefined));
}

function isStateSummary(value: unknown): value is StateSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "fullName", "form", "cultureId", "capitalId", "burgs", "population"]) &&
    isStateId(value.id) &&
    typeof value.name === "string" &&
    typeof value.fullName === "string" &&
    typeof value.form === "string" &&
    isCultureId(value.cultureId) &&
    (value.capitalId === null || isBurgId(value.capitalId)) &&
    isNonNegativeInt(value.burgs) &&
    isNonNegativeInt(value.population, Number.MAX_SAFE_INTEGER)
  );
}

function isStateDetail(value: unknown): value is StateDetail {
  if (!isRecord(value)) return false;
  const { formName, cultureName, provinces, color, locked, customLabel, hasNote, x, y, ...summary } = value;
  return (
    isStateSummary(summary) &&
    typeof formName === "string" &&
    typeof cultureName === "string" &&
    isNonNegativeInt(provinces) &&
    typeof color === "string" &&
    typeof locked === "boolean" &&
    typeof customLabel === "boolean" &&
    typeof hasNote === "boolean" &&
    isNullableCoord(x) &&
    isNullableCoord(y)
  );
}

function isProvinceSummary(value: unknown): value is ProvinceSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "fullName", "stateId", "capitalId"]) &&
    isProvinceId(value.id) &&
    typeof value.name === "string" &&
    typeof value.fullName === "string" &&
    isStateId(value.stateId) &&
    (value.capitalId === null || isBurgId(value.capitalId))
  );
}

function isProvinceDetail(value: unknown): value is ProvinceDetail {
  if (!isRecord(value)) return false;
  const { formName, stateName, locked, customLabel, hasNote, x, y, ...summary } = value;
  return (
    isProvinceSummary(summary) &&
    typeof formName === "string" &&
    typeof stateName === "string" &&
    typeof locked === "boolean" &&
    typeof customLabel === "boolean" &&
    typeof hasNote === "boolean" &&
    isNullableCoord(x) &&
    isNullableCoord(y)
  );
}

function isCultureSummary(value: unknown): value is CultureSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "type"]) &&
    isCultureId(value.id) &&
    typeof value.name === "string" &&
    typeof value.type === "string"
  );
}

function isCultureDetail(value: unknown): value is CultureDetail {
  if (!isRecord(value)) return false;
  const { code, base, color, population, locked, hasNote, x, y, ...summary } = value;
  return (
    isCultureSummary(summary) &&
    typeof code === "string" &&
    isNonNegativeInt(base, 10_000) &&
    typeof color === "string" &&
    isNonNegativeInt(population, Number.MAX_SAFE_INTEGER) &&
    typeof locked === "boolean" &&
    typeof hasNote === "boolean" &&
    isNullableCoord(x) &&
    isNullableCoord(y)
  );
}

function isReligionSummary(value: unknown): value is ReligionSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "type", "form", "cultureId"]) &&
    isReligionId(value.id) &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.form === "string" &&
    isCultureId(value.cultureId)
  );
}

function isReligionDetail(value: unknown): value is ReligionDetail {
  if (!isRecord(value)) return false;
  const { code, deity, cultureName, expansion, population, color, locked, hasNote, x, y, ...summary } = value;
  return (
    isReligionSummary(summary) &&
    typeof code === "string" &&
    typeof deity === "string" &&
    typeof cultureName === "string" &&
    typeof expansion === "string" &&
    isNonNegativeInt(population, Number.MAX_SAFE_INTEGER) &&
    typeof color === "string" &&
    typeof locked === "boolean" &&
    typeof hasNote === "boolean" &&
    isNullableCoord(x) &&
    isNullableCoord(y)
  );
}

function isRiverDetail(value: unknown): value is RiverDetail {
  return (
    isRecord(value) &&
    exactKeys(value, [
      "id",
      "name",
      "type",
      "parentId",
      "basinId",
      "length",
      "discharge",
      "width",
      "cellsCount",
      "sourceCell",
      "mouthCell",
      "locked",
      "customLabel",
      "hasNote",
      "x",
      "y"
    ]) &&
    isRiverId(value.id) &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    (value.parentId === null || isRiverId(value.parentId)) &&
    (value.basinId === null || isRiverId(value.basinId)) &&
    isFiniteNumber(value.length, 0, 1_000_000_000) &&
    isFiniteNumber(value.discharge, 0, 1_000_000_000) &&
    isFiniteNumber(value.width, 0, 1_000_000_000) &&
    isNonNegativeInt(value.cellsCount) &&
    isNonNegativeInt(value.sourceCell) &&
    isNonNegativeInt(value.mouthCell) &&
    typeof value.locked === "boolean" &&
    typeof value.customLabel === "boolean" &&
    typeof value.hasNote === "boolean" &&
    isNullableCoord(value.x) &&
    isNullableCoord(value.y)
  );
}

function isFeatureDetail(value: unknown): value is FeatureDetail {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "type", "subtype", "land", "cells", "area", "hasNote", "x", "y"]) &&
    isFeatureId(value.id) &&
    typeof value.name === "string" &&
    FEATURE_TYPES.some(type => type === value.type) &&
    typeof value.subtype === "string" &&
    typeof value.land === "boolean" &&
    isNonNegativeInt(value.cells) &&
    isFiniteNumber(value.area, 0, Number.MAX_SAFE_INTEGER) &&
    typeof value.hasNote === "boolean" &&
    isNullableCoord(value.x) &&
    isNullableCoord(value.y)
  );
}

function isMarkerDetail(value: unknown): value is MarkerDetail {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "type", "icon", "x", "y", "cell", "hidden", "pinned", "locked", "hasNote"]) &&
    isMarkerId(value.id) &&
    typeof value.name === "string" &&
    typeof value.type === "string" &&
    typeof value.icon === "string" &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isNonNegativeInt(value.cell) &&
    typeof value.hidden === "boolean" &&
    typeof value.pinned === "boolean" &&
    typeof value.locked === "boolean" &&
    typeof value.hasNote === "boolean"
  );
}

function isNoteItem(value: unknown): value is NoteItem {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "entityType", "name", "html"], ["truncated"]) &&
    isNoteEntityId(value.id) &&
    NOTE_ENTITY_TYPES.some(type => type === value.entityType) &&
    typeof value.name === "string" &&
    typeof value.html === "string" &&
    value.html.length <= MAX_NOTE_LENGTH &&
    isOptionalBoolean(value.truncated)
  );
}

function isCellCandidate(value: unknown): value is CellCandidate {
  return (
    isRecord(value) &&
    exactKeys(
      value,
      [
        "cell",
        "x",
        "y",
        "height",
        "land",
        "stateId",
        "stateName",
        "provinceId",
        "cultureId",
        "cultureName",
        "biomeId",
        "biomeName",
        "riverId",
        "burgId",
        "portWaterId",
        "portWaterName",
        "portKind",
        "suitability"
      ],
      ["distance", "canMoveHere"]
    ) &&
    isNonNegativeInt(value.cell) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    (value.distance === undefined || isFiniteNumber(value.distance, 0, 1_000_000)) &&
    isFiniteNumber(value.height, 0, 100) &&
    typeof value.land === "boolean" &&
    isStateId(value.stateId) &&
    typeof value.stateName === "string" &&
    (value.provinceId === null || isProvinceId(value.provinceId)) &&
    isCultureId(value.cultureId) &&
    typeof value.cultureName === "string" &&
    isBiomeId(value.biomeId) &&
    typeof value.biomeName === "string" &&
    (value.riverId === null || isRiverId(value.riverId)) &&
    (value.burgId === null || isBurgId(value.burgId)) &&
    (value.portWaterId === null || isFeatureId(value.portWaterId)) &&
    typeof value.portWaterName === "string" &&
    PORT_KINDS.some(kind => kind === value.portKind) &&
    isFiniteNumber(value.suitability, -1_000_000, 1_000_000) &&
    isOptionalBoolean(value.canMoveHere)
  );
}

function isPaginatedResult<T>(
  value: Record<string, unknown>,
  scope: QueryScope,
  itemsKey: string,
  check: (item: unknown) => item is T,
  maxLimit = MAX_QUERY_LIMIT,
  extraOptional: readonly string[] = []
): boolean {
  const items = value[itemsKey];
  return (
    value.scope === scope &&
    exactKeys(value, ["scope", "total", "offset", "limit", itemsKey], extraOptional) &&
    isNonNegativeInt(value.total) &&
    isNonNegativeInt(value.offset) &&
    isNonNegativeInt(value.limit, maxLimit) &&
    value.limit >= 1 &&
    Array.isArray(items) &&
    items.length <= maxLimit &&
    items.every(check)
  );
}

export function isQueryResult(value: unknown): value is QueryResult {
  if (!isRecord(value)) return false;
  if (Object.hasOwn(value, "error")) {
    return exactKeys(value, ["error"]) && QUERY_ERRORS.some(error => error === value.error);
  }
  switch (value.scope) {
    case "overview":
      return (
        exactKeys(
          value,
          ["scope", "states", "provinces", "cultures", "lexicons"],
          ["religions", "lore", "mapSize", "burgGroups", "markerTypes", "counts"]
        ) &&
        Array.isArray(value.states) &&
        value.states.every(isStateSummary) &&
        Array.isArray(value.provinces) &&
        value.provinces.every(isProvinceSummary) &&
        Array.isArray(value.cultures) &&
        value.cultures.every(isCultureSummary) &&
        Array.isArray(value.lexicons) &&
        value.lexicons.length <= 256 &&
        value.lexicons.every(isLexiconSummary) &&
        (value.religions === undefined ||
          (Array.isArray(value.religions) && value.religions.every(isReligionSummary))) &&
        (value.lore === undefined || isLoreSummary(value.lore)) &&
        (value.mapSize === undefined || isMapSize(value.mapSize)) &&
        (value.burgGroups === undefined ||
          (Array.isArray(value.burgGroups) && value.burgGroups.every(item => typeof item === "string"))) &&
        (value.markerTypes === undefined ||
          (Array.isArray(value.markerTypes) && value.markerTypes.every(item => typeof item === "string"))) &&
        (value.counts === undefined || isMapCounts(value.counts))
      );
    case "burgs":
    case "selection":
      return (
        isPaginatedResult(value, value.scope, "burgs", isBurgDetail, MAX_QUERY_LIMIT, ["selectionId", "lexicons"]) &&
        (value.selectionId === undefined || isIdentifier(value.selectionId)) &&
        (value.lexicons === undefined ||
          (Array.isArray(value.lexicons) && value.lexicons.length <= 256 && value.lexicons.every(isLexiconSummary)))
      );
    case "states":
      return isPaginatedResult(value, "states", "states", isStateDetail);
    case "provinces":
      return isPaginatedResult(value, "provinces", "provinces", isProvinceDetail);
    case "cultures":
      return isPaginatedResult(value, "cultures", "cultures", isCultureDetail);
    case "religions":
      return isPaginatedResult(value, "religions", "religions", isReligionDetail);
    case "rivers":
      return isPaginatedResult(value, "rivers", "rivers", isRiverDetail);
    case "features":
      return isPaginatedResult(value, "features", "features", isFeatureDetail);
    case "markers":
      return isPaginatedResult(value, "markers", "markers", isMarkerDetail);
    case "lore":
      return exactKeys(value, ["scope", "lore", "mapSize"]) && isLoreSummary(value.lore) && isMapSize(value.mapSize);
    case "notes":
      return isPaginatedResult(value, "notes", "notes", isNoteItem, MAX_NOTES_LIMIT);
    case "cells":
      return isPaginatedResult(value, "cells", "cells", isCellCandidate);
    default:
      return false;
  }
}

function isChangeLocation(value: unknown): value is ChangeLocation {
  if (!isRecord(value) || !exactKeys(value, ["x", "y"], ["fromX", "fromY"])) return false;
  if (!isFiniteNumber(value.x) || !isFiniteNumber(value.y)) return false;
  if ((value.fromX !== undefined) !== (value.fromY !== undefined)) return false;
  if (value.fromX !== undefined && (!isFiniteNumber(value.fromX) || !isFiniteNumber(value.fromY))) return false;
  return true;
}

function isChangeItem(value: unknown): value is ProposalChangeItem {
  if (!isRecord(value) || !exactKeys(value, ["id", "name", "field", "before", "after"], ["location"])) return false;
  if (!isChangeTargetId(value.id) || typeof value.name !== "string") return false;
  if (!CHANGE_FIELDS.some(field => field === value.field)) return false;
  if (value.location !== undefined && !isChangeLocation(value.location)) return false;
  switch (value.field) {
    case "population":
      return isNonNegativeInt(value.before) && isNonNegativeInt(value.after);
    case "name":
    case "lore_name":
      return typeof value.before === "string" && isCleanText(value.after, MAX_BURG_NAME_LENGTH);
    case "lore_year":
      return (
        typeof value.before === "number" &&
        Number.isSafeInteger(value.before) &&
        typeof value.after === "number" &&
        Number.isSafeInteger(value.after)
      );
    case "lore_description":
      return (
        typeof value.before === "string" &&
        value.before.length <= MAX_DESCRIPTION_LENGTH &&
        isMultilineText(value.after, MAX_DESCRIPTION_LENGTH, true)
      );
    case "note":
      return (
        typeof value.before === "string" &&
        value.before.length <= MAX_NOTE_LENGTH &&
        isMultilineText(value.after, MAX_NOTE_LENGTH, true)
      );
    case "port":
    case "capital":
      return typeof value.before === "boolean" && typeof value.after === "boolean";
    default:
      return (
        typeof value.before === "string" &&
        value.before.length <= 512 &&
        typeof value.after === "string" &&
        value.after.length <= 512
      );
  }
}

function isSkipItem(value: unknown): value is ProposalSkipItem {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "op", "reason"]) &&
    isChangeTargetId(value.id) &&
    typeof value.name === "string" &&
    OPERATION_KINDS.some(kind => kind === value.op) &&
    SKIP_REASONS.some(reason => reason === value.reason)
  );
}

export function isProposalResult(value: unknown): value is ProposalResult {
  if (!isRecord(value)) return false;
  if (Object.hasOwn(value, "error")) {
    return exactKeys(value, ["error"]) && PROPOSAL_ERRORS.some(error => error === value.error);
  }
  return (
    exactKeys(value, ["proposalId", "summary", "status", "changes", "skipped"]) &&
    isIdentifier(value.proposalId) &&
    typeof value.summary === "string" &&
    STATUSES.some(status => status === value.status) &&
    Array.isArray(value.changes) &&
    value.changes.length <= MAX_PROPOSAL_CHANGES &&
    value.changes.every(isChangeItem) &&
    Array.isArray(value.skipped) &&
    value.skipped.length <= MAX_PROPOSAL_SKIPS &&
    value.skipped.every(isSkipItem) &&
    (value.status === "unchanged" ? value.changes.length === 0 : value.changes.length > 0)
  );
}
