import Alea from "alea";
import { Change } from "@/controllers/assistant/change";
import { type Action, Proposals } from "@/controllers/assistant/proposals";
import { Pack } from "@/model/graph/pack-generator";
import { type BurgNameOrigin, burgNameOrigin, restoreBurgNameOrigin } from "@/model/political/burg-name-origin";
import type { Burg } from "@/model/political/burgs-generator";
import { Names } from "@/model/society/names-generator";
import type { Marker } from "@/model/story/markers-generator";
import { generateLexiconName } from "@/model/text-resources/name-engine";
import type { Lexicon, NameEntity } from "@/model/text-resources/schema";
import type { Proposal } from "@/services/assistant/chats";
import {
  BURG_BUILDINGS,
  type BurgBuilding,
  MAX_BURG_NAME_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_NOTE_LENGTH,
  MAX_PROPOSAL_CHANGES,
  MAX_PROPOSAL_SKIPS,
  MAX_PROPOSAL_TARGETS,
  MAX_REPLY_BYTES,
  type NamedEntityType,
  type ProposalChangeItem,
  type ProposalError,
  type ProposalResult,
  type ProposalSkipItem,
  type ProposalStatusCommand,
  type ProposalView,
  type ProposeCommand,
  type SpatialTarget,
  safeSlice,
  utf8ByteLength
} from "@/utils/map-mcp-protocol";
import { findEl } from "@/utils/node-utils";
import { rn } from "@/utils/number-utils";
import {
  availableBurgLexicons,
  availableLexicons,
  burgPeople,
  featureLexiconEntity,
  isLivingBurg,
  isLivingCulture,
  isLivingFeature,
  isLivingMarker,
  isLivingProvince,
  isLivingReligion,
  isLivingRiver,
  isLivingState,
  type MapWorld,
  readLore,
  readWorld,
  sameWorld
} from "./snapshot";

const MAX_SELECTIONS = 50;
const MAX_DRAFTS = 50;
const ACTION_BY_STATE = { proposed: "apply", applied: "undo", undone: "redo", discarded: null } as const;
const FEATURE_LEXICON_ENTITIES = new Set<NameEntity>(["lake", "ocean", "sea", "gulf", "island", "continent"]);
const RENAME_OP_BY_ENTITY: Record<NamedEntityType, string> = {
  state: "States.rename",
  province: "Provinces.rename",
  culture: "Cultures.rename",
  religion: "Religions.rename",
  river: "Rivers.rename",
  feature: "Features.rename",
  marker: "Markers.rename"
};

interface FrozenSelection {
  sessionId: string;
  world: MapWorld;
  targets: { id: number; burg: Burg & { name: string } }[];
}

interface BurgCheck {
  id: number;
  burg: Burg & { name: string };
  rawPopBefore?: number;
  rawPopAfter?: number;
  popBeforePeople?: number;
  popAfterPeople?: number;
  nameBefore?: string;
  nameAfter?: string;
  originBefore?: BurgNameOrigin;
  originAfter?: "generated" | "manual";
  labelTextBefore?: string;
}

interface AddedBurgOrigin {
  id: number;
  name: string;
  nameOrigin: "generated" | "manual";
}

interface RemovedBurgOrigin {
  id: number;
  burg: Burg & { name: string };
  originBefore: BurgNameOrigin;
}

interface LockTarget {
  entity: { lock?: boolean };
}

interface StoredDraft {
  sessionId: string;
  requestId: string;
  signature: string;
  summary: string;
  world: MapWorld;
  scale: number;
  rate: number;
  usesPopulation: boolean;
  lexiconsSnapshot: Map<string, string>;
  checks: BurgCheck[];
  lockTargets: LockTarget[];
  addedBurgs: AddedBurgOrigin[];
  removedBurgs: RemovedBurgOrigin[];
  changes: ProposalChangeItem[];
  skipped: ProposalSkipItem[];
  proposal?: Proposal;
  stale?: boolean;
}

interface NamedEntityRecord {
  id: number;
  name: string;
  lock?: boolean;
  label?: { text?: string };
  fullName?: string;
  note?: string;
  entity: { lock?: boolean };
}

interface PlannedEdit {
  kind:
    | "update_burg"
    | "move_burg"
    | "set_burg_port"
    | "add_burg"
    | "remove_burg"
    | "rename_entity"
    | "set_lore"
    | "place_marker"
    | "move_marker"
    | "remove_marker";
  key: string;
  name: string;
  burgId?: number;
  markerId?: number;
  fromX?: number;
  fromY?: number;
  fromCell?: number;
  nameOrigin?: "generated" | "manual";
  newNote?: string;
}

interface PlannedBurgState {
  cell: number;
  x: number;
  y: number;
  state: number;
  capital: boolean;
  group: string;
  type: string;
  culture: number;
  buildings: Record<BurgBuilding, boolean>;
}

export class McpProposals {
  #mapId = 1;
  #selectionSeq = 0;
  #draftSeq = 0;
  #selections = new Map<string, FrozenSelection>();
  #drafts = new Map<string, StoredDraft>();

  list(): ProposalView[] {
    return [...this.#drafts.entries()].map(([id, draft]) => this.#view(id, draft));
  }

  freezeSelection(sessionId: string, world: MapWorld, ids: readonly number[]): string | "CAPACITY" | "NOT_SELECTED" {
    if (!ids.length) return "NOT_SELECTED";
    if (ids.length > MAX_PROPOSAL_TARGETS) return "CAPACITY";
    if (this.#selections.size >= MAX_SELECTIONS) {
      const oldest = this.#selections.keys().next().value;
      if (oldest) this.#selections.delete(oldest);
    }
    const targets: FrozenSelection["targets"] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const burg = isLivingBurg(world, id);
      if (burg) targets.push({ id, burg });
    }
    if (!targets.length) return "NOT_SELECTED";
    const selectionId = `selection-${++this.#selectionSeq}`;
    this.#selections.set(selectionId, { sessionId, world, targets });
    return selectionId;
  }

  resolveSelection(sessionId: string, selectionId: string): number[] | "UNKNOWN_SELECTION" | "STALE_SELECTION" {
    const selection = this.#selections.get(selectionId);
    if (!selection || selection.sessionId !== sessionId) return "UNKNOWN_SELECTION";
    const world = readWorld();
    if (!sameWorld(selection.world, world)) return "STALE_SELECTION";
    const ids: number[] = [];
    for (const { id, burg } of selection.targets) {
      if (isLivingBurg(world!, id) !== burg) return "STALE_SELECTION";
      ids.push(id);
    }
    return ids;
  }

