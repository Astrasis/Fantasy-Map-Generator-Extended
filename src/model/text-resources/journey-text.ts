import type { Journey } from "@/types/journey";
import { MapText, textKey } from "./resources";

/** Adapt newly generated journey prose without changing transport codes or pathfinding. */
export function localizeJourney(journey: Omit<Journey, "i" | "color">): void {
  if (MapText.language === "en" || !journey.segments.length) return;
  const place = (cell: number | undefined): string => {
    if (cell === undefined) return MapText.term("default.unnamed");
    const burg = pack.burgs[pack.cells.burg[cell]];
    if (burg?.name) return burg.name;
    const feature = pack.features[pack.cells.f[cell]];
    return feature?.name || MapText.format("journey.place", { number: cell });
  };
  const first = journey.segments[0];
  const last = journey.segments[journey.segments.length - 1];
  MapText.bind(journey, "name", `journey.title.${textKey(journey.type)}`, {
    origin: place(first.from),
    destination: place(last.to)
  });
  for (const segment of journey.segments) {
    const domain = options.map.transports.find(type => type.name === segment.transport)?.domain ?? "land";
    MapText.bind(segment, "name", `journey.${domain}`, {
      from: place(segment.from),
      to: place(segment.to),
      place: place(segment.from)
    });
  }
}
