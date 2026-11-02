import Alea from "alea";
import type { Lexicon, WeightedText } from "./schema";

export type RandomSource = () => number;
export type NameRejection = "empty" | "length" | "characters" | "forbidden" | "duplicate";
export interface NameAttemptReport {
  attempts: number;
  rejected: Partial<Record<NameRejection, number>>;
  filtered?: number;
  limited?: boolean;
}
export type LegacyGenerator = (base: number, min?: number, max?: number, random?: RandomSource) => string;

export function previewLexicon(base: Lexicon, seed: string, legacy?: LegacyGenerator): string[] {
  const random = Alea(seed);
  const used = new Set<string>();
  return Array.from({ length: 12 }, () => generateLexiconName(base, random, used, legacy) ?? "—");
}

export function weighted<T>(items: readonly T[], weight: (item: T) => number, random: RandomSource): T | undefined {
  const total = items.reduce((sum, item) => sum + Math.max(0, weight(item)), 0);
  if (!total) return undefined;
  let roll = random() * total;
  for (const item of items) {
    roll -= Math.max(0, weight(item));
    if (roll < 0) return item;
  }
  return items.findLast(item => weight(item) > 0);
}

function choose(items: WeightedText[], random: RandomSource): string {
  const item = weighted(items, entry => (typeof entry === "string" ? 1 : entry.weight), random);
  return typeof item === "string" ? item : (item?.text ?? "");
}

/** A generic suffix is added only once, including a different suffix already present on a complete name. */
export function joinName(proper: string, generic: string, suffixes: readonly string[] = []): string {
  if (!generic || proper.endsWith(generic) || suffixes.some(suffix => proper.endsWith(suffix))) return proper;
  return /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(proper + generic)
    ? proper + generic
    : `${proper} ${generic}`;
}

function rejection(
  base: Lexicon,
  value: string,
  used: Set<string>,
  uniqueKey: (value: string) => string
): NameRejection | undefined {
  const length = Array.from(value).length;
  if (!value) return "empty";
  if (length < base.min || length > base.max) return "length";
  if (/[{}<>\p{Cc}]/u.test(value)) return "characters";
  if (base.forbidden.some(fragment => value.includes(fragment))) return "forbidden";
  if (base.unique && used.has(uniqueKey(value).normalize("NFC").trim())) return "duplicate";
  return undefined;
}

export function generateLexiconName(
  base: Lexicon,
  random: RandomSource,
  used: Set<string>,
  legacy?: LegacyGenerator,
  report?: NameAttemptReport,
  uniqueKey: (value: string) => string = value => value
): string | undefined {
  const strategies = base.strategies.filter(strategy => strategy.weight > 0);
  const samples: { text: string; weight: number }[] = [];
  if (strategies.some(strategy => strategy.kind === "sample")) {
    for (const sample of base.samples) {
      const weight = typeof sample === "string" ? 1 : sample.weight;
      if (!weight) continue;
      const text = (typeof sample === "string" ? sample : sample.text).normalize("NFC").trim();
      const reason = rejection(base, text, used, uniqueKey);
      if (!reason) samples.push({ text, weight });
      else if (report) {
        report.filtered = (report.filtered ?? 0) + 1;
        report.rejected[reason] = (report.rejected[reason] ?? 0) + 1;
      }
    }
  }
  const available = strategies.filter(strategy => strategy.kind !== "sample" || samples.length);
  if (!available.length) return undefined;
  for (let attempt = 0; attempt < 80; attempt++) {
    if (report) report.attempts++;
    const strategy =
      attempt === 79 && samples.length
        ? available.find(strategy => strategy.kind === "sample")
        : weighted(available, item => item.weight, random);
    if (!strategy) return undefined;
    let value = "";
    if (strategy.kind === "sample") value = choose(samples, random);
    else if (strategy.kind === "legacy") value = legacy?.(strategy.base!, base.min, base.max, random) ?? "";
    else {
      const template = choose(strategy.templates ?? [], random);
      value = template.replace(/\{([\w.-]+)\}/g, (_, slot: string) => choose(base.tokens[slot] ?? [], random));
      for (const suffix of base.suffixes) {
        const doubled = suffix + suffix;
        while (value.endsWith(doubled)) value = value.slice(0, -suffix.length);
      }
    }
    value = value.normalize("NFC").trim();
    const reason = rejection(base, value, used, uniqueKey);
    if (reason) {
      if (report) report.rejected[reason] = (report.rejected[reason] ?? 0) + 1;
      continue;
    }
    used.add(uniqueKey(value).normalize("NFC").trim());
    return value;
  }
  if (report) report.limited = true;
  return undefined;
}
