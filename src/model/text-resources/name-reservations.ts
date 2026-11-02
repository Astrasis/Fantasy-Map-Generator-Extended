import type { NameEntity } from "./schema";

interface NamedItem {
  i?: number;
  name?: string;
  deity?: string | null;
  removed?: boolean;
}

const collections: Partial<Record<NameEntity, string>> = {
  burg: "burgs",
  state: "states",
  province: "provinces",
  culture: "cultures",
  religion: "religions",
  deity: "religions",
  river: "rivers",
  route: "routes",
  marker: "markers",
  mountain: "markers",
  forest: "markers",
  lake: "features",
  ocean: "features",
  sea: "features",
  gulf: "features",
  island: "features",
  continent: "features"
};

export function namedItems(entity: NameEntity): NamedItem[] {
  if (typeof pack === "undefined") return [];
  const value: unknown = Reflect.get(pack, collections[entity] ?? "");
  return Array.isArray(value) ? value : [];
}

export function itemName(entity: NameEntity, item: NamedItem): string | undefined {
  if (!item || item.removed) return undefined;
  return (entity === "deity" ? item.deity : item.name) || undefined;
}

interface Reservation {
  name: string;
  id?: number | string;
  owner?: NamedItem;
  previous?: string;
}

/** Uncommitted names live for one synchronous generation batch; map data owns committed names. */
export class NameReservations {
  private pending = new Map<NameEntity, Reservation[]>();

  clear(): void {
    this.pending.clear();
  }

  names(entity: NameEntity): Set<string> {
    const items = namedItems(entity);
    const names = new Set<string>();
    const owners = new Map<number, NamedItem>();
    for (const item of items) {
      const name = itemName(entity, item);
      if (name) names.add(name.normalize("NFC").trim());
      if (item?.i !== undefined && !item.removed) owners.set(item.i, item);
    }
    for (const reservation of this.pending.get(entity) ?? []) {
      const owner = typeof reservation.id === "number" ? owners.get(reservation.id) : undefined;
      if (reservation.owner) {
        if (owner !== reservation.owner || itemName(entity, owner) !== reservation.previous) continue;
      } else if (owner) continue;
      names.add(reservation.name);
    }
    return names;
  }

  add(entity: NameEntity, id: number | string | undefined, name: string): void {
    let entries = this.pending.get(entity);
    if (!entries) {
      entries = [];
      this.pending.set(entity, entries);
      const batch = entries;
      queueMicrotask(() => {
        if (this.pending.get(entity) === batch) this.pending.delete(entity);
      });
    }
    const owner = id === undefined ? undefined : namedItems(entity).find(item => item?.i === id && !item.removed);
    entries.push({ name, id, owner, previous: owner ? itemName(entity, owner) : undefined });
  }
}
