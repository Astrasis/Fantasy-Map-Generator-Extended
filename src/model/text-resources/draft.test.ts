import { expect, it } from "vitest";
import { TextResourceDraft } from "./draft";
import { defaultTextSettings } from "./schema";

it("isolates draft edits and provides bounded undo and redo before application", () => {
  const source = defaultTextSettings("zh-CN");
  const draft = new TextResourceDraft(source);
  draft.value.contentLanguage = "en";
  draft.checkpoint();
  expect(source.contentLanguage).toBe("zh-CN");
  expect(draft.dirty).toBe(true);
  draft.undo();
  expect(draft.value.contentLanguage).toBe("zh-CN");
  draft.redo();
  const applied = draft.markApplied();
  expect(applied.contentLanguage).toBe("en");
  expect(draft.dirty).toBe(false);
  applied.contentLanguage = "fr";
  expect(draft.value.contentLanguage).toBe("en");
  for (let i = 0; i < 30; i++) {
    draft.value.naming.style = String(i);
    draft.checkpoint();
  }
  let count = 0;
  while (draft.canUndo) {
    draft.undo();
    count++;
  }
  expect(count).toBe(20);
});

it("rejects invalid templates before changing the applied snapshot", () => {
  const draft = new TextResourceDraft(defaultTextSettings("zh-CN"));
  draft.value.overrides["zh-CN"] = { terms: {}, templates: { "state.full_of": "{typo}" } };
  expect(() => draft.markApplied()).toThrow();
  expect(draft.canUndo).toBe(false);
});
