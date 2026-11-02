import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import type { FMGApi } from "../../src/app/fmg";
import { waitForMap } from "./wait-for-map";

declare const FMG: FMGApi;

test("keeps drafts across switches and reopening, supports undo, and saves a separate local library", async ({
  page
}) => {
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  await editor.locator("input[type=file]").setInputFiles({
    name: "draft.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(customPack))
  });
  await editor.getByLabel("完整名称:", { exact: true }).fill("青梧\n鹿溪\n桐影");
  await editor.getByLabel("资源包:", { exact: true }).selectOption("builtin.zh-CN");
  await editor.getByLabel("资源包:", { exact: true }).selectOption(customPack.id);
  await expect(editor.getByLabel("完整名称:", { exact: true })).toHaveValue("青梧\n鹿溪\n桐影");
  await page.evaluate(() => FMG.Dialog.closeAll());
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  await expect(editor.getByLabel("完整名称:", { exact: true })).toHaveValue("青梧\n鹿溪\n桐影");
  await editor.getByRole("button", { name: "撤销草稿修改", exact: true }).click();
  await expect(editor.getByLabel("完整名称:", { exact: true })).toHaveValue("照川\n岚岫");
  await editor.getByRole("button", { name: "重做草稿修改", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.settings.packs.some(pack => pack.id === "test.chinese"))).toBe(false);
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  await editor.getByText("本机资源库", { exact: true }).click();
  await editor.getByRole("button", { name: "将所选包保存到本机", exact: true }).click();
  await expect(editor.getByRole("button", { name: "从本机移除", exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("fmg-options")!).map.textResourcesReference))
    .toBe("indexeddb");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("fmg-options")!).map.textResources.packs)).toEqual(
    []
  );
  await page.reload();
  await waitForMap(page);
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  await page.evaluate(() => {
    FMG.Dialog.closeAll();
    FMG.Controllers.TextResourcesEditor.open();
  });
  await editor.getByText("本机资源库", { exact: true }).click();
  await expect(editor.getByRole("button", { name: "从本机移除", exact: true })).toBeVisible();
  await editor.getByRole("button", { name: "从本机移除", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
});

test("keeps the editor within a narrow viewport and supports keyboard navigation", async ({ page }, info) => {
  await page.setViewportSize({ width: 640, height: 800 });
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const body = page.locator("#textResourcesEditor");
  const size = await body.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      viewport: innerWidth,
      height: innerHeight,
      scroll: element.scrollHeight > element.clientHeight
    };
  });
  expect(size.left).toBeGreaterThanOrEqual(0);
  expect(size.right).toBeLessThanOrEqual(size.viewport);
  expect(size.bottom).toBeLessThanOrEqual(size.height);
  expect(size.scroll).toBe(true);
  await body.getByRole("button", { name: "应用到地图", exact: true }).focus();
  await page.keyboard.press("Tab");
  expect(await body.evaluate(element => element.contains(document.activeElement))).toBe(true);
  const diagnosis = body.locator("details").last();
  await diagnosis.scrollIntoViewIfNeeded();
  await expect(diagnosis).toBeInViewport();
  await body.getByRole("button", { name: "应用到地图", exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("narrow-editor.png") });
});

test("uses canonical codes for identical translations and preserves custom literal text", async ({ page }) => {
  const data = await page.evaluate(async () => {
    const choices = FMG.MapText.choices("river").slice(0, 2);
    FMG.MapText.settings.overrides["zh-CN"] = {
      terms: Object.fromEntries(choices.map(item => [`river.${item.code}`, "同名类型"])),
      templates: {}
    };
    const river = FMG.pack.rivers[0];
    await FMG.Controllers.RiverEditor.open(`river${river.i}`);
    return { id: river.i, codes: choices.map(item => item.code) };
  });
  for (const code of data.codes) {
    await page.locator("#riverType").selectOption(code);
    expect(await page.evaluate(id => FMG.pack.rivers.find(item => item.i === id)?.type, data.id)).toBe(code);
  }
  await page.locator("#riverType").selectOption("@custom");
  await page.locator("#prompt input").fill(data.codes[0]);
  await page.locator("#prompt input").press("Enter");
  expect(
    await page.evaluate(id => FMG.MapText.isLiteral(FMG.pack.rivers.find(item => item.i === id)!, "type"), data.id)
  ).toBe(true);
  await expect(page.locator("#riverType")).toHaveValue("@literal");
  expect(
    await page.evaluate(id => {
      FMG.MapText.settings.contentLanguage = "en";
      return FMG.MapText.field(FMG.pack.rivers.find(item => item.i === id)!, "type", "river");
    }, data.id)
  ).toBe(data.codes[0]);
});

