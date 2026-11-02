import type { WeightedText } from "@/model/text-resources/schema";

export class WeightedTextError extends Error {
  constructor(readonly line: number) {
    super(`Invalid weighted entry on line ${line}`);
  }
}

export function writeWeightedEntries(entries: readonly WeightedText[]): string {
  return entries
    .map(entry => {
      if (typeof entry !== "string") return `${JSON.stringify(entry.text)} | ${entry.weight}`;
      return /[|"\\]/.test(entry) || entry !== entry.trim() ? JSON.stringify(entry) : entry;
    })
    .join("\n");
}

export function readWeightedEntries(value: string): WeightedText[] {
  const entries: WeightedText[] = [];
  for (const [index, source] of value.split(/\r?\n/).entries()) {
    const line = source.trim();
    if (!line) continue;
    let text: string;
    let tail: string;
    if (line.startsWith('"')) {
      const match = line.match(/^"(?:[^"\\]|\\.)*"/);
      if (!match) throw new WeightedTextError(index + 1);
      try {
        text = JSON.parse(match[0]) as string;
      } catch {
        throw new WeightedTextError(index + 1);
      }
      tail = line.slice(match[0].length).trim();
    } else {
      const split = line.indexOf("|");
      text = (split < 0 ? line : line.slice(0, split)).trim();
      tail = split < 0 ? "" : line.slice(split).trim();
    }
    if (!tail) {
      entries.push(text);
      continue;
    }
    const match = tail.match(/^\|\s*([+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)$/);
    const weight = match ? Number(match[1]) : NaN;
    if (!Number.isFinite(weight) || weight < 0 || weight > 100000) throw new WeightedTextError(index + 1);
    entries.push({ text, weight });
  }
  return entries;
}
