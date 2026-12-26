export const MAX_QUERY_LIMIT = 100;
export const DEFAULT_QUERY_LIMIT = 50;
export const MAX_PROPOSAL_OPERATIONS = 100;
export const MAX_PROPOSAL_TARGETS = 100;
export const MAX_PROPOSAL_SKIPS = MAX_PROPOSAL_TARGETS * 2;
export const MAX_BURG_NAME_LENGTH = 100;

const SCOPES = ["burgs", "selection", "overview"] as const;
const ORIGINS = ["generated", "manual", "unknown"] as const;
const STATUSES = ["pending", "applied", "discarded", "stale", "undone", "unchanged"] as const;
const SKIP_REASONS = ["locked", "manual", "unknown", "label", "exhausted", "unchanged"] as const;
const QUERY_ERRORS = ["MAP_BUSY", "UNKNOWN_SELECTION", "STALE_SELECTION", "NOT_SELECTED", "CAPACITY"] as const;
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

export type QueryScope = (typeof SCOPES)[number];
export type NameOrigin = (typeof ORIGINS)[number];
export type ProposalStatus = (typeof STATUSES)[number];
export type SkipReason = (typeof SKIP_REASONS)[number];
export type QueryError = (typeof QUERY_ERRORS)[number];
export type ProposalError = (typeof PROPOSAL_ERRORS)[number];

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
}

export interface LexiconSummary {
  id: string;
  name: string;
  language: string;
  style: string;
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

export interface ProvinceSummary {
  id: string;
  name: string;
  fullName: string;
  stateId: string;
  capitalId: string | null;
}

export interface CultureSummary {
  id: string;
  name: string;
  type: string;
}

export interface MapCounts {
  states: number;
  provinces: number;
  cultures: number;
  burgs: number;
  rivers: number;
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
}

export interface QueryCommand {
  kind: "query";
  scope?: QueryScope;
  ids?: string[];
  selectionId?: string;
  query?: string;
  stateId?: string;
  cultureId?: string;
  portOnly?: boolean;
  capitalOnly?: boolean;
  freezeSelection?: boolean;
  limit?: number;
  offset?: number;
}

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
    };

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
    }
  | {
      scope: "selection" | "burgs";
      total: number;
      offset: number;
      limit: number;
      burgs: BurgDetail[];
      selectionId?: string;
      lexicons?: LexiconSummary[];
    };

export type QueryResult = QueryView | { error: QueryError };

export interface ProposalChangeItem {
  id: string;
  name: string;
  field: "name" | "population";
  before: string | number;
  after: string | number;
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
const isProvinceId = isEntityId("province");
const isCultureId = isEntityId("culture", true);

function isNonNegativeInt(value: unknown, max = 1_000_000_000): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= max;
}

function isCleanText(value: unknown, maxLength = 128, allowEmpty = false): value is string {
  if (typeof value !== "string" || value.length > maxLength || /[\p{Cc}]/u.test(value)) return false;
  return allowEmpty || value.trim().length > 0;
}

function isOptionalBoolean(value: unknown): value is boolean | undefined {
  return value === undefined || typeof value === "boolean";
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
  const { group, type, nameOrigin, customLabel, x, y, cell, ...summary } = value;
  return (
    isBurgSummary(summary) &&
    typeof group === "string" &&
    typeof type === "string" &&
    ORIGINS.some(origin => origin === nameOrigin) &&
    typeof customLabel === "boolean" &&
    typeof x === "number" &&
    Number.isFinite(x) &&
    typeof y === "number" &&
    Number.isFinite(y) &&
    isNonNegativeInt(cell)
  );
}

function isLexiconSummary(value: unknown): value is LexiconSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "language", "style"]) &&
    isCleanText(value.id) &&
    typeof value.name === "string" &&
    typeof value.language === "string" &&
    typeof value.style === "string"
  );
}

