// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Options } from "@/model/options/options-model";
import { defaultTextSettings, resourcePackSchema } from "@/model/text-resources/schema";
import { Dialog } from "@/ui/dialog/dialog";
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
    confirm: vi.fn(({ onConfirm }: { onConfirm: () => void }) => onConfirm())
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
  vi.mocked(Dialog.confirm).mockImplementation(({ onConfirm }) => onConfirm?.());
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

function importFile(source: Promise<string>): void {
  const upload = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(upload, "files", { value: [{ size: 100, text: () => source }] });
  upload.dispatchEvent(new Event("change"));
}
function replaceMap(name: string): void {
  options.map = {
    ...Options.getDefaultOptions().map,
    textResources: {
      ...defaultTextSettings("zh-CN"),
      packs: [{ ...structuredClone(resource), name }]
    }
  };
  TextResourcesEditor.open();
}

it.each(["map", "discard"])("invalidates a delayed import after replacing the %s", async replacement => {
  let resolve!: (source: string) => void;
  const source = new Promise<string>(done => {
    resolve = done;
  });
  importFile(source);
  if (replacement === "map") replaceMap("第二张地图");
  else await click("Discard draft");
  resolve(JSON.stringify({ ...resource, id: "user.late", name: "旧地图导入" }));
  await source;
  await Promise.resolve();
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]));
  expect(exported.id).toBe(resource.id);
  expect(exported.name).toBe(replacement === "map" ? "第二张地图" : resource.name);
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("");
});

it("keeps a delayed import valid when reopening the same map draft", async () => {
  let resolve!: (source: string) => void;
  const source = new Promise<string>(done => {
    resolve = done;
  });
  importFile(source);
  TextResourcesEditor.open();
  resolve(JSON.stringify({ ...resource, id: "user.late", name: "同图导入" }));
  await source;
  await Promise.resolve();
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0])).name).toBe("同图导入");
  expect(options.map.textResources.packs).toEqual([resource]);
});

it("drops old-map replacement confirmations without touching the new draft", async () => {
  let confirm!: () => void;
  vi.mocked(Dialog.confirm).mockImplementation(({ onConfirm }) => {
    confirm = onConfirm!;
  });
  importFile(Promise.resolve(JSON.stringify({ ...resource, name: "延迟替换" })));
  await vi.waitFor(() => expect(confirm).toBeTypeOf("function"));
  replaceMap("第二张地图");
  confirm();
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0])).name).toBe("第二张地图");
});

it("reviews changed pack content again before an outstanding replacement is approved", async () => {
  const confirmations: (() => void)[] = [];
  vi.mocked(Dialog.confirm).mockImplementation(({ onConfirm }) => {
    confirmations.push(onConfirm!);
  });
  importFile(Promise.resolve(JSON.stringify({ ...resource, name: "导入包" })));
  await vi.waitFor(() => expect(confirmations).toHaveLength(1));
  input(settings, "Name", "确认期间新编辑");
  confirmations[0]();
  await vi.waitFor(() => expect(confirmations).toHaveLength(2));
  expect(vi.mocked(Dialog.confirm).mock.calls[1][0].message).toContain("确认期间新编辑");
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0])).name).toBe("确认期间新编辑");
  confirmations[1]();
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[1][0])).name).toBe("导入包");
  expect(options.map.textResources.packs).toEqual([resource]);
});

it("invalidates redo as soon as a changed input branches from an undone draft", async () => {
  input(settings, "Name", "第一稿");
  await click("Save pack settings");
  await click("Undo draft");
  const redo = [...document.querySelectorAll("button")].find(button => button.textContent === "Redo draft")!;
  expect(redo.disabled).toBe(false);
  input(terms, "Search", "custom");
  expect(redo.disabled).toBe(false);
  input(settings, "Name", "撤销后新输入");
  expect(redo.disabled).toBe(true);
  TextResourcesEditor.open();
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0])).name).toBe("撤销后新输入");
  expect(options.map.textResources.packs).toEqual([resource]);
});

