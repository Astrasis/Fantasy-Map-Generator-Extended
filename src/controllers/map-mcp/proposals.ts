import Alea from "alea";
import { type Action, Proposals } from "@/controllers/assistant/proposals";
import { type BurgNameOrigin, burgNameOrigin, restoreBurgNameOrigin } from "@/model/political/burg-name-origin";
import type { Burg } from "@/model/political/burgs-generator";
import { Names } from "@/model/society/names-generator";
import { generateLexiconName } from "@/model/text-resources/name-engine";
import type { Lexicon } from "@/model/text-resources/schema";
import type { Proposal } from "@/services/assistant/chats";
import {
  MAX_BURG_NAME_LENGTH,
  MAX_PROPOSAL_SKIPS,
  MAX_PROPOSAL_TARGETS,
  type ProposalChangeItem,
  type ProposalError,
  type ProposalResult,
  type ProposalSkipItem,
  type ProposalStatusCommand,
  type ProposalView,
  type ProposeCommand
} from "@/utils/map-mcp-protocol";
import { findEl } from "@/utils/node-utils";
import { rn } from "@/utils/number-utils";
import { availableBurgLexicons, burgPeople, isLivingBurg, type MapWorld, readWorld, sameWorld } from "./snapshot";

const MAX_SELECTIONS = 50;
const MAX_DRAFTS = 50;
const ACTION_BY_STATE = { proposed: "apply", applied: "undo", undone: "redo", discarded: null } as const;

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
  labelTextBefore?: string | undefined;
}

interface StoredDraft {
  sessionId: string;
  requestId: string;
  signature: string;
  summary: string;
  world: MapWorld;
  scale: number;
  rate: number;
  lexiconsSnapshot: Map<string, string>;
  checks: BurgCheck[];
  changes: ProposalChangeItem[];
  skipped: ProposalSkipItem[];
  proposal?: Proposal;
  stale?: boolean;
}

export class McpProposals {
  #selections = new Map<string, FrozenSelection>();
  #drafts = new Map<string, StoredDraft>();
  #mapId = 0;
  #selectionSeq = 0;
  #draftSeq = 0;

