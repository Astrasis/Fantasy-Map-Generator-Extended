import type { Burg } from "@/model/political/burgs-generator";
import type { Point } from "@/types/global";
import { MAX_PROPOSAL_TARGETS } from "@/utils/map-mcp-protocol";
import type { MapWorld } from "./snapshot";

export type SelectionBounds = { left: number; top: number; right: number; bottom: number };
export type SelectionResult = "added" | "empty" | "limit" | "unavailable";

export function selectionBounds([x1, y1]: Point, [x2, y2]: Point): SelectionBounds {
  return { left: Math.min(x1, x2), top: Math.min(y1, y2), right: Math.max(x1, x2), bottom: Math.max(y1, y2) };
}

export class BurgSelection {
  #selected = new Map<number, Burg>();

  list(burgs: MapWorld["burgs"]): Burg[] {
    for (const [id, burg] of this.#selected) {
      if (burgs[id] !== burg || burg.removed || burg.i !== id || typeof burg.name !== "string")
        this.#selected.delete(id);
    }
    return [...this.#selected.values()];
  }

  addOpen(burgs: MapWorld["burgs"], id: number): SelectionResult {
    return this.#add(burgs, [burgs[id]]);
  }

  addRectangle(burgs: MapWorld["burgs"], bounds: SelectionBounds): SelectionResult {
    const { left, top, right, bottom } = bounds;
    return this.#add(
      burgs,
      burgs.filter(burg => burg && burg.x >= left && burg.x <= right && burg.y >= top && burg.y <= bottom)
    );
  }

  #add(burgs: MapWorld["burgs"], candidates: MapWorld["burgs"]): SelectionResult {
    this.list(burgs);
    const next = new Map(this.#selected);
    let found = false;
    for (const burg of candidates) {
      if (
        !burg ||
        !Number.isSafeInteger(burg.i) ||
        burg.i <= 0 ||
        burg.removed ||
        burgs[burg.i] !== burg ||
        typeof burg.name !== "string"
      )
        continue;
      found = true;
      next.set(burg.i, burg);
      if (next.size > MAX_PROPOSAL_TARGETS) return "limit";
    }
    if (!found) return "empty";
    this.#selected = next;
    return "added";
  }

  remove(id: number): void {
    this.#selected.delete(id);
  }

  clear(): void {
    this.#selected.clear();
  }
}
