export type LegendItem = [id: string | number, color: string, label: string];

export interface Legend {
  name: string; // stable box key
  title?: string; // localized title; custom and legacy boxes can use their name
  items: LegendItem[];
}