  list(): ProposalView[] {
    return [...this.#drafts.entries()].map(([proposalId, draft]) => this.#view(proposalId, draft));
  }

  freezeSelection(sessionId: string, world: MapWorld, ids: readonly number[]): string | "CAPACITY" | "NOT_SELECTED" {
    const unique = [...new Set(ids)];
    if (!unique.length) return "NOT_SELECTED";
    if (unique.length > MAX_PROPOSAL_TARGETS || this.#selections.size >= MAX_SELECTIONS) return "CAPACITY";
    const targets: FrozenSelection["targets"] = [];
    for (const id of unique) {
      const burg = isLivingBurg(world, id);
      if (!burg) return "NOT_SELECTED";
      targets.push({ id, burg });
    }
    const selectionId = `selection-${++this.#selectionSeq}`;
    this.#selections.set(selectionId, { sessionId, world, targets });
    return selectionId;
  }

  resolveSelection(sessionId: string, selectionId: string): number[] | "UNKNOWN_SELECTION" | "STALE_SELECTION" {
    const selection = this.#selections.get(selectionId);
    if (!selection || selection.sessionId !== sessionId) return "UNKNOWN_SELECTION";
    const current = readWorld();
    if (
      !sameWorld(selection.world, current) ||
      selection.targets.some(({ id, burg }) => isLivingBurg(current!, id) !== burg)
    ) {
      this.#selections.delete(selectionId);
      return "STALE_SELECTION";
    }
    return selection.targets.map(target => target.id);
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
    if (this.#drafts.size >= MAX_DRAFTS) return { error: "CAPACITY" };

    const { scale, urbanization } = world.map.units.population;
    if (!Number.isFinite(scale) || scale <= 0 || !Number.isFinite(urbanization.rate) || urbanization.rate <= 0) {
      return { error: "UNSUPPORTED_VALUE" };
    }

    const nextNumber = this.#draftSeq + 1;
    const plannedPop = new Map<number, number>();
    const plannedName = new Map<number, { after: string; originAfter: "generated" | "manual" }>();
    const touchedIds: number[] = [];
    const rememberBurg = (id: number): boolean => {
      if (!touchedIds.includes(id)) touchedIds.push(id);
      return touchedIds.length <= MAX_PROPOSAL_TARGETS;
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
    const releaseName = (name: string): void => {
      const key = nameKey(name);
      const next = (usedCounts.get(key) ?? 0) - 1;
      if (next > 0) usedCounts.set(key, next);
      else {
        usedCounts.delete(key);
        usedNames.delete(key);
      }
    };
    const claimName = (name: string): void => {
      const key = nameKey(name);
      usedCounts.set(key, (usedCounts.get(key) ?? 0) + 1);
      usedNames.add(key);
    };
    const rawPopFor = (people: number) => rn(people / scale / urbanization.rate, 4);

    for (const [opIndex, op] of command.operations.entries()) {
      if (op.kind === "set_burg_population") {
        const id = Number(op.id.slice(5));
        const burg = isLivingBurg(world, id);
        if (!burg) return { error: "NOT_FOUND" };
        if (burg.lock) {
          if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" })) return { error: "CAPACITY" };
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
        continue;
      }

      if (op.kind === "rename_burg") {
        const id = Number(op.id.slice(5));
        const burg = isLivingBurg(world, id);
        if (!burg) return { error: "NOT_FOUND" };
        const cleanName = op.name.normalize("NFC").trim();
        if (!cleanName || cleanName.length > MAX_BURG_NAME_LENGTH) return { error: "UNSUPPORTED_VALUE" };
        const currentName = plannedName.get(id)?.after ?? burg.name;
        if (cleanName === currentName) {
          if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "unchanged" }))
            return { error: "CAPACITY" };
          continue;
        }
        if (burg.lock) {
          if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "locked" })) return { error: "CAPACITY" };
          continue;
        }
        if (!op.allowManual && burgNameOrigin(burg) === "manual") {
          if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "manual" })) return { error: "CAPACITY" };
          continue;
        }
        if (!op.allowCustomLabel && burg.label?.text !== undefined && burg.label.text !== burg.name) {
          if (!recordSkip({ id: op.id, name: burg.name, op: op.kind, reason: "label" })) return { error: "CAPACITY" };
          continue;
        }
        if (!rememberBurg(id)) return { error: "CAPACITY" };
        releaseName(currentName);
        claimName(cleanName);
        plannedName.set(id, { after: cleanName, originAfter: "manual" });
        continue;
      }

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
        const key = `burg:${id}`;
        if (burg.lock) {
          if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "locked" })) return { error: "CAPACITY" };
          continue;
        }
        const origin = burgNameOrigin(burg);
        if (!op.allowManual && origin === "manual") {
          if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "manual" })) return { error: "CAPACITY" };
          continue;
        }
        if (op.onlyGenerated && origin === "unknown") {
          if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "unknown" })) return { error: "CAPACITY" };
          continue;
        }
        if (!op.allowCustomLabel && burg.label?.text !== undefined && burg.label.text !== burg.name) {
          if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "label" })) return { error: "CAPACITY" };
          continue;
        }
        const after = generateLexiconName(uniqueLexicon, random, usedNames, legacy);
        if (after === undefined || after.length > MAX_BURG_NAME_LENGTH) {
          if (after !== undefined && !usedCounts.has(nameKey(after))) usedNames.delete(nameKey(after));
          if (!recordSkip({ id: key, name: burg.name, op: op.kind, reason: "exhausted" })) return { error: "CAPACITY" };
          continue;
        }
        if (!rememberBurg(id)) return { error: "CAPACITY" };
        const prev = plannedName.get(id)?.after ?? burg.name;
        releaseName(prev);
        claimName(after);
        plannedName.set(id, { after, originAfter: "generated" });
      }
    }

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

    const activeIds = touchedIds.filter(id => plannedPop.has(id) || plannedName.has(id));
    if (plannedName.size > 0) {
      const finalUsed = new Set(livingBurgNames(world, new Set(plannedName.keys())));
      for (const { after } of plannedName.values()) {
        const key = nameKey(after);
        if (finalUsed.has(key)) return { error: "UNSUPPORTED_VALUE" };
        finalUsed.add(key);
      }
    }

    const assistantOps: { op: string; args: unknown[] }[] = [];
    for (const id of activeIds) {
      const pop = plannedPop.get(id);
      if (pop !== undefined) assistantOps.push({ op: "Burgs.setPopulation", args: [id, pop] });
      const rename = plannedName.get(id);
      if (rename !== undefined) assistantOps.push({ op: "Burgs.rename", args: [id, rename.after] });
    }

    const summary = command.summary?.trim() || defaultSummary(plannedPop.size, plannedName.size);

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
        lexiconsSnapshot,
        checks: [],
        changes: [],
        skipped
      };
      this.#drafts.set(proposalId, unchangedDraft);
      return this.#view(proposalId, unchangedDraft);
    }

    const proposal = Proposals.propose(summary, assistantOps, nextNumber, this.#mapId);
    if (typeof proposal === "string") return { error: "UNSUPPORTED_VALUE" };

    const checks: BurgCheck[] = [];
    const changes: ProposalChangeItem[] = [];
    for (const id of activeIds) {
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
        changes.push({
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
        changes.push({
          id: key,
          name: burg.name,
          field: "name",
          before: burg.name,
          after: rename.after
        });
      }
      checks.push(check);
    }

    this.#draftSeq = nextNumber;
    const proposalId = `proposal-${nextNumber}`;
    const draft: StoredDraft = {
      sessionId,
      requestId: command.requestId,
      signature,
      summary,
      world,
      scale,
      rate: urbanization.rate,
      lexiconsSnapshot,
      checks,
      changes,
      skipped,
      proposal
    };
    this.#drafts.set(proposalId, draft);
    return this.#view(proposalId, draft);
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
    return this.#view(proposalId, draft);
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

  #check(draft: StoredDraft, action: Action): ProposalError | undefined {
    const current = readWorld();
    if (!sameWorld(draft.world, current)) return "STALE_PROPOSAL";
    const { scale, urbanization } = current!.map.units.population;
    const expectsAfter = action === "undo";

    if (!expectsAfter) {
      for (const [lexiconId, expected] of draft.lexiconsSnapshot) {
        const lexicon = availableBurgLexicons().find(entry => entry.id === lexiconId);
        if (!lexicon || lexiconSettingsKey(lexicon) !== expected) return "STALE_PROPOSAL";
      }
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

    if (renameTargets.size > 0) {
      const used = new Set(livingBurgNames(current!, renameTargets));
      for (const check of draft.checks) {
        if (check.nameAfter === undefined) continue;
        const target = nameKey((expectsAfter ? check.nameBefore : check.nameAfter)!);
        if (used.has(target)) return "STALE_PROPOSAL";
        used.add(target);
      }
    }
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
      changes: changes.map(item => ({ ...item })),
      skipped: skipped.map(item => ({ ...item }))
    };
  }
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

function lexiconSettingsKey({ min, max, samples, tokens, strategies, suffixes, forbidden }: Lexicon): string {
  return JSON.stringify([min, max, samples, tokens, strategies, suffixes, forbidden]);
}

function defaultSummary(popCount: number, nameCount: number): string {
  if (popCount && nameCount) return "Update burg names and population";
  if (popCount) return "Set burg population";
  return "Rename burgs";
}