  handle(
    sessionId: string,
    command: ProposeCommand | ProposalStatusCommand,
    effectiveSelectionIds: readonly number[]
  ): ProposalResult {
    if (command.kind === "status") {
      const draft = this.#drafts.get(command.proposalId);
      if (!draft || draft.sessionId !== sessionId) return { error: "UNKNOWN_PROPOSAL" };
      return this.#view(command.proposalId, draft);
    }

    const signature = JSON.stringify({ summary: command.summary ?? "", operations: command.operations });
    for (const [proposalId, draft] of this.#drafts) {
      if (draft.sessionId !== sessionId || draft.requestId !== command.requestId) continue;
      return draft.signature === signature ? this.#view(proposalId, draft) : { error: "REQUEST_CONFLICT" };
    }

    const world = readWorld();
    if (!world || options.app.mode) return { error: "MAP_BUSY" };
    if (world.map.viewOnly) return { error: "FORBIDDEN" };
    if (this.#drafts.size >= MAX_DRAFTS && !this.#evictOldestFinished()) return { error: "CAPACITY" };

    const { scale, urbanization } = world.map.units.population;
    const validPopUnits =
      Number.isFinite(scale) && scale > 0 && Number.isFinite(urbanization.rate) && urbanization.rate > 0;
    const rawPopFor = (people: number) => rn(people / scale / urbanization.rate, 4);

    const nextNumber = this.#draftSeq + 1;
    const plannedPop = new Map<number, number>();
    const plannedName = new Map<number, { after: string; originAfter: "generated" | "manual" }>();
    const touchedBurgIds: number[] = [];
    const touchedTargets = new Set<string>();
    const rememberTarget = (key: string): boolean => {
      touchedTargets.add(key);
      return touchedTargets.size <= MAX_PROPOSAL_TARGETS;
    };
    const rememberBurg = (id: number): boolean => {
      if (!touchedBurgIds.includes(id)) touchedBurgIds.push(id);
      return rememberTarget(`burg:${id}`);
    };

    const skipped: ProposalSkipItem[] = [];
    const skippedKeys = new Set<string>();
    const recordSkip = (item: ProposalSkipItem): boolean => {
      const key = `${item.id}\0${item.op}\0${item.reason}`;
      if (skippedKeys.has(key)) return true;
      if (skipped.length >= MAX_PROPOSAL_SKIPS) return false;
      skippedKeys.add(key);
      skipped.push(item);
      return true;
    };

    const lexiconsSnapshot = new Map<string, string>();
    const usedCounts = new Map<string, number>();
    const usedNames = new Set<string>();
    for (const key of livingBurgNames(world)) {
      usedCounts.set(key, (usedCounts.get(key) ?? 0) + 1);
      usedNames.add(key);
    }
    const releaseBurgName = (name: string): void => {
      const key = nameKey(name);
      const next = (usedCounts.get(key) ?? 0) - 1;
      if (next > 0) usedCounts.set(key, next);
      else {
        usedCounts.delete(key);
        usedNames.delete(key);
      }
    };
    const claimBurgName = (name: string): void => {
      const key = nameKey(name);
      usedCounts.set(key, (usedCounts.get(key) ?? 0) + 1);
      usedNames.add(key);
    };

    const entityPools = new Map<NamedEntityType, { counts: Map<string, number>; set: Set<string> }>();
    const getEntityPool = (type: NamedEntityType) => {
      let pool = entityPools.get(type);
      if (!pool) {
        const counts = new Map<string, number>();
        const set = new Set<string>();
        for (const name of livingEntityNames(world, type)) {
          counts.set(name, (counts.get(name) ?? 0) + 1);
          set.add(name);
        }
        pool = { counts, set };
        entityPools.set(type, pool);
      }
      return pool;
    };
    const releaseEntityName = (type: NamedEntityType, name: string) => {
      const pool = getEntityPool(type);
      const key = nameKey(name);
      const next = (pool.counts.get(key) ?? 0) - 1;
      if (next > 0) pool.counts.set(key, next);
      else {
        pool.counts.delete(key);
        pool.set.delete(key);
      }
    };
    const claimEntityName = (type: NamedEntityType, name: string) => {
      const pool = getEntityPool(type);
      const key = nameKey(name);
      pool.counts.set(key, (pool.counts.get(key) ?? 0) + 1);
      pool.set.add(key);
    };

    const plannedEntityName = new Map<string, { type: NamedEntityType; id: number; oldName: string; after: string }>();
    const plannedEntityOrder: string[] = [];
    const plannedNotes = new Map<string, { name: string; oldNote: string; after: string }>();
    const plannedNoteOrder: string[] = [];
    const plannedBurgState = new Map<number, PlannedBurgState>();
    const plannedStateCapital = new Map<number, number>();
    const getBurgState = (id: number, burg: Burg & { name: string }): PlannedBurgState => {
      let state = plannedBurgState.get(id);
      if (!state) {
        state = {
          cell: burg.cell,
          x: rn(burg.x, 2),
          y: rn(burg.y, 2),
          state: burg.state ?? 0,
          capital: Boolean(burg.capital),
          group: burg.group ?? "",
          type: burg.type ?? "Generic",
          culture: burg.culture ?? 0,
          buildings: {
            citadel: Boolean(burg.citadel),
            plaza: Boolean(burg.plaza),
            shanty: Boolean(burg.shanty),
            temple: Boolean(burg.temple),
            walls: Boolean(burg.walls)
          }
        };
        plannedBurgState.set(id, state);
      }
      return state;
    };
    const plannedMarkerPos = new Map<number, { cell: number; x: number; y: number }>();
    const orderedOps: { op: string; args: unknown[] }[] = [];
    const plannedEdits: PlannedEdit[] = [];
    const lockSet = new Set<{ lock?: boolean }>();
    const addedBurgCustomNames: string[] = [];
    const addedBurgOrigins: ("generated" | "manual")[] = [];
    const removedBurgIds = new Set<number>();
    const movedBurgIds = new Set<number>();
    const editedBurgIds = new Set<number>();
    const movedMarkerIds = new Set<number>();
    const removedMarkerIds = new Set<number>();
    const loreState = readLore(world);
    let usesPopulation = false;

    for (const [opIndex, op] of command.operations.entries()) {
      switch (op.kind) {
        case "set_burg_population": {
          if (!validPopUnits) return { error: "UNSUPPORTED_VALUE" };
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          const currentPeople = plannedPop.get(id) ?? burgPeople(world, burg.population ?? 0);
          const currentRaw = plannedPop.has(id) ? rawPopFor(plannedPop.get(id)!) : (burg.population ?? 0);
          if (currentPeople === op.people || rawPopFor(op.people) === currentRaw) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberBurg(id)) return { error: "CAPACITY" };
          plannedPop.set(id, op.people);
          usesPopulation = true;
          break;
        }

        case "rename_burg": {
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          const cleanName = op.name.normalize("NFC").trim();
          if (!cleanName || cleanName.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
          const currentName = plannedName.get(id)?.after ?? burg.name;
          if (cleanName === currentName) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!op.allowManual && burgNameOrigin(burg) === "manual") {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "manual" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!op.allowCustomLabel && burg.label?.text !== undefined && burg.label.text !== burg.name) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "label" })) return { error: "CAPACITY" };
            continue;
          }
          if (!rememberBurg(id)) return { error: "CAPACITY" };
          releaseBurgName(currentName);
          claimBurgName(cleanName);
          plannedName.set(id, { after: cleanName, originAfter: "manual" });
          break;
        }

        case "rename_burgs_by_style": {
          const lexicon = availableBurgLexicons().find(entry => entry.id === op.lexiconId);
          if (!lexicon) return { error: "UNSUPPORTED_LEXICON" };
          lexiconsSnapshot.set(lexicon.id, lexiconSettingsKey(lexicon));

          let targetIds: number[];
          if (op.selectionId !== undefined) {
            const resolved = this.resolveSelection(sessionId, op.selectionId);
            if (resolved === "UNKNOWN_SELECTION") return { error: "UNKNOWN_SELECTION" };
            if (resolved === "STALE_SELECTION") return { error: "STALE_PROPOSAL" };
            targetIds = resolved;
          } else if (op.ids !== undefined) {
            const seen = new Set<number>();
            targetIds = [];
            for (const key of op.ids) {
              const id = Number(key.slice(5));
              if (seen.has(id)) continue;
              seen.add(id);
              if (!isLivingBurg(world, id)) return { error: "NOT_FOUND" };
              targetIds.push(id);
            }
          } else {
            if (!effectiveSelectionIds.length) return { error: "NOT_SELECTED" };
            targetIds = [...new Set(effectiveSelectionIds)];
          }
          if (targetIds.length > MAX_PROPOSAL_TARGETS) return { error: "CAPACITY" };

          const random = Alea(world.map.seed, lexicon.id, targetIds.join(","), String(nextNumber), String(opIndex));
          const uniqueLexicon = { ...lexicon, unique: true, max: Math.min(lexicon.max, MAX_BURG_NAME_LENGTH) };
          const legacy = (base: number, min?: number, max?: number, rng?: () => number) =>
            Names.getBase(base, min, max, undefined, rng);

          for (const id of targetIds) {
            const burg = isLivingBurg(world, id);
            if (!burg) return { error: "STALE_PROPOSAL" };
            if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
            const key = `burg:${id}`;
            if (burg.lock) {
              if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "locked" }))
                return { error: "CAPACITY" };
              continue;
            }
            const origin = burgNameOrigin(burg);
            if (!op.allowManual && origin === "manual") {
              if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "manual" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (op.onlyGenerated && origin === "unknown") {
              if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "unknown" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (!op.allowCustomLabel && burg.label?.text !== undefined && burg.label.text !== burg.name) {
              if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "label" })) return { error: "CAPACITY" };
              continue;
            }
            const after = generateLexiconName(uniqueLexicon, random, usedNames, legacy);
            if (after === undefined || after.length > MAX_BURG_NAME_LENGTH) {
              if (after !== undefined && !usedCounts.has(nameKey(after))) usedNames.delete(nameKey(after));
              if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "exhausted" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (!rememberBurg(id)) return { error: "CAPACITY" };
            const prev = plannedName.get(id)?.after ?? burg.name;
            releaseBurgName(prev);
            claimBurgName(after);
            plannedName.set(id, { after, originAfter: "generated" });
          }
          break;
        }

        case "rename_entity": {
          const parsed = parseNamedEntityKey(op.id);
          if (!parsed) return { error: "UNSUPPORTED_VALUE" };
          if (parsed.type === "marker" && removedMarkerIds.has(parsed.id)) return { error: "UNSUPPORTED_VALUE" };
          const found = findNamedEntity(world, parsed.type, parsed.id);
          if (!found) return { error: "NOT_FOUND" };
          const cleanName = op.name.normalize("NFC").trim();
          if (!cleanName || cleanName.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
          if (found.lock) {
            if (!recordSkip({ id: op.id, name: found.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          const currentName = plannedEntityName.get(op.id)?.after ?? found.name;
          if (cleanName === currentName) {
            if (!recordSkip({ id: op.id, name: found.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!op.allowCustomLabel && hasCustomEntityLabel(found)) {
            if (!recordSkip({ id: op.id, name: found.name, op: op.kind, reason: "label" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          releaseEntityName(parsed.type, currentName);
          claimEntityName(parsed.type, cleanName);
          if (!plannedEntityName.has(op.id)) plannedEntityOrder.push(op.id);
          plannedEntityName.set(op.id, { type: parsed.type, id: parsed.id, oldName: found.name, after: cleanName });
          lockSet.add(found.entity);
          break;
        }

        case "rename_entities_by_style": {
          const lexicon =
            op.entityType === "feature"
              ? availableLexicons().find(
                  entry => entry.id === op.lexiconId && entry.entities.some(e => FEATURE_LEXICON_ENTITIES.has(e))
                )
              : availableLexicons(op.entityType).find(entry => entry.id === op.lexiconId);
          if (!lexicon) return { error: "UNSUPPORTED_LEXICON" };

          const seen = new Set<number>();
          const targetIds: number[] = [];
          for (const key of op.ids) {
            const parsed = parseNamedEntityKey(key);
            if (!parsed || parsed.type !== op.entityType) return { error: "UNSUPPORTED_VALUE" };
            if (seen.has(parsed.id)) continue;
            seen.add(parsed.id);
            const found = findNamedEntity(world, op.entityType, parsed.id);
            if (!found) return { error: "NOT_FOUND" };
            if (op.entityType === "feature") {
              const feature = isLivingFeature(world, parsed.id)!;
              if (!lexicon.entities.includes(featureLexiconEntity(feature))) return { error: "UNSUPPORTED_LEXICON" };
            }
            targetIds.push(parsed.id);
          }
          if (targetIds.length > MAX_PROPOSAL_TARGETS) return { error: "CAPACITY" };
          lexiconsSnapshot.set(lexicon.id, lexiconSettingsKey(lexicon));

          const pool = getEntityPool(op.entityType);
          const random = Alea(
            world.map.seed,
            lexicon.id,
            op.entityType,
            targetIds.join(","),
            String(nextNumber),
            String(opIndex)
          );
          const uniqueLexicon = { ...lexicon, unique: true, max: Math.min(lexicon.max, MAX_BURG_NAME_LENGTH) };
          const legacy = (base: number, min?: number, max?: number, rng?: () => number) =>
            Names.getBase(base, min, max, undefined, rng);

          for (const id of targetIds) {
            const key = `${op.entityType}:${id}`;
            if (op.entityType === "marker" && removedMarkerIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
            const found = findNamedEntity(world, op.entityType, id);
            if (!found) return { error: "STALE_PROPOSAL" };
            if (found.lock) {
              if (!recordSkip({ id: key, name: found.name, op: op.kind, reason: "locked" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (!op.allowCustomLabel && hasCustomEntityLabel(found)) {
              if (!recordSkip({ id: key, name: found.name, op: op.kind, reason: "label" }))
                return { error: "CAPACITY" };
              continue;
            }
            const after = generateLexiconName(uniqueLexicon, random, pool.set, legacy);
            if (after === undefined || after.length > MAX_BURG_NAME_LENGTH) {
              if (after !== undefined && !pool.counts.has(nameKey(after))) pool.set.delete(nameKey(after));
              if (!recordSkip({ id: key, name: found.name, op: op.kind, reason: "exhausted" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (!rememberTarget(key)) return { error: "CAPACITY" };
            const prev = plannedEntityName.get(key)?.after ?? found.name;
            releaseEntityName(op.entityType, prev);
            claimEntityName(op.entityType, after);
            if (!plannedEntityName.has(key)) plannedEntityOrder.push(key);
            plannedEntityName.set(key, { type: op.entityType, id, oldName: found.name, after });
            lockSet.add(found.entity);
          }
          break;
        }

        case "update_burg": {
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          const st = getBurgState(id, burg);
          const subOps: { op: string; args: unknown[] }[] = [];
          let demotedCapital: (Burg & { name: string }) | undefined;
          if (op.capital === true && !st.capital) {
            const currentCapId = plannedStateCapital.get(st.state) ?? world.states[st.state]?.capital ?? 0;
            const oldCap = currentCapId && currentCapId !== id ? isLivingBurg(world, currentCapId) : undefined;
            if (oldCap?.lock) {
              if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
                return { error: "CAPACITY" };
              continue;
            }
            demotedCapital = oldCap;
            subOps.push({ op: "Burgs.setCapital", args: [id] });
          }
          if (op.group !== undefined && op.group !== st.group) {
            subOps.push({ op: "Burgs.setGroup", args: [id, op.group] });
          }
          if (op.type !== undefined && op.type !== st.type) {
            subOps.push({ op: "Burgs.setType", args: [id, op.type] });
          }
          let nextCulture: number | undefined;
          if (op.cultureId !== undefined) {
            const cultureNum = Number(op.cultureId.slice(8));
            if (cultureNum !== st.culture) {
              if (cultureNum > 0 && !isLivingCulture(world, cultureNum)) return { error: "NOT_FOUND" };
              nextCulture = cultureNum;
              subOps.push({ op: "Burgs.setCulture", args: [id, cultureNum] });
            }
          }
          const nextBuildings: Partial<Record<BurgBuilding, boolean>> = {};
          if (op.buildings) {
            for (const building of BURG_BUILDINGS) {
              const requested = op.buildings[building];
              if (requested !== undefined && st.buildings[building] !== requested) {
                nextBuildings[building] = requested;
                subOps.push({ op: "Burgs.setBuilding", args: [id, building, requested] });
              }
            }
          }
          if (!subOps.length) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          if (op.capital === true && !st.capital) {
            st.capital = true;
            if (st.state > 0) plannedStateCapital.set(st.state, id);
            if (demotedCapital) {
              getBurgState(demotedCapital.i, demotedCapital).capital = false;
              lockSet.add(demotedCapital);
            }
          }
          if (op.group !== undefined) st.group = op.group;
          if (op.type !== undefined) st.type = op.type;
          if (nextCulture !== undefined) st.culture = nextCulture;
          for (const [b, val] of Object.entries(nextBuildings)) st.buildings[b as BurgBuilding] = val;
          orderedOps.push(...subOps);
          plannedEdits.push({ kind: "update_burg", key: op.id, name: burg.name, burgId: id });
          editedBurgIds.add(id);
          lockSet.add(burg);
          break;
        }

        case "set_lore": {
          const subOps: { op: string; args: unknown[] }[] = [];
          if (op.name !== undefined) {
            const clean = op.name.normalize("NFC").trim();
            if (!clean || clean.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
            if (clean !== loreState.name) {
              subOps.push({ op: "Lore.rename", args: [clean] });
              loreState.name = clean;
            }
          }
          if (op.year !== undefined && op.year !== loreState.year) {
            subOps.push({ op: "Lore.setYear", args: [op.year] });
            loreState.year = op.year;
          }
          if (op.era !== undefined) {
            const cleanEra = op.era.normalize("NFC").trim();
            const cleanShort = op.eraShort !== undefined ? op.eraShort.normalize("NFC").trim() : undefined;
            if (!cleanEra || (cleanShort !== undefined && !cleanShort)) return { error: "UNSUPPORTED_VALUE" };
            if (cleanEra !== loreState.era || (cleanShort !== undefined && cleanShort !== loreState.eraShort)) {
              subOps.push({
                op: "Lore.setEra",
                args: cleanShort === undefined ? [cleanEra] : [cleanEra, cleanShort]
              });
              loreState.era = cleanEra;
              if (cleanShort !== undefined) loreState.eraShort = cleanShort;
            }
          }
          if (op.description !== undefined && op.description !== loreState.description) {
            subOps.push({ op: "Lore.setDescription", args: [op.description] });
            loreState.description = op.description;
          }
          if (!subOps.length) {
            if (!recordSkip({ id: "lore", name: "Lore", op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget("lore")) return { error: "CAPACITY" };
          orderedOps.push(...subOps);
          plannedEdits.push({ kind: "set_lore", key: "lore", name: "Lore" });
          break;
        }

        case "set_note": {
          const found = findNoteEntity(world, op.id);
          if (!found) return { error: "NOT_FOUND" };
          if (found.burgId !== undefined && removedBurgIds.has(found.burgId)) return { error: "UNSUPPORTED_VALUE" };
          if (found.markerId !== undefined && removedMarkerIds.has(found.markerId)) {
            return { error: "UNSUPPORTED_VALUE" };
          }
          const oldNote = found.note ?? "";
          const currentNote = plannedNotes.get(op.id)?.after ?? oldNote;
          if (op.html === currentNote) {
            if (!recordSkip({ id: op.id, name: found.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          if (!plannedNotes.has(op.id)) plannedNoteOrder.push(op.id);
          plannedNotes.set(op.id, { name: found.name, oldNote, after: op.html });
          break;
        }

        case "move_burg": {
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          const point = resolveSpatialPoint(world, op);
          if (!point) return { error: "UNSUPPORTED_VALUE" };
          const st = getBurgState(id, burg);
          const sameSpot = point.cell === st.cell && rn(point.x, 2) === st.x && rn(point.y, 2) === st.y;
          if (sameSpot) {
            if (op.setPort === undefined || (!movedBurgIds.has(id) && op.setPort === Boolean(burg.port))) {
              if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
                return { error: "CAPACITY" };
              continue;
            }
            if (!rememberTarget(op.id)) return { error: "CAPACITY" };
            orderedOps.push({ op: "Burgs.setPort", args: [id, op.setPort] });
            plannedEdits.push({ kind: "set_burg_port", key: op.id, name: burg.name, burgId: id });
            editedBurgIds.add(id);
            lockSet.add(burg);
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          st.cell = point.cell;
          st.x = rn(point.x, 2);
          st.y = rn(point.y, 2);
          st.state = world.cells.state?.[point.cell] ?? st.state;
          orderedOps.push({ op: "Burgs.move", args: [id, point.x, point.y] });
          if (op.setPort !== undefined) orderedOps.push({ op: "Burgs.setPort", args: [id, op.setPort] });
          plannedEdits.push({
            kind: "move_burg",
            key: op.id,
            name: burg.name,
            burgId: id,
            fromX: rn(burg.x, 2),
            fromY: rn(burg.y, 2),
            fromCell: burg.cell
          });
          movedBurgIds.add(id);
          editedBurgIds.add(id);
          lockSet.add(burg);
          break;
        }

        case "set_burg_port": {
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!movedBurgIds.has(id) && Boolean(burg.port) === op.port) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          orderedOps.push({ op: "Burgs.setPort", args: [id, op.port] });
          plannedEdits.push({ kind: "set_burg_port", key: op.id, name: burg.name, burgId: id });
          editedBurgIds.add(id);
          lockSet.add(burg);
          break;
        }

        case "add_burg": {
          const point = resolveSpatialPoint(world, op);
          if (!point) return { error: "UNSUPPORTED_VALUE" };
          if (op.people !== undefined && !validPopUnits) return { error: "UNSUPPORTED_VALUE" };
          let cleanName: string | undefined;
          if (op.name !== undefined) {
            cleanName = op.name.normalize("NFC").trim();
            if (!cleanName || cleanName.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
          }
          let cultureNum: number | undefined;
          if (op.cultureId !== undefined) {
            cultureNum = Number(op.cultureId.slice(8));
            if (cultureNum > 0 && !isLivingCulture(world, cultureNum)) return { error: "NOT_FOUND" };
          }
          if (!rememberTarget(`add_burg:${opIndex}`)) return { error: "CAPACITY" };
          if (cleanName) {
            claimBurgName(cleanName);
            addedBurgCustomNames.push(cleanName);
          }
          const addIdx = orderedOps.length;
          orderedOps.push({ op: "Burgs.add", args: [point.x, point.y] });
          if (cleanName !== undefined) orderedOps.push({ op: "Burgs.rename", args: [{ result: addIdx }, cleanName] });
          if (op.people !== undefined) {
            orderedOps.push({ op: "Burgs.setPopulation", args: [{ result: addIdx }, op.people] });
            usesPopulation = true;
          }
          if (op.port === true) orderedOps.push({ op: "Burgs.setPort", args: [{ result: addIdx }, true] });
          if (op.group !== undefined) orderedOps.push({ op: "Burgs.setGroup", args: [{ result: addIdx }, op.group] });
          if (op.type !== undefined) orderedOps.push({ op: "Burgs.setType", args: [{ result: addIdx }, op.type] });
          if (cultureNum !== undefined) {
            orderedOps.push({ op: "Burgs.setCulture", args: [{ result: addIdx }, cultureNum] });
          }
          const nameOrigin: "generated" | "manual" = cleanName !== undefined ? "manual" : "generated";
          addedBurgOrigins.push(nameOrigin);
          plannedEdits.push({ kind: "add_burg", key: `add_burg:${opIndex}`, name: cleanName ?? "", nameOrigin });
          break;
        }

        case "remove_burg": {
          const id = Number(op.id.slice(5));
          const burg = isLivingBurg(world, id);
          if (!burg) return { error: "NOT_FOUND" };
          if (removedBurgIds.has(id)) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (burg.lock) {
            if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (plannedPop.has(id) || plannedName.has(id) || editedBurgIds.has(id) || plannedNotes.has(op.id)) {
            return { error: "UNSUPPORTED_VALUE" };
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          releaseBurgName(burg.name);
          removedBurgIds.add(id);
          orderedOps.push({ op: "Burgs.remove", args: [id] });
          plannedEdits.push({ kind: "remove_burg", key: op.id, name: burg.name, burgId: id });
          lockSet.add(burg);
          break;
        }

        case "place_marker": {
          const point = resolveSpatialPoint(world, op);
          if (!point) return { error: "UNSUPPORTED_VALUE" };
          const cleanType = op.type.normalize("NFC").trim();
          if (!cleanType) return { error: "UNSUPPORTED_VALUE" };
          const details: Record<string, string> = {};
          if (op.name !== undefined) {
            const cleanName = op.name.normalize("NFC").trim();
            if (!cleanName || cleanName.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
            details.name = cleanName;
          }
          if (op.note !== undefined) details.note = op.note;
          if (op.icon !== undefined) {
            const cleanIcon = op.icon.normalize("NFC").trim();
            if (!cleanIcon) return { error: "UNSUPPORTED_VALUE" };
            details.icon = cleanIcon;
          }
          if (!rememberTarget(`place_marker:${opIndex}`)) return { error: "CAPACITY" };
          orderedOps.push({ op: "Markers.place", args: [point.x, point.y, cleanType, details] });
          plannedEdits.push({
            kind: "place_marker",
            key: `place_marker:${opIndex}`,
            name: details.name ?? cleanType,
            newNote: op.note
          });
          break;
        }

        case "move_marker": {
          const id = Number(op.id.slice(7));
          const marker = isLivingMarker(world, id);
          if (!marker) return { error: "NOT_FOUND" };
          if (removedMarkerIds.has(id)) return { error: "UNSUPPORTED_VALUE" };
          if (marker.lock) {
            if (!recordSkip({ id: op.id, name: marker.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          const point = resolveSpatialPoint(world, op);
          if (!point) return { error: "UNSUPPORTED_VALUE" };
          const curPos = plannedMarkerPos.get(id) ?? { cell: marker.cell, x: rn(marker.x, 1), y: rn(marker.y, 1) };
          if (point.cell === curPos.cell && rn(point.x, 1) === curPos.x && rn(point.y, 1) === curPos.y) {
            if (!recordSkip({ id: op.id, name: marker.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          plannedMarkerPos.set(id, { cell: point.cell, x: rn(point.x, 1), y: rn(point.y, 1) });
          movedMarkerIds.add(id);
          orderedOps.push({ op: "Markers.move", args: [id, point.x, point.y] });
          plannedEdits.push({
            kind: "move_marker",
            key: op.id,
            name: marker.name,
            markerId: id,
            fromX: rn(marker.x, 1),
            fromY: rn(marker.y, 1),
            fromCell: marker.cell
          });
          lockSet.add(marker);
          break;
        }

        case "remove_marker": {
          const id = Number(op.id.slice(7));
          const marker = isLivingMarker(world, id);
          if (!marker) return { error: "NOT_FOUND" };
          if (removedMarkerIds.has(id)) {
            if (!recordSkip({ id: op.id, name: marker.name, op: op.kind, reason: "unchanged" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (marker.lock) {
            if (!recordSkip({ id: op.id, name: marker.name, op: op.kind, reason: "locked" }))
              return { error: "CAPACITY" };
            continue;
          }
          if (plannedEntityName.has(op.id) || movedMarkerIds.has(id) || plannedNotes.has(op.id)) {
            return { error: "UNSUPPORTED_VALUE" };
          }
          if (!rememberTarget(op.id)) return { error: "CAPACITY" };
          removedMarkerIds.add(id);
          orderedOps.push({ op: "Markers.remove", args: [id] });
          plannedEdits.push({ kind: "remove_marker", key: op.id, name: marker.name, markerId: id });
          lockSet.add(marker);
          break;
        }
      }
    }

    // Reconcile net no-ops for burg population & renames and non-burg entity renames:
    for (const id of [...plannedPop.keys()]) {
      const burg = isLivingBurg(world, id)!;
      if (rawPopFor(plannedPop.get(id)!) === (burg.population ?? 0)) {
        plannedPop.delete(id);
        if (!recordSkip({ id: `burg:${id}`, name: burg.name, op: "set_burg_population", reason: "unchanged" })) {
          return { error: "CAPACITY" };
        }
      }
    }
    for (const id of [...plannedName.keys()]) {
      const burg = isLivingBurg(world, id)!;
      if (plannedName.get(id)!.after === burg.name) {
        plannedName.delete(id);
        if (!recordSkip({ id: `burg:${id}`, name: burg.name, op: "rename_burg", reason: "unchanged" })) {
          return { error: "CAPACITY" };
        }
      }
    }
    for (const key of [...plannedEntityName.keys()]) {
      const entry = plannedEntityName.get(key)!;
      if (entry.after === entry.oldName) {
        plannedEntityName.delete(key);
        if (!recordSkip({ id: key, name: entry.oldName, op: "rename_entity", reason: "unchanged" })) {
          return { error: "CAPACITY" };
        }
      }
    }
    for (const key of [...plannedNotes.keys()]) {
      const entry = plannedNotes.get(key)!;
      if (entry.after === entry.oldNote) {
        plannedNotes.delete(key);
        if (!recordSkip({ id: key, name: entry.name, op: "set_note", reason: "unchanged" })) {
          return { error: "CAPACITY" };
        }
      }
    }

    const activeBurgIds = touchedBurgIds.filter(id => plannedPop.has(id) || plannedName.has(id));
    if (plannedName.size > 0 || addedBurgCustomNames.length > 0) {
      const excluded = new Set([...plannedName.keys(), ...removedBurgIds]);
      const finalUsed = new Set(livingBurgNames(world, excluded));
      for (const { after } of plannedName.values()) {
        const key = nameKey(after);
        if (finalUsed.has(key)) return { error: "UNSUPPORTED_VALUE" };
        finalUsed.add(key);
      }
      for (const custom of addedBurgCustomNames) {
        const key = nameKey(custom);
        if (finalUsed.has(key)) return { error: "UNSUPPORTED_VALUE" };
        finalUsed.add(key);
      }
    }

    const assistantOps: { op: string; args: unknown[] }[] = [...orderedOps];
    for (const id of activeBurgIds) {
      const pop = plannedPop.get(id);
      if (pop !== undefined) assistantOps.push({ op: "Burgs.setPopulation", args: [id, pop] });
      const rename = plannedName.get(id);
      if (rename !== undefined) assistantOps.push({ op: "Burgs.rename", args: [id, rename.after] });
    }
    for (const key of plannedEntityOrder) {
      const rename = plannedEntityName.get(key);
      if (!rename) continue;
      assistantOps.push({ op: RENAME_OP_BY_ENTITY[rename.type], args: [rename.id, rename.after] });
    }
    for (const key of plannedNoteOrder) {
      const note = plannedNotes.get(key);
      if (!note) continue;
      assistantOps.push({ op: "Notes.write", args: [key, note.after] });
    }

    const summary =
      command.summary?.trim() ||
      defaultSummary(plannedPop.size, plannedName.size, plannedEntityName.size, plannedNotes.size, plannedEdits);

    if (!assistantOps.length) {
      if (skipped.length > 0 && skipped.every(item => item.reason === "exhausted")) return { error: "NAMES_EXHAUSTED" };
      if (skipped.length > 0 && skipped.every(item => item.reason === "unchanged")) return { error: "NO_CHANGE" };
      const proposalId = `proposal-${++this.#draftSeq}`;
      const unchangedDraft: StoredDraft = {
        sessionId,
        requestId: command.requestId,
        signature,
        summary,
        world,
        scale,
        rate: urbanization.rate,
        usesPopulation: false,
        lexiconsSnapshot,
        checks: [],
        lockTargets: [],
        addedBurgs: [],
        removedBurgs: [],
        changes: [],
        skipped
      };
      this.#drafts.set(proposalId, unchangedDraft);
      return this.#view(proposalId, unchangedDraft);
    }

    // Protect live nameCounters during draft execution (Burgs.add / Markers.place invoke MapText.name).
    const savedCounters = world.map.textResources?.nameCounters
      ? { ...world.map.textResources.nameCounters }
      : undefined;
    let proposal: Proposal | string;
    try {
      proposal = Proposals.propose(summary, assistantOps, nextNumber, this.#mapId);
    } finally {
      if (savedCounters && world.map.textResources) world.map.textResources.nameCounters = savedCounters;
    }
    if (proposal === "These operations change nothing") return { error: "NO_CHANGE" };
    if (typeof proposal === "string") return { error: "UNSUPPORTED_VALUE" };

    const checks: BurgCheck[] = [];
    const changes: ProposalChangeItem[] = [];
    const addedBurgs: AddedBurgOrigin[] = [];
    const removedBurgs: RemovedBurgOrigin[] = [];
    const seenChangeKeys = new Set<string>();
    const pushChange = (item: ProposalChangeItem) => {
      changes.push(item);
    };

    // 1. Existing burg population & rename changes:
    for (const id of activeBurgIds) {
      const burg = isLivingBurg(world, id)!;
      const key = `burg:${id}`;
      const check: BurgCheck = { id, burg };
      if (plannedPop.has(id)) {
        const popRow = proposal.change.find(row => row.key === key && row.field === "population");
        if (!popRow || typeof popRow.after !== "number" || !Number.isFinite(popRow.after)) {
          return { error: "UNSUPPORTED_VALUE" };
        }
        check.rawPopBefore = burg.population ?? 0;
        check.rawPopAfter = popRow.after;
        check.popBeforePeople = burgPeople(world, check.rawPopBefore);
        check.popAfterPeople = burgPeople(world, check.rawPopAfter);
        pushChange({
          id: key,
          name: burg.name,
          field: "population",
          before: check.popBeforePeople,
          after: check.popAfterPeople
        });
      }
      const rename = plannedName.get(id);
      if (rename !== undefined) {
        const nameRow = proposal.change.find(row => row.key === key && row.field === "name");
        if (!nameRow || nameRow.after !== rename.after) return { error: "UNSUPPORTED_VALUE" };
        check.nameBefore = burg.name;
        check.nameAfter = rename.after;
        check.originBefore = burgNameOrigin(burg);
        check.originAfter = rename.originAfter;
        check.labelTextBefore = burg.label?.text;
        pushChange({
          id: key,
          name: burg.name,
          field: "name",
          before: burg.name,
          after: rename.after
        });
      }
      checks.push(check);
    }

    // 2. Non-burg entity renames and entity notes:
    for (const key of plannedEntityOrder) {
      const rename = plannedEntityName.get(key);
      if (!rename) continue;
      const nameRow = proposal.change.find(row => row.key === key && row.field === "name");
      if (!nameRow || typeof nameRow.after !== "string") return { error: "UNSUPPORTED_VALUE" };
      pushChange({ id: key, name: rename.oldName, field: "name", before: rename.oldName, after: nameRow.after });
    }
    for (const key of plannedNoteOrder) {
      const note = plannedNotes.get(key);
      if (!note) continue;
      const noteRow = proposal.change.find(row => row.key === key && row.field === "note");
      if (!noteRow) continue;
      pushChange({
        id: key,
        name: note.name,
        field: "note",
        before: safeSlice(String(noteRow.before ?? ""), MAX_NOTE_LENGTH),
        after: safeSlice(String(noteRow.after ?? ""), MAX_NOTE_LENGTH)
      });
    }

    // 3. Spatial, burg attribute, lore, note, and marker changes:
    const addedBurgRows = proposal.change.filter(
      row => row.key.startsWith("burg:") && !row.field && row.before === undefined && row.after
    );
    let addedBurgCursor = 0;
    const addedMarkerRows = proposal.change.filter(
      row => row.key.startsWith("marker:") && !row.field && row.before === undefined && row.after
    );
    let addedMarkerCursor = 0;

    for (const edit of plannedEdits) {
      const dedupeKey = `${edit.kind}:${edit.key}`;
      if (edit.kind !== "add_burg" && edit.kind !== "place_marker" && seenChangeKeys.has(dedupeKey)) continue;
      seenChangeKeys.add(dedupeKey);

      switch (edit.kind) {
        case "update_burg": {
          const burg = isLivingBurg(world, edit.burgId!)!;
          const capRow = proposal.change.find(r => r.key === edit.key && r.field === "capital");
          if (capRow && !seenChangeKeys.has(`capital:${edit.key}`)) {
            seenChangeKeys.add(`capital:${edit.key}`);
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "capital",
              before: Boolean(capRow.before),
              after: Boolean(capRow.after)
            });
          }
          const groupRow = proposal.change.find(r => r.key === edit.key && r.field === "group");
          if (groupRow) {
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "group",
              before: safeSlice(String(groupRow.before ?? ""), 512),
              after: safeSlice(String(groupRow.after ?? ""), 512)
            });
          }
          const typeRow = proposal.change.find(r => r.key === edit.key && r.field === "type");
          if (typeRow) {
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "type",
              before: safeSlice(String(typeRow.before ?? ""), 512),
              after: safeSlice(String(typeRow.after ?? ""), 512)
            });
          }
          const cultureRow = proposal.change.find(r => r.key === edit.key && r.field === "culture");
          if (cultureRow) {
            const label = (val: unknown) => {
              const idx = typeof val === "number" ? val : 0;
              const culture = world.cultures[idx];
              return safeSlice(
                culture && !culture.removed ? `${culture.name} (culture:${idx})` : `culture:${idx}`,
                512
              );
            };
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "culture",
              before: label(cultureRow.before),
              after: label(cultureRow.after)
            });
          }
          const beforeBuildings: string[] = [];
          const afterBuildings: string[] = [];
          for (const building of BURG_BUILDINGS) {
            const row = proposal.change.find(r => r.key === edit.key && r.field === building);
            if (!row) continue;
            beforeBuildings.push(`${building}: ${row.before ? "on" : "off"}`);
            afterBuildings.push(`${building}: ${row.after ? "on" : "off"}`);
          }
          if (beforeBuildings.length) {
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "buildings",
              before: safeSlice(beforeBuildings.join(", "), 512),
              after: safeSlice(afterBuildings.join(", "), 512)
            });
          }
          break;
        }

        case "move_burg": {
          const burg = isLivingBurg(world, edit.burgId!)!;
          const xRow = proposal.change.find(r => r.key === edit.key && r.field === "x");
          const yRow = proposal.change.find(r => r.key === edit.key && r.field === "y");
          const cellRow = proposal.change.find(r => r.key === edit.key && r.field === "cell");
          const afterX = typeof xRow?.after === "number" ? rn(xRow.after, 2) : rn(burg.x, 2);
          const afterY = typeof yRow?.after === "number" ? rn(yRow.after, 2) : rn(burg.y, 2);
          const afterCell = typeof cellRow?.after === "number" ? cellRow.after : burg.cell;
          if (xRow || yRow || cellRow) {
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "location",
              before: `cell ${edit.fromCell} (${edit.fromX}, ${edit.fromY})`,
              after: `cell ${afterCell} (${afterX}, ${afterY})`,
              location: { x: afterX, y: afterY, fromX: edit.fromX, fromY: edit.fromY }
            });
          }
          const portRow = proposal.change.find(r => r.key === edit.key && r.field === "port");
          if (
            portRow &&
            Boolean(portRow.before) !== Boolean(portRow.after) &&
            !seenChangeKeys.has(`port:${edit.key}`)
          ) {
            seenChangeKeys.add(`port:${edit.key}`);
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "port",
              before: Boolean(portRow.before),
              after: Boolean(portRow.after),
              location: { x: afterX, y: afterY }
            });
          }
          break;
        }

        case "set_burg_port": {
          if (seenChangeKeys.has(`port:${edit.key}`)) break;
          const burg = isLivingBurg(world, edit.burgId!)!;
          const portRow = proposal.change.find(r => r.key === edit.key && r.field === "port");
          if (portRow && Boolean(portRow.before) !== Boolean(portRow.after)) {
            seenChangeKeys.add(`port:${edit.key}`);
            const xRow = proposal.change.find(r => r.key === edit.key && r.field === "x");
            const yRow = proposal.change.find(r => r.key === edit.key && r.field === "y");
            pushChange({
              id: edit.key,
              name: burg.name,
              field: "port",
              before: Boolean(portRow.before),
              after: Boolean(portRow.after),
              location: {
                x: typeof xRow?.after === "number" ? rn(xRow.after, 2) : rn(burg.x, 2),
                y: typeof yRow?.after === "number" ? rn(yRow.after, 2) : rn(burg.y, 2)
              }
            });
          }
          break;
        }

        case "add_burg": {
          const row = addedBurgRows[addedBurgCursor++];
          const nameOrigin = addedBurgOrigins[addedBurgCursor - 1] ?? "generated";
          if (!row) return { error: "UNSUPPORTED_VALUE" };
          const created = row.after as Burg;
          const createdName = typeof created.name === "string" && created.name ? created.name : row.key;
          addedBurgs.push({ id: created.i, name: createdName, nameOrigin });
          const summaryParts = [createdName, `cell ${created.cell}`];
          if (validPopUnits && typeof created.population === "number") {
            summaryParts.push(String(burgPeople(world, created.population)));
          }
          if (created.port) summaryParts.push("port");
          pushChange({
            id: row.key,
            name: createdName,
            field: "burg",
            before: "",
            after: safeSlice(summaryParts.join(" · "), 512),
            location: { x: rn(created.x, 2), y: rn(created.y, 2) }
          });
          break;
        }

        case "remove_burg": {
          const burg = isLivingBurg(world, edit.burgId!)!;
          const removedRow = proposal.change.find(r => r.key === edit.key && r.field === "removed" && r.after === true);
          if (!removedRow) return { error: "UNSUPPORTED_VALUE" };
          removedBurgs.push({ id: burg.i, burg, originBefore: burgNameOrigin(burg) });
          pushChange({
            id: edit.key,
            name: burg.name,
            field: "burg",
            before: safeSlice(burg.name, 512),
            after: "",
            location: { x: rn(burg.x, 2), y: rn(burg.y, 2) }
          });
          break;
        }

        case "set_lore": {
          const oldLore = readLore(world);
          const nameRow = proposal.change.find(r => r.key === Change.LORE && r.field === "name");
          if (nameRow) {
            pushChange({
              id: "lore",
              name: "Lore",
              field: "lore_name",
              before: String(nameRow.before ?? ""),
              after: String(nameRow.after ?? "")
            });
          }
          const yearRow = proposal.change.find(r => r.key === Change.LORE && r.field === "calendar.year");
          if (yearRow && typeof yearRow.after === "number") {
            pushChange({
              id: "lore",
              name: "Lore",
              field: "lore_year",
              before: typeof yearRow.before === "number" ? yearRow.before : oldLore.year,
              after: yearRow.after
            });
          }
          const eraRow = proposal.change.find(r => r.key === Change.LORE && r.field === "calendar.era");
          const eraShortRow = proposal.change.find(r => r.key === Change.LORE && r.field === "calendar.eraShort");
          if (eraRow || eraShortRow) {
            const nextEra = typeof eraRow?.after === "string" ? eraRow.after : oldLore.era;
            const nextShort = typeof eraShortRow?.after === "string" ? eraShortRow.after : oldLore.eraShort;
            pushChange({
              id: "lore",
              name: "Lore",
              field: "lore_era",
              before: safeSlice(oldLore.eraShort ? `${oldLore.era} (${oldLore.eraShort})` : oldLore.era, 512),
              after: safeSlice(nextShort ? `${nextEra} (${nextShort})` : nextEra, 512)
            });
          }
          const descRow = proposal.change.find(r => r.key === Change.LORE && r.field === "description");
          if (descRow) {
            pushChange({
              id: "lore",
              name: "Lore",
              field: "lore_description",
              before: safeSlice(String(descRow.before ?? ""), MAX_DESCRIPTION_LENGTH),
              after: safeSlice(String(descRow.after ?? ""), MAX_DESCRIPTION_LENGTH)
            });
          }
          break;
        }

        case "place_marker": {
          const row = addedMarkerRows[addedMarkerCursor++];
          if (!row) return { error: "UNSUPPORTED_VALUE" };
          const created = row.after as Marker;
          const createdName = typeof created.name === "string" && created.name ? created.name : row.key;
          const loc = { x: rn(created.x, 2), y: rn(created.y, 2) };
          pushChange({
            id: row.key,
            name: createdName,
            field: "marker",
            before: "",
            after: safeSlice(`${createdName} (${created.type})`, 512),
            location: loc
          });
          if (edit.newNote !== undefined && typeof created.note === "string" && created.note.length > 0) {
            pushChange({
              id: row.key,
              name: createdName,
              field: "note",
              before: "",
              after: safeSlice(created.note, MAX_NOTE_LENGTH),
              location: loc
            });
          }
          break;
        }

        case "move_marker": {
          const marker = isLivingMarker(world, edit.markerId!)!;
          const xRow = proposal.change.find(r => r.key === edit.key && r.field === "x");
          const yRow = proposal.change.find(r => r.key === edit.key && r.field === "y");
          const cellRow = proposal.change.find(r => r.key === edit.key && r.field === "cell");
          if (xRow || yRow || cellRow) {
            const afterX = typeof xRow?.after === "number" ? rn(xRow.after, 1) : rn(marker.x, 1);
            const afterY = typeof yRow?.after === "number" ? rn(yRow.after, 1) : rn(marker.y, 1);
            const afterCell = typeof cellRow?.after === "number" ? cellRow.after : marker.cell;
            pushChange({
              id: edit.key,
              name: marker.name,
              field: "location",
              before: `cell ${edit.fromCell} (${edit.fromX}, ${edit.fromY})`,
              after: `cell ${afterCell} (${afterX}, ${afterY})`,
              location: { x: afterX, y: afterY, fromX: edit.fromX, fromY: edit.fromY }
            });
          }
          break;
        }

        case "remove_marker": {
          const marker = isLivingMarker(world, edit.markerId!)!;
          const removedRow = proposal.change.find(r => r.key === edit.key && !r.field && r.after === undefined);
          if (!removedRow) return { error: "UNSUPPORTED_VALUE" };
          pushChange({
            id: edit.key,
            name: marker.name,
            field: "marker",
            before: safeSlice(`${marker.name} (${marker.type})`, 512),
            after: "",
            location: { x: rn(marker.x, 2), y: rn(marker.y, 2) }
          });
          break;
        }
      }
    }

    // Surface any capital demotion caused as a side effect of Burgs.setCapital:
    for (const row of proposal.change) {
      if (!row.key.startsWith("burg:") || row.field !== "capital" || seenChangeKeys.has(`capital:${row.key}`)) continue;
      if (Boolean(row.before) === Boolean(row.after)) continue;
      const demoted = isLivingBurg(world, Number(row.key.slice(5)));
      if (!demoted) continue;
      seenChangeKeys.add(`capital:${row.key}`);
      pushChange({
        id: row.key,
        name: demoted.name,
        field: "capital",
        before: Boolean(row.before),
        after: Boolean(row.after)
      });
    }

    if (!changes.length) return { error: "NO_CHANGE" };
    if (changes.length > MAX_PROPOSAL_CHANGES) return { error: "CAPACITY" };

    const proposalId = `proposal-${nextNumber}`;
    const draft: StoredDraft = {
      sessionId,
      requestId: command.requestId,
      signature,
      summary,
      world,
      scale,
      rate: urbanization.rate,
      usesPopulation,
      lexiconsSnapshot,
      checks,
      lockTargets: [...lockSet].map(entity => ({ entity })),
      addedBurgs,
      removedBurgs,
      changes,
      skipped,
      proposal
    };
    const view = this.#view(proposalId, draft);
    if (utf8ByteLength(JSON.stringify(view)) > MAX_REPLY_BYTES) return { error: "CAPACITY" };

    this.#draftSeq = nextNumber;
    this.#drafts.set(proposalId, draft);
    return view;
  }

  act(proposalId: string, action: Action | "discard"): ProposalResult {
    const draft = this.#drafts.get(proposalId);
    if (!draft) return { error: "UNKNOWN_PROPOSAL" };
    const { proposal } = draft;
    const next = proposal && ACTION_BY_STATE[proposal.state];
    if (action === "discard") {
      if (!proposal || next !== "apply") return { error: "FORBIDDEN" };
      Proposals.discard(proposal);
      return this.#view(proposalId, draft);
    }
    if (!proposal || action !== next) return { error: "FORBIDDEN" };
    if (draft.stale) return { error: "STALE_PROPOSAL" };
    if (!globalThis.options?.map || options.app.mode) return { error: "MAP_BUSY" };
    if (options.map.viewOnly) return { error: "FORBIDDEN" };

    const checkError = this.#check(draft, action);
    if (checkError) {
      if (action === "apply" && checkError === "STALE_PROPOSAL") draft.stale = true;
      return { error: checkError };
    }
    if (!Proposals.run(action, proposal, this.#mapId)) {
      if (action === "apply") draft.stale = true;
      return { error: "STALE_PROPOSAL" };
    }

    const editor = findEl("burgEditor");
    for (const check of draft.checks) {
      if (check.nameAfter !== undefined && check.originBefore !== undefined && check.originAfter !== undefined) {
        restoreBurgNameOrigin(check.burg, action === "undo" ? check.originBefore : check.originAfter);
      }
      if (check.popAfterPeople !== undefined && editor?.dataset.burgId === String(check.id)) {
        const input = findEl<HTMLInputElement>("burgPopulation");
        if (input) input.value = String(action === "undo" ? check.popBeforePeople : check.popAfterPeople);
      }
    }
    if (action !== "undo") {
      for (const added of draft.addedBurgs) {
        const created = pack.burgs[added.id];
        if (created && !created.removed) restoreBurgNameOrigin(created, added.nameOrigin);
      }
    } else {
      for (const removed of draft.removedBurgs) {
        const restored = pack.burgs[removed.id];
        if (restored && !restored.removed) restoreBurgNameOrigin(restored, removed.originBefore);
      }
    }
    return this.#view(proposalId, draft);
  }

  dismiss(proposalId: string): boolean {
    const draft = this.#drafts.get(proposalId);
    if (!draft) return false;
    const { status } = this.#view(proposalId, draft);
    if (status === "pending" || status === "applied") return false;
    this.#drafts.delete(proposalId);
    return true;
  }

  clearFinished(): number {
    let removed = 0;
    for (const [id, draft] of [...this.#drafts.entries()]) {
      const { status } = this.#view(id, draft);
      if (status === "stale" || status === "discarded" || status === "unchanged") {
        this.#drafts.delete(id);
        removed++;
      }
    }
    return removed;
  }

  disconnect(sessionId: string): void {
    for (const [id, selection] of this.#selections) {
      if (selection.sessionId === sessionId) this.#selections.delete(id);
    }
  }

  reset(): void {
    this.#selections.clear();
    this.#drafts.clear();
    this.#mapId++;
  }

  #evictOldestFinished(): boolean {
    for (const [id, draft] of this.#drafts) {
      const { status } = this.#view(id, draft);
      if (status === "stale" || status === "discarded" || status === "unchanged") {
        this.#drafts.delete(id);
        return true;
      }
    }
    return false;
  }

  #check(draft: StoredDraft, action: Action): ProposalError | undefined {
    const current = readWorld();
    if (!sameWorld(draft.world, current)) return "STALE_PROPOSAL";
    const { scale, urbanization } = current!.map.units.population;
    const expectsAfter = action === "undo";

    if (!expectsAfter) {
      for (const [lexiconId, expected] of draft.lexiconsSnapshot) {
        const lexicon = availableLexicons().find(entry => entry.id === lexiconId);
        if (!lexicon || lexiconSettingsKey(lexicon) !== expected) return "STALE_PROPOSAL";
      }
    }

    if (draft.usesPopulation && (draft.scale !== scale || draft.rate !== urbanization.rate)) {
      return "STALE_PROPOSAL";
    }

    for (const target of draft.lockTargets) {
      if (target.entity.lock) return "LOCKED";
    }

    const renameTargets = new Set<number>();
    for (const check of draft.checks) {
      if (isLivingBurg(current!, check.id) !== check.burg) return "STALE_PROPOSAL";
      if (check.burg.lock) return "LOCKED";
      if (check.rawPopAfter !== undefined) {
        if (draft.scale !== scale || draft.rate !== urbanization.rate) return "STALE_PROPOSAL";
        const expectedPop = expectsAfter ? check.rawPopAfter : check.rawPopBefore;
        if ((check.burg.population ?? 0) !== expectedPop) return "STALE_PROPOSAL";
      }
      if (check.nameAfter !== undefined) {
        renameTargets.add(check.id);
        const expectedName = expectsAfter ? check.nameAfter : check.nameBefore;
        const expectedOrigin = expectsAfter ? check.originAfter : check.originBefore;
        const expectedLabel =
          expectsAfter && check.labelTextBefore !== undefined ? check.nameAfter : check.labelTextBefore;
        if (
          check.burg.name !== expectedName ||
          burgNameOrigin(check.burg) !== expectedOrigin ||
          check.burg.label?.text !== expectedLabel
        ) {
          return "STALE_PROPOSAL";
        }
      }
    }

    const manualAddedBurgs = draft.addedBurgs.filter(added => added.nameOrigin === "manual");
    if (
      renameTargets.size > 0 ||
      (!expectsAfter && manualAddedBurgs.length > 0) ||
      (expectsAfter && draft.removedBurgs.length > 0)
    ) {
      const exclude = new Set(renameTargets);
      if (!expectsAfter) {
        for (const removed of draft.removedBurgs) exclude.add(removed.id);
      }
      const used = new Set(livingBurgNames(current!, exclude));
      for (const check of draft.checks) {
        if (check.nameAfter === undefined) continue;
        const target = nameKey((expectsAfter ? check.nameBefore : check.nameAfter)!);
        if (used.has(target)) return "STALE_PROPOSAL";
        used.add(target);
      }
      if (!expectsAfter) {
        for (const added of manualAddedBurgs) {
          const target = nameKey(added.name);
          if (used.has(target)) return "STALE_PROPOSAL";
          used.add(target);
        }
      } else {
        for (const removed of draft.removedBurgs) {
          const target = nameKey(removed.burg.name);
          if (used.has(target)) return "STALE_PROPOSAL";
          used.add(target);
        }
      }
    }

    if (draft.proposal && !Proposals.can(action, draft.proposal, this.#mapId)) return "STALE_PROPOSAL";
    return undefined;
  }

  #view(proposalId: string, draft: StoredDraft): ProposalView {
    const { proposal, summary, changes, skipped } = draft;
    if (!proposal) {
      return {
        proposalId,
        summary,
        status: "unchanged",
        changes: [],
        skipped: skipped.map(item => ({ ...item }))
      };
    }
    const { state } = proposal;
    const next = ACTION_BY_STATE[state];
    const conflicted = Boolean(next && this.#check(draft, next) === "STALE_PROPOSAL");
    if (state === "proposed" && conflicted) draft.stale = true;
    const stale = state !== "discarded" && (draft.stale || conflicted);
    const status = stale ? "stale" : state === "proposed" ? "pending" : state;
    return {
      proposalId,
      summary,
      status,
      changes: changes.map(item => ({ ...item, ...(item.location ? { location: { ...item.location } } : {}) })),
      skipped: skipped.map(item => ({ ...item }))
    };
  }
}

function resolveSpatialPoint(
  world: MapWorld,
  target: SpatialTarget
): { cell: number; x: number; y: number } | undefined {
  const { cells } = world;
  if (!cells.p?.length) return undefined;
  if (target.cell !== undefined) {
    if (!Number.isSafeInteger(target.cell) || target.cell < 0 || target.cell >= cells.p.length) return undefined;
    const point = cells.p[target.cell];
    if (!point || !Number.isFinite(point[0]) || !Number.isFinite(point[1])) return undefined;
    return { cell: target.cell, x: point[0], y: point[1] };
  }
  const width = world.map.graph?.width;
  const height = world.map.graph?.height;
  if (typeof width === "number" && (target.x < 0 || target.x > width)) return undefined;
  if (typeof height === "number" && (target.y < 0 || target.y > height)) return undefined;
  try {
    const cell = Pack.findCell(target.x, target.y);
    if (cell === undefined) return undefined;
    return { cell, x: target.x, y: target.y };
  } catch {
    return undefined;
  }
}

function parseNamedEntityKey(key: string): { type: NamedEntityType; id: number } | undefined {
  const sep = key.indexOf(":");
  if (sep <= 0) return undefined;
  const type = key.slice(0, sep) as NamedEntityType;
  const id = Number(key.slice(sep + 1));
  if (!Number.isSafeInteger(id) || (type === "marker" ? id < 0 : id <= 0)) return undefined;
  if (!(type in RENAME_OP_BY_ENTITY)) return undefined;
  return { type, id };
}

function findNamedEntity(world: MapWorld, type: NamedEntityType, id: number): NamedEntityRecord | undefined {
  switch (type) {
    case "state": {
      const entity = isLivingState(world, id);
      return entity
        ? {
            id,
            name: entity.name || "",
            lock: entity.lock,
            label: entity.label,
            fullName: entity.fullName,
            note: entity.note,
            entity
          }
        : undefined;
    }
    case "province": {
      const entity = isLivingProvince(world, id);
      return entity
        ? {
            id,
            name: entity.name || "",
            lock: entity.lock,
            label: entity.label,
            fullName: entity.fullName,
            note: entity.note,
            entity
          }
        : undefined;
    }
    case "culture": {
      const entity = isLivingCulture(world, id);
      return entity ? { id, name: entity.name || "", lock: entity.lock, note: entity.note, entity } : undefined;
    }
    case "religion": {
      const entity = isLivingReligion(world, id);
      return entity ? { id, name: entity.name || "", lock: entity.lock, note: entity.note, entity } : undefined;
    }
    case "river": {
      const entity = isLivingRiver(world, id);
      return entity
        ? { id, name: entity.name || "", lock: entity.lock, label: entity.label, note: entity.note, entity }
        : undefined;
    }
    case "feature": {
      const entity = isLivingFeature(world, id);
      return entity ? { id, name: entity.name || "", note: entity.note, entity: {} } : undefined;
    }
    case "marker": {
      const entity = isLivingMarker(world, id);
      return entity ? { id, name: entity.name || "", lock: entity.lock, note: entity.note, entity } : undefined;
    }
  }
}

function findNoteEntity(
  world: MapWorld,
  key: string
): { name: string; note?: string; burgId?: number; markerId?: number } | undefined {
  if (key.startsWith("burg:")) {
    const id = Number(key.slice(5));
    const burg = isLivingBurg(world, id);
    return burg ? { name: burg.name, note: burg.note, burgId: id } : undefined;
  }
  const parsed = parseNamedEntityKey(key);
  if (!parsed) return undefined;
  const found = findNamedEntity(world, parsed.type, parsed.id);
  if (!found) return undefined;
  return {
    name: found.fullName || found.name || key,
    note: found.note,
    ...(parsed.type === "marker" ? { markerId: parsed.id } : {})
  };
}

function hasCustomEntityLabel(found: NamedEntityRecord): boolean {
  const text = found.label?.text;
  if (text === undefined) return false;
  return text !== found.name && text !== found.fullName;
}

function nameKey(name: string): string {
  return name.normalize("NFC").trim();
}

function* livingBurgNames(world: MapWorld, exclude?: ReadonlySet<number>): Iterable<string> {
  for (const burg of world.burgs) {
    if (burg?.i && !burg.removed && typeof burg.name === "string" && !exclude?.has(burg.i)) {
      yield nameKey(burg.name);
    }
  }
}

function* livingEntityNames(world: MapWorld, type: NamedEntityType): Iterable<string> {
  switch (type) {
    case "state":
      for (const s of world.states) if (s?.i && !s.removed && s.name) yield nameKey(s.name);
      return;
    case "province":
      for (const p of world.provinces) if (p?.i && !p.removed && p.name) yield nameKey(p.name);
      return;
    case "culture":
      for (const c of world.cultures) if (c?.i && !c.removed && c.name) yield nameKey(c.name);
      return;
    case "religion":
      for (const r of world.religions) if (r?.i && !r.removed && r.name) yield nameKey(r.name);
      return;
    case "river":
      for (const r of world.rivers) if (r?.i && r.name) yield nameKey(r.name);
      return;
    case "feature":
      for (const f of world.features) if (f?.i && f.name) yield nameKey(f.name);
      return;
    case "marker":
      for (const m of world.markers) if (m && Number.isSafeInteger(m.i) && m.name) yield nameKey(m.name);
      return;
  }
}

function lexiconSettingsKey({ min, max, samples, tokens, strategies, suffixes, forbidden }: Lexicon): string {
  return JSON.stringify([min, max, samples, tokens, strategies, suffixes, forbidden]);
}

function defaultSummary(
  popCount: number,
  burgNameCount: number,
  entityNameCount: number,
  noteCount: number,
  edits: readonly PlannedEdit[]
): string {
  if (!entityNameCount && !noteCount && !edits.length) {
    if (popCount && burgNameCount) return "Update burg names and population";
    if (popCount) return "Set burg population";
    return "Rename burgs";
  }
  if (!popCount && !burgNameCount && !entityNameCount && !edits.length && noteCount) return "Update entity notes";
  const kinds = new Set(edits.map(e => e.kind));
  if (!popCount && !burgNameCount && !entityNameCount && !noteCount && kinds.size === 1) {
    const only = edits[0].kind;
    if (only === "move_burg") return "Move burgs";
    if (only === "set_burg_port") return "Update burg ports";
    if (only === "add_burg") return "Add burgs";
    if (only === "remove_burg") return "Remove burgs";
    if (only === "update_burg") return "Update burg details";
    if (only === "set_lore") return "Update world lore";
    if (only === "place_marker") return "Place markers";
    if (only === "move_marker") return "Move markers";
    if (only === "remove_marker") return "Remove markers";
  }
  if (!popCount && !burgNameCount && !noteCount && !edits.length && entityNameCount) return "Rename map entities";
  return "Update map";
}
