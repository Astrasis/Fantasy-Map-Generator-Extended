import {
  isProposalCommand,
  isQueryCommand,
  type ProposalResult,
  type ProposalView,
  proposalRequiresNotes,
  type QueryResult
} from "@/utils/map-mcp-protocol";
import { McpProposals } from "./proposals";
import { BurgSelection, type SelectionBounds, type SelectionResult } from "./selection";
import {
  executeQuery,
  getBurgEditor,
  type MapWorld,
  readOpenBurgId,
  readSnapshot,
  readWorld,
  sameWorld
} from "./snapshot";

const PREFIX = "/__fmg_mcp/page/";
const CODE = /^[0-9A-F]{8}$/;
const REQUEST_TIMEOUT_MS = 10_000;

type Status = "unavailable" | "disconnected" | "pairing" | "paired" | "disconnecting" | "failed";

interface Pairing {
  world: MapWorld;
  cancelled: boolean;
}

interface Session {
  world: MapWorld;
  token: string;
  sessionId: string;
  allowProposals: boolean;
  allowNotes: boolean;
  controller: AbortController;
}

export class MapMcpConnection {
  #world: MapWorld | null = null;
  #proposals = new McpProposals();
  #selection = new BurgSelection();
  #retiredEditors = new WeakSet<HTMLElement>();
  #mapChanges = 0;
  #ambiguousChange = false;
  #pairing: Pairing | null = null;
  #session: Session | null = null;
  #revoking = false;
  #active = true;
  #failed = false;