export function isMapContextSnapshot(value: unknown): value is MapContextSnapshot {
  if (!isRecord(value)) return false;
  if (
    !exactKeys(value, ["mapName", "seed", "busy", "viewOnly", "counts", "activeBurg", "selectedBurgs", "lexicons"]) ||
    typeof value.mapName !== "string" ||
    typeof value.seed !== "string" ||
    typeof value.busy !== "boolean" ||
    typeof value.viewOnly !== "boolean" ||
    !isRecord(value.counts) ||
    !exactKeys(value.counts, ["states", "provinces", "cultures", "burgs", "rivers"]) ||
    !Object.values(value.counts).every(count => isNonNegativeInt(count))
  )
    return false;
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

export function isQueryCommand(value: unknown): value is QueryCommand {
  if (!isRecord(value) || value.kind !== "query") return false;
  const optional = [
    "scope",
    "ids",
    "selectionId",
    "query",
    "stateId",
    "cultureId",
    "portOnly",
    "capitalOnly",
    "freezeSelection",
    "limit",
    "offset"
  ];
  if (!exactKeys(value, ["kind"], optional)) return false;
  if (value.scope !== undefined && !SCOPES.some(scope => scope === value.scope)) return false;
  if (
    value.ids !== undefined &&
    (!Array.isArray(value.ids) ||
      value.ids.length === 0 ||
      value.ids.length > MAX_QUERY_LIMIT ||
      !value.ids.every(isBurgId))
  )
    return false;
  if (value.selectionId !== undefined && !isIdentifier(value.selectionId)) return false;
  if (value.query !== undefined && !isCleanText(value.query, 128, true)) return false;
  if (value.stateId !== undefined && !isStateId(value.stateId)) return false;
  if (value.cultureId !== undefined && !isCultureId(value.cultureId)) return false;
  if (
    !isOptionalBoolean(value.portOnly) ||
    !isOptionalBoolean(value.capitalOnly) ||
    !isOptionalBoolean(value.freezeSelection)
  )
    return false;
  if (value.limit !== undefined && (!isNonNegativeInt(value.limit, MAX_QUERY_LIMIT) || value.limit < 1)) return false;
  if (value.offset !== undefined && !isNonNegativeInt(value.offset, 1_000_000)) return false;
  return true;
}

export function isProposalOperation(value: unknown): value is ProposalOperation {
  if (!isRecord(value) || typeof value.kind !== "string") return false;
  if (value.kind === "set_burg_population") {
    return (
      exactKeys(value, ["kind", "id", "people"]) && isBurgId(value.id) && isNonNegativeInt(value.people, 1_000_000_000)
    );
  }
  if (value.kind === "rename_burg") {
    return (
      exactKeys(value, ["kind", "id", "name"], ["allowManual", "allowCustomLabel"]) &&
      isBurgId(value.id) &&
      isCleanText(value.name, MAX_BURG_NAME_LENGTH) &&
      isOptionalBoolean(value.allowManual) &&
      isOptionalBoolean(value.allowCustomLabel)
    );
  }
  if (value.kind === "rename_burgs_by_style") {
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
  return false;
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

function isCultureSummary(value: unknown): value is CultureSummary {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "type"]) &&
    isCultureId(value.id) &&
    typeof value.name === "string" &&
    typeof value.type === "string"
  );
}

export function isQueryResult(value: unknown): value is QueryResult {
  if (!isRecord(value)) return false;
  if (Object.hasOwn(value, "error")) {
    return exactKeys(value, ["error"]) && QUERY_ERRORS.some(error => error === value.error);
  }
  if (value.scope === "overview") {
    return (
      exactKeys(value, ["scope", "states", "provinces", "cultures", "lexicons"]) &&
      Array.isArray(value.states) &&
      value.states.every(isStateSummary) &&
      Array.isArray(value.provinces) &&
      value.provinces.every(isProvinceSummary) &&
      Array.isArray(value.cultures) &&
      value.cultures.every(isCultureSummary) &&
      Array.isArray(value.lexicons) &&
      value.lexicons.every(isLexiconSummary)
    );
  }
  return (
    (value.scope === "burgs" || value.scope === "selection") &&
    exactKeys(value, ["scope", "total", "offset", "limit", "burgs"], ["selectionId", "lexicons"]) &&
    isNonNegativeInt(value.total) &&
    isNonNegativeInt(value.offset) &&
    isNonNegativeInt(value.limit, MAX_QUERY_LIMIT) &&
    value.limit >= 1 &&
    Array.isArray(value.burgs) &&
    value.burgs.length <= MAX_QUERY_LIMIT &&
    value.burgs.every(isBurgDetail) &&
    (value.selectionId === undefined || isIdentifier(value.selectionId)) &&
    (value.lexicons === undefined || (Array.isArray(value.lexicons) && value.lexicons.every(isLexiconSummary)))
  );
}

function isChangeItem(value: unknown): value is ProposalChangeItem {
  if (!isRecord(value) || !exactKeys(value, ["id", "name", "field", "before", "after"])) return false;
  if (!isBurgId(value.id) || typeof value.name !== "string") return false;
  if (value.field === "population") {
    return isNonNegativeInt(value.before) && isNonNegativeInt(value.after);
  }
  return value.field === "name" && typeof value.before === "string" && isCleanText(value.after, MAX_BURG_NAME_LENGTH);
}

function isSkipItem(value: unknown): value is ProposalSkipItem {
  return (
    isRecord(value) &&
    exactKeys(value, ["id", "name", "op", "reason"]) &&
    isBurgId(value.id) &&
    typeof value.name === "string" &&
    (value.op === "set_burg_population" || value.op === "rename_burg" || value.op === "rename_burgs_by_style") &&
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
    value.changes.length <= MAX_PROPOSAL_TARGETS * 2 &&
    value.changes.every(isChangeItem) &&
    Array.isArray(value.skipped) &&
    value.skipped.length <= MAX_PROPOSAL_SKIPS &&
    value.skipped.every(isSkipItem) &&
    (value.status === "unchanged" ? value.changes.length === 0 : value.changes.length > 0)
  );
}