test("edits religion, journey and transport terms without losing their data associations", async ({ page }) => {
  await page.evaluate(() => FMG.Controllers.ReligionsEditor.open());
  const form = page.locator("#religionsBody select.religionForm").first();
  const religionId = Number(await form.locator("xpath=ancestor::div[@data-id]").getAttribute("data-id"));
  const formCode = await page.evaluate(() => FMG.MapText.choices("religion.form")[0].code);
  await form.selectOption(formCode);
  expect(await page.evaluate(id => FMG.pack.religions[id].form, religionId)).toBe(formCode);
  const journey = await page.evaluate(async () => {
    FMG.Dialog.closeAll();
    const item = FMG.pack.journeys[0] ?? FMG.Journeys.addRandom()!;
    await FMG.Controllers.JourneyEditor.open(item.i);
    return { id: item.i, code: FMG.MapText.choices("journey.type")[0].code };
  });
  await page.locator("#journeyType").selectOption(journey.code);
  expect(await page.evaluate(id => FMG.pack.journeys.find(item => item.i === id)?.type, journey.id)).toBe(journey.code);
  const transport = await page.evaluate(async id => {
    FMG.Dialog.closeAll();
    const segment = FMG.pack.journeys.find(item => item.i === id)!.segments[0];
    const item = FMG.Transports.get(segment.transport) ?? FMG.Transports.all[0];
    segment.transport = item.name;
    await FMG.Controllers.TransportEditor.open();
    return { id: item.i, oldName: item.name };
  }, journey.id);
  const name = page.locator(`#transportEditor .states[data-id="${transport.id}"] select.ttName`);
  await name.selectOption("@custom");
  await page.locator("#prompt input").fill("测试行舟");
  await page.locator("#prompt input").press("Enter");
  expect(
    await page.evaluate(id => FMG.pack.journeys.find(item => item.i === id)!.segments[0].transport, journey.id)
  ).toBe("测试行舟");
  expect(
    await page.evaluate(
      old => FMG.pack.journeys.flatMap(item => item.segments).some(segment => segment.transport === old),
      transport.oldName
    )
  ).toBe(false);
  await expect(name).toHaveValue("@literal");
  await page.evaluate(() => FMG.Dialog.closeAll());
  const saved = await page.evaluate(() => FMG.Services.Save.prepareMapData());
  const count = await page.evaluate(() => FMG.mapHistory.length);
  await page
    .locator("#mapToLoad")
    .setInputFiles({ name: "自定义交通.map", mimeType: "text/plain", buffer: Buffer.from(saved) });
  await expect.poll(() => page.evaluate(() => FMG.mapHistory.length)).toBe(count + 1);
  expect(
    await page.evaluate(
      id => FMG.MapText.isLiteral(FMG.Transports.all.find(item => item.i === id)!, "name"),
      transport.id
    )
  ).toBe(true);
  expect(
    await page.evaluate(id => FMG.pack.journeys.find(item => item.i === id)!.segments[0].transport, journey.id)
  ).toBe("测试行舟");
});

