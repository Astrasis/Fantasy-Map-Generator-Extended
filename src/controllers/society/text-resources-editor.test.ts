// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { downloadFile } from "@/utils/file-utils";
import { TextResourcesEditor } from "./text-resources-editor";

vi.mock("@/utils/file-utils", () => ({ downloadFile: vi.fn() }));
vi.mock("@/utils/i18n", () => ({
  t: (text: string, values: Record<string, string | number> = {}) =>
    text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => String(values[key] ?? key))
}));
vi.mock("@/ui/dialog/dialog", () => ({
  Dialog: {
    destroy: (id: string) => document.querySelector(`#${id}`)?.remove(),
    open: vi.fn(),
    confirm: ({ onConfirm }: { onConfirm: () => void }) => onConfirm()
  }
}));

const resource = resourcePackSchema.parse({
  format: "fmg-text-resources",
  version: 1,
  id: "user.test",
  name: "原包名",
  language: "zh-CN",
  terms: { "custom.word": "原词条" },
  lexicons: [
    {
      id: "custom.names",
      name: "原词库",
      language: "zh-CN",
      entities: ["burg"],
      samples: ["临川"],
      strategies: [{ kind: "sample" }]
    }
  ]
});
function input(scope: string, label: string, value: string): void {
  const control = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`${scope} [aria-label="${label}:"]`)!;
  control.value = value;
  control.dispatchEvent(new Event("input", { bubbles: true }));
}
async function click(label: string, scope: ParentNode = document): Promise<void> {
  const button = [...scope.querySelectorAll("button")].find(button => button.textContent === label)!;
  expect(button, label).toBeTruthy();
  button.click();
  await Promise.resolve();
  await Promise.resolve();
}
const settings = '[data-form="user.test/settings"]';
const terms = '[data-form="user.test/terms/search"]';
const lexicon = '[data-form="user.test/lexicon/custom.names"]';

beforeEach(() => {
  vi.clearAllMocks();
  options = Options.getDefaultOptions();
  options.map.textResources = { ...defaultTextSettings("zh-CN"), packs: [structuredClone(resource)] };
  document.body.innerHTML = '<div id="dialogs"></div>';
  TextResourcesEditor.open();
  const picker = document.querySelector<HTMLSelectElement>('[aria-label="Resource pack:"]')!;
  picker.value = resource.id;
  picker.dispatchEvent(new Event("change"));
});
afterEach(() => {
  document.body.replaceChildren();
});

it("exports current pack, term and lexicon edits without applying them to the map", async () => {
  input(settings, "Name", "当前包名");
  input(terms, "custom.word", "当前词条");
  input(lexicon, "Complete names", "白麓\n松溪");
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]));
  expect(exported.name).toBe("当前包名");
  expect(exported.terms["custom.word"]).toBe("当前词条");
  expect(exported.lexicons[0].samples).toEqual(["白麓", "松溪"]);
  expect(options.map.textResources.packs).toEqual([resource]);
  await click("Undo draft");
  expect(document.querySelector<HTMLInputElement>(`${settings} [aria-label="Name:"]`)?.value).toBe("原包名");
});

it("duplicates current edits and keeps the draft across reopening", async () => {
  input(settings, "Name", "当前包名");
  input(lexicon, "Name", "当前词库");
  TextResourcesEditor.open();
  await click("Duplicate resource pack");
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]));
  expect(exported.name).toBe("当前包名 (Copy)");
  expect(exported.lexicons[0].name).toBe("当前词库");
  expect(exported.id).not.toBe(resource.id);
  expect(exported.lexicons[0].id).not.toBe(resource.lexicons[0].id);
  expect(options.map.textResources.packs).toEqual([resource]);
});

it("duplicates the current lexicon form rather than its old rendering snapshot", async () => {
  input(lexicon, "Name", "当前词库");
  input(lexicon, "Complete names", "白麓");
  await click("Duplicate lexicon");
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]));
  expect(exported.lexicons).toHaveLength(2);
  expect(exported.lexicons[1].name).toBe("当前词库 (Copy)");
  expect(exported.lexicons[1].samples).toEqual(["白麓"]);
});

it("blocks invalid forms instead of exporting stale content", async () => {
  input(settings, "Name", "");
  await click("Export");
  expect(downloadFile).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Invalid resource");
  expect(options.map.textResources.packs).toEqual([resource]);
});

it("rejects duplicate IDs and adds new IDs without stale row writes", async () => {
  input(terms, "custom.word", "已编辑词条");
  input(terms, "Semantic ID", "custom.word");
  input(terms, "Translation or template", "不得覆盖");
  await click("Add entry", document.querySelector(terms)!);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("already exists");
  input(terms, "Semantic ID", "custom.new");
  input(terms, "Translation or template", "新词条");
  await click("Add entry", document.querySelector(terms)!);
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]));
  expect(exported.terms).toEqual({ "custom.word": "已编辑词条", "custom.new": "新词条" });
});