  constructor(
    events: EventTarget,
    private readonly onChange: () => void,
    adoptCurrentMap = false
  ) {
    if (adoptCurrentMap && !globalThis.options?.app?.mode) this.#world = readWorld();
    events.addEventListener("map:changing", () => {
      this.#ambiguousChange = this.#mapChanges > 0;
      this.#mapChanges++;
      this.#retireEditor();
      this.#world = null;
      this.#proposals.reset();
      this.#selection.clear();
      this.disconnect();
    });
    events.addEventListener("map:generated", () => {
      if (this.#world) this.#retireEditor();
      if (!this.#ambiguousChange) this.#world = readWorld();
      this.#proposals.reset();
      this.#selection.clear();
      this.disconnect();
    });
    events.addEventListener("map:change-ended", () => {
      if (this.#mapChanges > 0) this.#mapChanges--;
      if (!this.#world && !this.#ambiguousChange) this.#world = readWorld();
      this.onChange();
    });
    events.addEventListener("pagehide", () => {
      this.#active = false;
      this.disconnect();
    });
    events.addEventListener("pageshow", () => {
      this.#active = true;
      this.onChange();
    });
  }

  get status(): Status {
    if (this.#session) return "paired";
    if (this.#pairing) return this.#pairing.cancelled ? "disconnecting" : "pairing";
    if (this.#revoking) return "disconnecting";
    if (!this.#active || this.#mapChanges > 0 || !this.#syncWorld()) return "unavailable";
    return this.#failed ? "failed" : "disconnected";
  }

  get allowsProposals(): boolean {
    return this.#session?.allowProposals === true;
  }

  get allowsNotes(): boolean {
    return this.#session?.allowNotes === true;
  }

  get canSelectBurgs(): boolean {
    return Boolean(this.#world && this.#isCurrent(this.#world) && !options.app.mode && !options.map.viewOnly);
  }

  get selectedBurgs() {
    const world = this.#syncWorld();
    return world ? this.#selection.list(world.burgs) : [];
  }

  addOpenBurg(): SelectionResult {
    if (!this.canSelectBurgs || !this.#world) return "unavailable";
    const openId = readOpenBurgId(this.#world, this.#retiredEditors);
    if (!openId) return "empty";
    return this.#selection.addOpen(this.#world.burgs, openId);
  }

  addSelectionRectangle(bounds: SelectionBounds): SelectionResult {
    if (!this.canSelectBurgs || !this.#world) return "unavailable";
    return this.#selection.addRectangle(this.#world.burgs, bounds);
  }

  removeSelectedBurg(id?: number): void {
    if (id === undefined) this.#selection.clear();
    else this.#selection.remove(id);
  }

  get proposals(): ProposalView[] {
    return this.#active && this.#mapChanges === 0 && this.#syncWorld() ? this.#proposals.list() : [];
  }

  act(proposalId: string, action: "apply" | "discard" | "undo" | "redo"): ProposalResult {
    if (!this.#world || !this.#isCurrent(this.#world)) return { error: "MAP_BUSY" };
    return this.#proposals.act(proposalId, action);
  }

  dismissProposal(proposalId: string): boolean {
    return this.#proposals.dismiss(proposalId);
  }

  clearFinishedProposals(): number {
    return this.#proposals.clearFinished();
  }

  async setAllowProposals(allowProposals: boolean): Promise<boolean> {
    const session = this.#session;
    if (!session || !this.#isCurrent(session.world)) return false;
    try {
      await post("permissions", { allowProposals }, session.token);
      if (this.#session === session) {
        session.allowProposals = allowProposals;
        this.onChange();
      }
      return true;
    } catch {
      return false;
    }
  }

  async setAllowNotes(allowNotes: boolean): Promise<boolean> {
    const session = this.#session;
    if (!session || !this.#isCurrent(session.world)) return false;
    try {
      await post("permissions", { allowNotes }, session.token);
      if (this.#session === session) {
        session.allowNotes = allowNotes;
        this.onChange();
      }
      return true;
    } catch {
      return false;
    }
  }

  async pair(code: string, allowProposals = false, allowNotes = false): Promise<void> {
    if (this.status !== "disconnected" && this.status !== "failed") return;
    code = code.trim().toUpperCase();
    if (!CODE.test(code)) {
      this.#failed = true;
      this.onChange();
      return;
    }

    const pairing: Pairing = { world: this.#world!, cancelled: false };
    this.#pairing = pairing;
    this.#failed = false;
    this.onChange();
    try {
      // Let a cancelled pair finish so we can revoke a credential already issued by the bridge.
      const credentials = pairCredentials(
        await post("pair", {
          code,
          ...(allowProposals ? { allowProposals: true } : {}),
          ...(allowNotes ? { allowNotes: true } : {})
        })
      );
      if (pairing.cancelled || !this.#isCurrent(pairing.world)) {
        await this.#revoke(credentials.token);
        return;
      }
      this.#session = {
        ...credentials,
        world: pairing.world,
        allowProposals,
        allowNotes,
        controller: new AbortController()
      };
      void this.#poll(this.#session);
    } catch {
      this.#failed = !pairing.cancelled;
    } finally {
      this.#pairing = null;
      this.onChange();
    }
  }

  disconnect(): void {
    this.#failed = false;
    if (this.#pairing) this.#pairing.cancelled = true;
    this.#endSession();
  }

  #retireEditor(): void {
    const editor = getBurgEditor();
    if (editor) this.#retiredEditors.add(editor);
  }

  #isCurrent(world: MapWorld): boolean {
    const current = this.#syncWorld();
    return Boolean(this.#active && this.#mapChanges === 0 && current && world.map === current.map);
  }

  #syncWorld(): MapWorld | null {
    const current = readWorld();
    if (!this.#world) return null;
    if (current && this.#world.map === current.map) {
      const burgsRebuilt = !sameWorld(this.#world, current);
      this.#world = current;
      if (this.#session && this.#session.world.map === current.map) this.#session.world = current;
      if (this.#pairing && this.#pairing.world.map === current.map) this.#pairing.world = current;
      if (burgsRebuilt) {
        this.#retireEditor();
        this.#selection.clear();
      }
      return current;
    }
    this.#retireEditor();
    this.#world = null;
    this.#proposals.reset();
    this.#selection.clear();
    return null;
  }

  #effectiveSelectionIds(world: MapWorld): number[] {
    const multi = this.#selection.list(world.burgs).map(burg => burg.i);
    if (multi.length) return multi;
    const openId = readOpenBurgId(world, this.#retiredEditors);
    return openId ? [openId] : [];
  }

  async #poll(session: Session): Promise<void> {
    const { token, controller, sessionId } = session;
    try {
      while (this.#session === session && this.#isCurrent(session.world)) {
        const poll = await post("poll", {}, token, controller.signal);
        if (this.#session !== session || !this.#isCurrent(session.world)) break;
        if (emptyObject(poll)) continue;
        const world = session.world;
        const request =
          isObject(poll) && Object.hasOwn(poll, "command")
            ? record(poll, "requestId", "command")
            : record(poll, "requestId");
        const { requestId } = request;
        if (!nonemptyString(requestId)) throw new Error("Invalid poll response");

        if (!Object.hasOwn(request, "command")) {
          const selectedIds = this.#selection.list(world.burgs).map(burg => burg.i);
          const snapshot = readSnapshot(world, this.#retiredEditors, selectedIds);
          await sendReply({ requestId, snapshot }, token, controller.signal);
          continue;
        }

        const { command } = request;
        const effectiveIds = this.#effectiveSelectionIds(world);
        let result: QueryResult | ProposalResult;
        let changedUi = false;
        if (isQueryCommand(command)) {
          result =
            command.scope === "notes" && !session.allowNotes
              ? { error: "FORBIDDEN" }
              : executeQuery(
                  world,
                  command,
                  effectiveIds,
                  selectionId => this.#proposals.resolveSelection(sessionId, selectionId),
                  ids => this.#proposals.freezeSelection(sessionId, world, ids),
                  session.allowNotes
                );
        } else if (isProposalCommand(command)) {
          if (
            command.kind === "propose" &&
            (!session.allowProposals || (proposalRequiresNotes(command) && !session.allowNotes))
          ) {
            result = { error: "FORBIDDEN" };
          } else {
            result = this.#proposals.handle(sessionId, command, effectiveIds);
            changedUi = !("error" in result);
          }
        } else {
          throw new Error("Invalid bridge command");
        }
        const reply = sendReply({ requestId, result }, token, controller.signal);
        if (changedUi) this.onChange();
        await reply;
      }
    } catch {
      if (this.#session === session) this.#failed = true;
    } finally {
      if (this.#session === session) this.#endSession();
    }
  }

  #endSession(): void {
    const session = this.#session;
    this.#session = null;
    this.#syncWorld();
    if (session) {
      this.#proposals.disconnect(session.sessionId);
      session.controller.abort();
      this.#revoking = true;
      void this.#revoke(session.token).finally(() => {
        this.#revoking = false;
        this.onChange();
      });
    }
    this.onChange();
  }

  async #revoke(token: string): Promise<void> {
    try {
      await post("revoke", {}, token);
    } catch {
      // Local permission has already been cleared.
    }
  }
}

function pairCredentials(result: unknown): Pick<Session, "token" | "sessionId"> {
  if (!isObject(result)) throw new Error("Invalid pair response");
  const { token, sessionId } = result;
  if (!nonemptyString(token) || !nonemptyString(sessionId) || /[^\x21-\x7e]/.test(token))
    throw new Error("Invalid pair response");
  return { token, sessionId };
}

function nonemptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown, ...keys: string[]): Record<string, unknown> {
  if (!isObject(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key)))
    throw new Error("Invalid bridge response");
  return value;
}

function emptyObject(value: unknown): boolean {
  return isObject(value) && Object.keys(value).length === 0;
}

class BridgeHttpError extends Error {
  constructor(readonly status: number) {
    super(`Bridge request failed (${status})`);
  }
}

async function sendReply(data: object, token: string, signal: AbortSignal): Promise<void> {
  try {
    const reply = await post("reply", data, token, signal);
    if (!emptyObject(reply)) throw new Error("Invalid reply response");
  } catch (error) {
    if (error instanceof BridgeHttpError && error.status === 404) return;
    throw error;
  }
}

async function post(
  endpoint: "pair" | "permissions" | "poll" | "reply" | "revoke",
  data: object,
  token?: string,
  signal?: AbortSignal
): Promise<unknown> {
  const headers = new Headers({ "Content-Type": "application/json", "X-FMG-Page": "1" });
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const response = await fetch(`${PREFIX}${endpoint}`, {
    method: "POST",
    body: JSON.stringify(data),
    headers,
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    credentials: "omit",
    mode: "same-origin",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "same-origin",
    keepalive: endpoint === "revoke"
  });
  if (!response.ok) throw new BridgeHttpError(response.status);
  if (response.headers.get("Content-Type")?.split(";", 1)[0].trim() !== "application/json")
    throw new Error("Bridge request failed");
  return response.json();
}
