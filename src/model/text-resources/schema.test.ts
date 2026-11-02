import { expect, it } from "vitest";
import {
  defaultTextSettings,
  parseResourcePack,
  RESOURCE_PACK_BYTE_LIMIT,
  resourcePackBytes,
  resourcePackSchema,
  serializeResourcePack,
  textSettingsSchema
} from "./schema";

const makePack = () =>
  resourcePackSchema.parse({
    format: "fmg-text-resources",
    version: 1,
    id: "budget",
    name: "交换测试",
    language: "zh-CN"
  });

it("round-trips the standard export including Unicode and JSON escapes", () => {
  const pack = makePack();
  pack.terms.example = '汉字"\\繁體𠮷';
  const serialized = serializeResourcePack(pack);
  expect(resourcePackBytes(pack)).toBe(new TextEncoder().encode(serialized).byteLength);
  expect(parseResourcePack(serialized)).toEqual(pack);
});

it("accepts exactly the UTF-8 budget and refuses one byte more on export and import", () => {
  const pack = makePack();
  pack.terms = Object.fromEntries(Array.from({ length: 2000 }, (_, i) => [`term.${i}`, "字".repeat(800)]));
  let remaining = RESOURCE_PACK_BYTE_LIMIT - resourcePackBytes(pack);
  for (const id of Object.keys(pack.terms)) {
    const extra = Math.min(200, remaining);
    pack.terms[id] += "x".repeat(extra);
    remaining -= extra;
  }
  expect(remaining).toBe(0);
  const exact = serializeResourcePack(pack);
  expect(new TextEncoder().encode(exact).byteLength).toBe(RESOURCE_PACK_BYTE_LIMIT);
  expect(parseResourcePack(exact)).toEqual(pack);
  pack.terms["term.1999"] += "x";
  expect(resourcePackBytes(pack)).toBe(RESOURCE_PACK_BYTE_LIMIT + 1);
  expect(() => serializeResourcePack(pack)).toThrow("exceeds 5 MB");
  expect(() => parseResourcePack(JSON.stringify(pack, null, 2))).toThrow("exceeds 5 MB");
  const compact = JSON.stringify(pack);
  expect(new TextEncoder().encode(compact).byteLength).toBeLessThan(RESOURCE_PACK_BYTE_LIMIT);
  expect(() => parseResourcePack(compact)).toThrow("exceeds 5 MB");
  expect(textSettingsSchema.parse({ ...defaultTextSettings(), packs: [pack] }).packs).toEqual([pack]);
});
