type NamedBurg = { name?: string };
type KnownOrigin = "generated" | "manual";
export type BurgNameOrigin = KnownOrigin | "unknown";

const origins = new WeakMap<NamedBurg, { name: string; origin: KnownOrigin }>();

export function burgNameOrigin(burg: NamedBurg): BurgNameOrigin {
  const record = origins.get(burg);
  return record && record.name === burg.name ? record.origin : "unknown";
}

export function markGeneratedBurgName(burg: NamedBurg): void {
  markBurgName(burg, "generated");
}

export function markManualBurgName(burg: NamedBurg): void {
  markBurgName(burg, "manual");
}

export function restoreBurgNameOrigin(burg: NamedBurg, origin: BurgNameOrigin): void {
  if (origin === "unknown") origins.delete(burg);
  else markBurgName(burg, origin);
}

function markBurgName(burg: NamedBurg, origin: KnownOrigin): void {
  if (burg.name === undefined) origins.delete(burg);
  else origins.set(burg, { name: burg.name, origin });
}