it("exports legal samples, token entries and templates unchanged without editing", async () => {
  const base = resource.lexicons[0];
  const original = resourcePackSchema.parse({
    ...resource,
    lexicons: [
      {
        ...base,
        samples: ["星港 | 2", { text: "白麓", weight: 1e-7 }, { text: " 临川 ", weight: 1 }],
        tokens: { stem: ['"山岭"', "北\\南", { text: "  松溪  ", weight: 0 }] },
        strategies: [
          { kind: "sample", weight: 1, base: 3, templates: ["{stem}"] },
          { kind: "template", weight: 1e-7, base: 2, templates: ["{stem} | 2", { text: "{stem}", weight: 1e-7 }] },
          { kind: "legacy", base: 0, templates: ["{stem}"] }
        ],
        suffixes: [" 川 "],
        forbidden: [" 海 "]
      }
    ]
  });
  options.map.textResources.packs = [original];
  options.map = { ...options.map };
  TextResourcesEditor.open();
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0]))).toEqual(original);
});

it("keeps both duplicate pool rows visible until the conflicting ID is corrected", async () => {
  await click("Add pool");
  let ids = [...document.querySelectorAll<HTMLInputElement>(`${lexicon} [aria-label="Pool ID:"]`)];
  ids[0].value = "stem";
  ids[0].dispatchEvent(new Event("input"));
  input(lexicon, "Entries", "临川");
  await click("Add pool");
  ids = [...document.querySelectorAll<HTMLInputElement>(`${lexicon} [aria-label="Pool ID:"]`)];
  ids[1].value = "stem";
  ids[1].dispatchEvent(new Event("input"));
  const entries = [...document.querySelectorAll<HTMLTextAreaElement>(`${lexicon} [aria-label="Entries:"]`)];
  entries[1].value = "白麓";
  entries[1].dispatchEvent(new Event("input"));
  await click("Export");
  expect(downloadFile).not.toHaveBeenCalled();
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Pool ID already exists");
  TextResourcesEditor.open();
  ids = [...document.querySelectorAll<HTMLInputElement>(`${lexicon} [aria-label="Pool ID:"]`)];
  expect(ids.map(id => id.value)).toEqual(["stem", "stem"]);
  expect(
    [...document.querySelectorAll<HTMLTextAreaElement>(`${lexicon} [aria-label="Entries:"]`)].map(input => input.value)
  ).toEqual(["临川", "白麓"]);
  ids[1].value = "other";
  ids[1].dispatchEvent(new Event("input"));
  await click("Export");
  expect(JSON.parse(String(vi.mocked(downloadFile).mock.calls[0][0])).lexicons[0].tokens).toEqual({
    stem: ["临川"],
    other: ["白麓"]
  });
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

it("preserves conflicting added pool rows across reopen even after an earlier Export flush", async () => {
  options.map = {
    ...Options.getDefaultOptions().map,
    textResources: {
      ...defaultTextSettings("zh-CN"),
      packs: [
        resourcePackSchema.parse({
          ...structuredClone(resource),
          lexicons: [{ ...structuredClone(resource.lexicons[0]), tokens: { stem: ["临川"] } }]
        })
      ]
    }
  };
  TextResourcesEditor.open();
  const picker = document.querySelector<HTMLSelectElement>('[aria-label="Resource pack:"]')!;
  picker.value = resource.id;
  picker.dispatchEvent(new Event("change"));

  // First Export succeeds and flushes without re-rendering:
  await click("Export");
  expect(downloadFile).toHaveBeenCalledTimes(1);

  // Add a duplicate pool row after that flush, trigger validation error, and reopen:
  await click("Add pool", document.querySelector(lexicon)!);
  const poolKeys = () => [...document.querySelectorAll<HTMLInputElement>(`${lexicon} [aria-label="Pool ID:"]`)];
  const poolValues = () => [...document.querySelectorAll<HTMLTextAreaElement>(`${lexicon} [aria-label="Entries:"]`)];
  expect(poolKeys()).toHaveLength(2);
  poolKeys()[1].value = "stem";
  poolKeys()[1].dispatchEvent(new Event("input", { bubbles: true }));
  poolValues()[1].value = "白麓";
  poolValues()[1].dispatchEvent(new Event("input", { bubbles: true }));
  await click("Export");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Pool ID already exists: stem");

  TextResourcesEditor.open();
  expect(poolKeys()).toHaveLength(2);
  expect(poolKeys()[0].value).toBe("stem");
  expect(poolKeys()[1].value).toBe("stem");
  expect(poolValues()[1].value).toBe("白麓");

  // Correct the duplicate ID and export successfully:
  poolKeys()[1].value = "other";
  poolKeys()[1].dispatchEvent(new Event("input", { bubbles: true }));
  await click("Export");
  const exported = JSON.parse(String(vi.mocked(downloadFile).mock.calls[1][0]));
  expect(exported.lexicons[0].tokens).toEqual({ stem: ["临川"], other: ["白麓"] });
});
