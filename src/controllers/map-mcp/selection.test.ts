import { expect, it } from "vitest";
import type { Burg } from "@/model/political/burgs-generator";
import { MAX_PROPOSAL_TARGETS } from "@/utils/map-mcp-protocol";
import { BurgSelection, selectionBounds } from "./selection";

const burg = (i: number, x = i, y = i): Burg => ({ i, x, y, cell: i, name: `Burg ${i}` });

it("combines open burg and reversed rectangle picks without duplicating IDs", () => {
  const selection = new BurgSelection();
  const burgs = [burg(0), burg(1, 2, 3), burg(2, 8, 9), burg(3, 7, 10), burg(4, 7, 8)];
  burgs[4].removed = true;
  expect(selection.addOpen(burgs, 1)).toBe("added");
  expect(selection.addRectangle(burgs, selectionBounds([8, 9], [2, 3]))).toBe("added");
  expect(selection.list(burgs)).toEqual([burgs[1], burgs[2]]);
  expect(selection.addRectangle(burgs, selectionBounds([0, 0], [1, 1]))).toBe("empty");
  selection.remove(2);
  expect(selection.list(burgs)).toEqual([burgs[1]]);
  selection.clear();
  expect(selection.list(burgs)).toEqual([]);
});

it("rejects an over-limit operation atomically and accepts exactly the cap", () => {
  const selection = new BurgSelection();
  const burgs = Array.from({ length: MAX_PROPOSAL_TARGETS + 2 }, (_, id) => burg(id));
  selection.addOpen(burgs, 1);
  expect(selection.addRectangle(burgs, selectionBounds([0, 0], [101, 101]))).toBe("limit");
  expect(selection.list(burgs)).toEqual([burgs[1]]);
  expect(selection.addRectangle(burgs, selectionBounds([0, 0], [100, 100]))).toBe("added");
  expect(selection.addOpen(burgs, 101)).toBe("limit");
  expect(selection.list(burgs)).toEqual(burgs.slice(1, 101));
});

it("drops removed and replaced burg objects without automatically selecting replacements", () => {
  const selection = new BurgSelection();
  const burgs = [burg(0), burg(1), burg(2)];
  selection.addRectangle(burgs, selectionBounds([0, 0], [2, 2]));
  burgs[1] = { ...burgs[1] };
  burgs[2].removed = true;
  expect(selection.list(burgs)).toEqual([]);
  expect(selection.addOpen(burgs, 1)).toBe("added");
  expect(selection.list(burgs)[0]).toBe(burgs[1]);
});