test("reviews replacement changes and keeps the live map unchanged until applying", async ({ page }) => {
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  const importPack = async (resource: typeof customPack) =>
    editor.locator("input[type=file]").setInputFiles({
      name: "replace.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(resource))
    });
  await importPack(customPack);
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  const replacement = { ...customPack, terms: { "biome.tundra": "新版冻原" }, lexicons: [] };
  await importPack(replacement);
  const confirm = page.getByRole("dialog", { name: "替换资源包", exact: true });
  await expect(confirm).toContainText("删除 1");
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  await importPack(replacement);
  await confirm.getByRole("button", { name: "继续", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("新版冻原");
});

test("retains applied resources when an IndexedDB transaction aborts", async ({ page }) => {
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      const request = key === undefined ? put.call(this, value) : put.call(this, value, key);
      if (value?.key === "fmg-text-library-v1")
        request.addEventListener("success", () => this.transaction.abort(), { once: true });
      return request;
    };
    FMG.Controllers.TextResourcesEditor.open();
  });
  const editor = page.locator("#textResourcesEditor");
  await editor.locator("input[type=file]").setInputFiles({
    name: "abort.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(customPack))
  });
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  await expect(editor.getByRole("status")).toContainText("已应用到地图，尚未保存到本机");
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  await expect
    .poll(() =>
      page.evaluate(() =>
        JSON.parse(localStorage.getItem("fmg-options")!).map.textResources.packs.some(
          (pack: { id: string }) => pack.id === "test.chinese"
        )
      )
    )
    .toBe(true);
  await page.reload();
  await waitForMap(page);
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
});

test.use({ locale: "zh-CN" });
const runtimeErrors = new WeakMap<Page, string[]>();
test.afterEach(({ page }) => {
  expect(runtimeErrors.get(page) ?? []).toEqual([]);
});
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  runtimeErrors.set(page, errors);
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?seed=chinese-resources&width=1280&height=720");
  await waitForMap(page);
  await page.evaluate(() => FMG.Dialog.closeAll());
});

const customPack = {
  format: "fmg-text-resources",
  version: 1,
  id: "test.chinese",
  name: "测试中文词库",
  language: "zh-CN",
  terms: { "biome.tundra": "测试冻原" },
  lexicons: [
    {
      id: "test.towns",
      name: "测试城镇",
      language: "zh-CN",
      entities: ["burg"],
      samples: ["照川", "岚岫"],
      strategies: [{ kind: "sample" }]
    }
  ]
};

