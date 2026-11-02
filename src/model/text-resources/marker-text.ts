import { Goods } from "@/model/economy/goods-generator";
import { Names } from "@/model/society/names-generator";
import type { Marker } from "@/model/story/markers-generator";
import { convertTemperature, getFriendlyHeight } from "@/model/units";
import { rand } from "@/utils/probability-utils";
import { MapText } from "./resources";

/** Alternate offline descriptions use entity data, without changing marker placement or user notes. */
export function generateMarkerText(marker: Marker, cell: number): boolean {
  const key = `marker.${marker.type}`;
  if (MapText.language === "en" || !MapText.hasTemplate(`${key}.note`)) return false;
  const { cells, burgs, states, religions, features } = pack;
  const culture = cells.culture[cell];
  const burg = burgs[cells.burg[cell]];
  const state = states[cells.state[cell]];
  const religion = religions[cells.religion[cell]];
  const water = features[cells.f[cell]];
  const river = pack.rivers.find(river => river.i === cells.r[cell]);
  const entity =
    marker.type === "volcanoes" || marker.type === "sacred-mountains"
      ? "mountain"
      : ["sacred-forests", "sacred-pineries", "sacred-palm-groves"].includes(marker.type)
        ? "forest"
        : "marker";
  const campaign = state?.campaigns?.[0];
  const goodNames = (burg?.production ?? [])
    .flatMap(record => ("goodId" in record ? [Goods.get(record.goodId)?.name] : []))
    .filter((name): name is string => !!name)
    .slice(0, 3);
  const values = {
    name: "",
    place: burg?.name || state?.name || "",
    religion: religion?.name || MapText.term("default.unaffiliated"),
    height: getFriendlyHeight(cells.p[cell], pack, grid),
    temperature: convertTemperature(grid.cells.temp[cells.g[cell]]),
    river: river?.name || MapText.term("default.river"),
    water: water?.name || MapText.term("default.water"),
    goods: goodNames.join(MapText.chinese ? "、" : ", ") || MapText.term("default.local_goods"),
    campaign: campaign?.name || MapText.term("default.local_conflict"),
    era: options.map.lore.calendar.era,
    year: campaign?.start || options.map.lore.calendar.year,
    length: `${rand(10, 80)} ${options.map.units.height.unit}`
  };
  const project = (name: string): string =>
    MapText.format(`${key}.name`, { ...values, name, place: values.place || name });
  const fixedName = project("");
  if (fixedName === project("name")) {
    values.name = fixedName;
    marker.name = fixedName;
  } else {
    const result = Names.resolveResourceName({
      entity,
      id: marker.i,
      culture,
      previousName: marker.name || undefined,
      uniqueKey: project
    });
    const name = result.kind === "legacy" ? Names.getCulture(culture) : result.name;
    values.name = name;
    values.place ||= name;
    marker.name = result.kind === "preserved" ? name : project(name);
  }
  MapText.bind(marker, "note", `${key}.note`, values);
  return true;
}
