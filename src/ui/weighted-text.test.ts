import { expect, it } from "vitest";
import type { WeightedText } from "@/model/text-resources/schema";
import { readWeightedEntries, WeightedTextError, writeWeightedEntries } from "./weighted-text";

it("preserves weighted objects, literal separators, escaping and whitespace without edits", () => {
  const entries: WeightedText[] = [
    "临川",
    "星港 | 2",
    '"白麓"',
    "北\\南",
    "  松溪  ",
    " ",
    { text: "白麓", weight: 1e-7 },
    { text: "星港 | 2", weight: 0 },
    { text: '  "云溪"\\  ', weight: 100000 },
    { text: "霜原", weight: Number.MIN_VALUE },
    { text: "临川", weight: 1 }
  ];
  expect(readWeightedEntries(writeWeightedEntries(entries))).toEqual(entries);
});

it("accepts ordinary text, quoted literals and decimal or scientific weights", () => {
  expect(readWeightedEntries('临川\r\n白麓 | .25\r\n"星港 | 2"\n"松溪" | 1e-7\n云溪 | 0')).toEqual([
    "临川",
    { text: "白麓", weight: 0.25 },
    "星港 | 2",
    { text: "松溪", weight: 1e-7 },
    { text: "云溪", weight: 0 }
  ]);
});

it.each([
  "临川 | -1",
  "白麓 | Infinity",
  "松溪 | 100001",
  "云溪 | 1e309",
  "白麓 | 1 | 2",
  '"未结束',
  '"临川" extra',
  '"坏\\q"'
])("rejects an invalid weighted line without dropping it: %s", line => {
  expect(() => readWeightedEntries(`临川\n${line}`)).toThrow(WeightedTextError);
  try {
    readWeightedEntries(`临川\n${line}`);
  } catch (error) {
    expect(error).toMatchObject({ line: 2 });
  }
});
