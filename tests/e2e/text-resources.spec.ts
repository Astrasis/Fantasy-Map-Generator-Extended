import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import type { FMGApi } from "../../src/app/fmg";
import { waitForMap } from "./wait-for-map";

declare const FMG: FMGApi;

test.use({ locale: "zh-CN" });
test.beforeEach(async ({ page }) => {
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
  expect(await page.evaluate(() => FMG.MapText.term("biome.tundra"))).toBe("苔原");
  await editor.getByRole("button", { name: "启用", exact: true }).click();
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
  expect(await page.evaluate(() => FMG.pack.biomes[10].name)).toBe("手工冻原");
  expect(await page.evaluate(() => FMG.pack.biomes[6].name)).toBe("Temperate deciduous forest");
  expect(await page.evaluate(() => FMG.pack.burgs.map(burg => burg.name))).toEqual(before.burgs);
  await editor.getByLabel("地图内容语言:", { exact: true }).selectOption("zh-CN");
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

test("exports self-contained Chinese SVG and PNG with external requests blocked", async ({ page }, info) => {
  await page.route(/^https:\/\//, route => route.abort());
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
        const difference = reference[i] + reference[i + 1] + reference[i + 2] - actual[i] - actual[i + 1] - actual[i + 2];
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
