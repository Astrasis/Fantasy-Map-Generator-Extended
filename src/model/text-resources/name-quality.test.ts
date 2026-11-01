import fs from "node:fs";
import Alea from "alea";
import { expect, it } from "vitest";
import classical from "@/data/text-resources/zh-CN.json";
import frontier from "@/data/text-resources/zh-frontier.json";
import jiangnan from "@/data/text-resources/zh-jiangnan.json";
import woodland from "@/data/text-resources/zh-woodland.json";
import { generateLexiconName } from "./name-engine";
import { resourcePackSchema } from "./schema";

it("provides varied Chinese names for every entity and each regional style", () => {
  const audit: { id: string; names: string[]; attempts: number }[] = [];
  for (const input of [classical, jiangnan, frontier, woodland]) {
    const pack = resourcePackSchema.parse(input);
    expect(pack.lexicons).toHaveLength(19);
    for (const lexicon of pack.lexicons) {
      const count = input === classical ? 50 : 30;
      const random = Alea("names-quality-v1", lexicon.id);
      const used = new Set<string>();
      const report = { attempts: 0, rejected: {} };
      const names = Array.from({ length: count }, () => generateLexiconName(lexicon, random, used, undefined, report));
      expect(names, lexicon.id).not.toContain(undefined);
      expect(new Set(names).size, lexicon.id).toBe(count);
      expect(
        names.every(name => /^\p{Script=Han}+$/u.test(name!)),
        lexicon.id
      ).toBe(true);
      expect(
        names.filter(name => /(\p{Script=Han})\1/u.test(name!)),
        lexicon.id
      ).toEqual([]);
      audit.push({ id: lexicon.id, names: names as string[], attempts: report.attempts });
    }
  }
  if (process.env.FMG_TEXT_AUDIT) fs.writeFileSync(process.env.FMG_TEXT_AUDIT, JSON.stringify(audit, null, 2));
});