test("edits, previews, exports and disables a custom resource pack", async ({ page }, info) => {
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  await expect(editor).toBeVisible();
  await editor.locator("input[type=file]").setInputFiles({
    name: "test.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(customPack))
  });
  await expect(editor.getByLabel("资源包:", { exact: true })).toHaveValue("test.chinese");
  await editor.getByRole("checkbox", { name: "河流", exact: true }).check();
  await editor.getByLabel("完整名称:", { exact: true }).fill("白麓 | 3\n临泽 | 1\n松鹤");
  await editor.getByRole("button", { name: "预览名称", exact: true }).click();
  await expect(editor).toContainText("白麓");
  await editor.getByRole("button", { name: "保存词库", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("苔原");
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  const downloadEvent = page.waitForEvent("download");
  await editor.getByRole("button", { name: "导出", exact: true }).click();
  const download = await downloadEvent;
  const output = info.outputPath("custom-pack.json");
  await download.saveAs(output);
  const exported = JSON.parse(readFileSync(output, "utf8"));
  expect(exported.lexicons[0].samples[0]).toEqual({ text: "白麓", weight: 3 });
  expect(exported.lexicons[0].entities).toContain("river");
  await editor.getByRole("button", { name: "禁用", exact: true }).click();
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("苔原");
  await editor.getByRole("button", { name: "启用", exact: true }).click();
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("测试冻原");
  await page.screenshot({ path: info.outputPath("resource-editor.png") });
});

test("round-trips Chinese maps and protects manually edited names and notes on language changes", async ({ page }) => {
  const before = await page.evaluate(() => {
    FMG.pack.burgs[1].name = "我的临川城";
    FMG.pack.biomes[10].name = "手工冻原";
    if (FMG.pack.markers[0]) FMG.pack.markers[0].note = "这是手写的地图注释。";
    return { burgs: FMG.pack.burgs.map(burg => burg.name), marker: FMG.pack.markers[0]?.note };
  });
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  await editor.getByLabel("地图内容语言:", { exact: true }).selectOption("en");
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  expect(await page.evaluate(() => FMG.pack.biomes[10].name)).toBe("手工冻原");
  expect(await page.evaluate(() => FMG.pack.biomes[6].name)).toBe("Temperate deciduous forest");
  expect(await page.evaluate(() => FMG.pack.burgs.map(burg => burg.name))).toEqual(before.burgs);
  await editor.getByLabel("地图内容语言:", { exact: true }).selectOption("zh-CN");
  await editor.getByRole("button", { name: "应用到地图", exact: true }).click();
  await page.evaluate(() => FMG.Dialog.closeAll());
  const data = await page.evaluate(() => FMG.Services.Save.prepareMapData());
  const count = await page.evaluate(() => FMG.mapHistory.length);
  await page.locator("#mapToLoad").setInputFiles({
    name: "中文地图.map",
    mimeType: "text/plain",
    buffer: Buffer.from(data)
  });
  await expect.poll(() => page.evaluate(() => FMG.mapHistory.length)).toBe(count + 1);
  expect(await page.evaluate(() => FMG.pack.burgs.map(burg => burg.name))).toEqual(before.burgs);
  expect(await page.evaluate(() => FMG.pack.markers[0]?.note)).toBe(before.marker);
  expect(await page.evaluate(() => FMG.pack.biomes[10].name)).toBe("手工冻原");
  expect(await page.evaluate(() => FMG.MapText.language)).toBe("zh-CN");
});

for (const offline of [false, true])
  test(`exports Chinese SVG and PNG (${offline ? "offline" : "online"})`, async ({ page }, info) => {
    if (offline) await page.route(/^https:\/\//, route => route.abort());
    const names = await page.evaluate(() =>
      FMG.pack.burgs.filter(burg => burg.i && !burg.removed).map(burg => burg.name!)
    );
    expect(names.every(name => /\p{Script=Han}/u.test(name))).toBe(true);
    const svgEvent = page.waitForEvent("download");
    await page.evaluate(() => FMG.Services.ExportMap.exportToSvg());
    const svg = await svgEvent;
    const svgPath = info.outputPath("chinese-map.svg");
    await svg.saveAs(svgPath);
    const source = readFileSync(svgPath, "utf8");
    expect(source).toContain("FMG CJK");
    expect(source).toMatch(/data:(?:font|application)\//);
    expect(source).toMatch(/\p{Script=Han}/u);
    const pngEvent = page.waitForEvent("download");
    await page.evaluate(() => FMG.Services.ExportMap.exportToPng());
    const png = await pngEvent;
    const pngPath = info.outputPath("chinese-map.png");
    await png.saveAs(pngPath);
    const pngBytes = readFileSync(pngPath);
    expect(pngBytes.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const visibleLabelPixels = await page.evaluate(async base64 => {
      const raster = async (url: string) => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d")!;
        context.drawImage(image, 0, 0);
        return context.getImageData(0, 0, canvas.width, canvas.height).data;
      };
      const url = await FMG.Services.ExportMap.getMapURL("png");
      const source = await (await fetch(url)).text();
      const svg = new DOMParser().parseFromString(source, "image/svg+xml");
      svg.querySelector("#labels")?.remove();
      const withoutLabels = URL.createObjectURL(
        new Blob([new XMLSerializer().serializeToString(svg)], { type: "image/svg+xml" })
      );
      try {
        const actual = await raster(`data:image/png;base64,${base64}`);
        const reference = await raster(withoutLabels);
        let darkened = 0;
        for (let i = 0; i < actual.length; i += 4) {
          const difference =
            reference[i] + reference[i + 1] + reference[i + 2] - actual[i] - actual[i + 1] - actual[i + 2];
          if (difference > 120) darkened++;
        }
        return darkened;
      } finally {
        URL.revokeObjectURL(withoutLabels);
        URL.revokeObjectURL(url);
      }
    }, pngBytes.toString("base64"));
    expect(visibleLabelPixels).toBeGreaterThan(1000);
    await page.screenshot({ path: info.outputPath("chinese-map-browser.png") });
  });

test("branches from an undone draft without letting redo replace new input", async ({ page }, info) => {
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  await editor.locator("input[type=file]").setInputFiles({
    name: "branch.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(customPack))
  });
  const settings = editor.locator('[data-form="test.chinese/settings"]');
  await settings.getByLabel("名称:", { exact: true }).fill("第一稿");
  await settings.getByRole("button", { name: "保存资源包设置", exact: true }).click();
  await editor.getByRole("button", { name: "撤销草稿修改", exact: true }).click();
  const redo = editor.getByRole("button", { name: "重做草稿修改", exact: true });
  await expect(redo).toBeEnabled();
  await settings.getByLabel("名称:", { exact: true }).fill("撤销后的新输入");
  await expect(redo).toBeDisabled();
  await page.evaluate(() => {
    FMG.Dialog.closeAll();
    FMG.Controllers.TextResourcesEditor.open();
  });
  const event = page.waitForEvent("download");
  await editor.getByRole("button", { name: "导出", exact: true }).click();
  const output = info.outputPath("branched.json");
  await (await event).saveAs(output);
  expect(JSON.parse(readFileSync(output, "utf8")).name).toBe("撤销后的新输入");
  expect(await page.evaluate(() => FMG.MapText.settings.packs.some(pack => pack.id === "test.chinese"))).toBe(false);
});

test("round-trips weighted entries and preserves conflicting pool rows until corrected", async ({ page }, info) => {
  const samples = ["星港 | 2", { text: "白麓", weight: 1e-7 }, { text: " 临川 ", weight: 0 }];
  const resource = { ...customPack, lexicons: [{ ...customPack.lexicons[0], samples, tokens: { stem: ["临川"] } }] };
  await page.evaluate(() => FMG.Controllers.TextResourcesEditor.open());
  const editor = page.locator("#textResourcesEditor");
  await editor.locator("input[type=file]").setInputFiles({
    name: "weighted.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(resource))
  });
  const download = async (name: string) => {
    const event = page.waitForEvent("download");
    await editor.getByRole("button", { name: "导出", exact: true }).click();
    const output = info.outputPath(name);
    await (await event).saveAs(output);
    return JSON.parse(readFileSync(output, "utf8"));
  };
  expect((await download("unedited.json")).lexicons[0].samples).toEqual(samples);
  await editor.getByText("词素池", { exact: true }).click();
  await editor.getByRole("button", { name: "添加词素池", exact: true }).click();
  await editor.getByLabel("词素池标识符:", { exact: true }).nth(1).fill("stem");
  await editor.getByLabel("词条:", { exact: true }).nth(1).fill("白麓");
  await editor.getByRole("button", { name: "导出", exact: true }).click();
  await expect(editor.getByRole("alert")).toContainText("词素池标识符已存在");
  await page.evaluate(() => {
    FMG.Dialog.closeAll();
    FMG.Controllers.TextResourcesEditor.open();
  });
  await expect(editor.getByLabel("词素池标识符:", { exact: true }).nth(0)).toHaveValue("stem");
  await expect(editor.getByLabel("词素池标识符:", { exact: true }).nth(1)).toHaveValue("stem");
  await expect(editor.getByLabel("词条:", { exact: true }).nth(1)).toHaveValue("白麓");
  await editor.getByLabel("词素池标识符:", { exact: true }).nth(1).fill("other");
  const exported = await download("corrected.json");
  expect(exported.lexicons[0].samples).toEqual(samples);
  expect(exported.lexicons[0].tokens).toEqual({ stem: ["临川"], other: ["白麓"] });
});

test("drops a delayed resource import after another map is loaded", async ({ page }, info) => {
  const saved = await page.evaluate(() => FMG.Services.Save.prepareMapData());
  await page.evaluate(() => {
    const original = File.prototype.text;
    File.prototype.text = function () {
      if (this.name !== "delayed.json") return original.call(this);
      File.prototype.text = original;
      return original.call(this).then(
        source =>
          new Promise<string>(resolve => {
            document.documentElement.dataset.importWaiting = "true";
            addEventListener("test:resolve-import", () => resolve(source), { once: true });
          })
      );
    };
    FMG.Controllers.TextResourcesEditor.open();
  });
  const editor = page.locator("#textResourcesEditor");
  await editor.locator("input[type=file]").setInputFiles({
    name: "delayed.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ ...customPack, id: "test.delayed" }))
  });
  await expect(page.locator("html")).toHaveAttribute("data-import-waiting", "true");
  const count = await page.evaluate(() => FMG.mapHistory.length);
  await page
    .locator("#mapToLoad")
    .setInputFiles({ name: "another.map", mimeType: "text/plain", buffer: Buffer.from(saved) });
  await expect.poll(() => page.evaluate(() => FMG.mapHistory.length)).toBe(count + 1);
  await page.evaluate(() => {
    FMG.Dialog.closeAll();
    FMG.Controllers.TextResourcesEditor.open();
    dispatchEvent(new Event("test:resolve-import"));
  });
  const event = page.waitForEvent("download");
  await editor.getByRole("button", { name: "导出", exact: true }).click();
  const output = info.outputPath("after-map-load.json");
  await (await event).saveAs(output);
  expect(JSON.parse(readFileSync(output, "utf8")).id).not.toBe("test.delayed");
  await expect(editor.getByLabel("资源包:", { exact: true }).locator('option[value="test.delayed"]')).toHaveCount(0);
  expect(await page.evaluate(() => FMG.MapText.settings.packs.some(pack => pack.id === "test.delayed"))).toBe(false);
});

test("keeps handwritten map and era names when strict regeneration fails", async ({ page }) => {
  await page.evaluate(() => {
    FMG.options.map.lore.name = "手写地图名";
    FMG.options.map.lore.calendar.era = "手写纪年";
    FMG.MapText.settings.entityRules.map = { lexicon: "test.missing", fallback: "none" };
    FMG.MapText.settings.entityRules.era = { lexicon: "test.missing", fallback: "none" };
    FMG.Controllers.LoreEditor.open();
  });
  await page.locator("#loreMapNameRegenerate").click();
  await page.locator("#loreEraRegenerate").click();
  await expect(page.locator("#loreMapName")).toHaveValue("手写地图名");
  await expect(page.locator("#loreEra")).toHaveValue("手写纪年");
  expect(await page.evaluate(() => FMG.options.map.lore.calendar.era)).toBe("手写纪年");
});

test("loads and resaves old maps without translating existing proper names", async ({ page }) => {
  for (const version of ["1.139.4", "1.143.1", "1.154.0"]) {
    const file = path.join(__dirname, `../fixtures/${version}.map`);
    const data = readFileSync(file, "utf8").split("\r\n");
    const expected = JSON.parse(data[15]).map((burg: { name?: string }) => burg.name);
    const count = await page.evaluate(() => FMG.mapHistory.length);
    await page.locator("#mapToLoad").setInputFiles(file);
    await expect.poll(() => page.evaluate(() => FMG.mapHistory.length)).toBe(count + 1);
    expect(await page.evaluate(() => FMG.pack.burgs.map(burg => burg.name))).toEqual(expected);
    expect(await page.evaluate(() => FMG.MapText.language)).toBe("en");
    const saved = await page.evaluate(() => FMG.Services.Save.prepareMapData());
    expect(JSON.parse(saved.split("\r\n")[15]).map((burg: { name?: string }) => burg.name)).toEqual(expected);
  }
});
