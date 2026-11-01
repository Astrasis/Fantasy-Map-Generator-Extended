import Alea from "alea";
import type { Lexicon, WeightedText } from "./schema";

export type RandomSource = () => number;
export type NameRejection = "empty" | "length" | "characters" | "forbidden" | "duplicate";
export interface NameAttemptReport {
  attempts: number;
  rejected: Partial<Record<NameRejection, number>>;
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

export function generateLexiconName(
  base: Lexicon,
  random: RandomSource,
  used: Set<string>,
  legacy?: LegacyGenerator,
  report?: NameAttemptReport
): string | undefined {
  for (let attempt = 0; attempt < 80; attempt++) {
    if (report) report.attempts++;
    const strategy = weighted(base.strategies, item => item.weight, random);
    if (!strategy) return undefined;
    let value = "";
    if (strategy.kind === "sample") value = choose(base.samples, random);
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
    const length = Array.from(value).length;
    const reason: NameRejection | undefined = !value
      ? "empty"
      : length < base.min || length > base.max
        ? "length"
        : /[{}<>\p{Cc}]/u.test(value)
          ? "characters"
          : base.forbidden.some(fragment => value.includes(fragment))
            ? "forbidden"
            : base.unique && used.has(value)
              ? "duplicate"
              : undefined;
    if (reason) {
      if (report) report.rejected[reason] = (report.rejected[reason] ?? 0) + 1;
      continue;
    }
    used.add(value);
    return value;
  }
  return undefined;
}
