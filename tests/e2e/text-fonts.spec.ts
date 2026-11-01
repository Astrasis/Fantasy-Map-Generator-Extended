import { writeFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import type { FMGApi } from "../../src/app/fmg";
import { waitForMap } from "./wait-for-map";

declare const FMG: FMGApi;

test.use({ locale: "zh-CN" });
test("renders mixed scripts and compares full OTF and WOFF2 exports", async ({ page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.route(/^https:\/\//, route => route.abort());
  await page.goto("/?seed=chinese-fonts&width=1280&height=720");
  await waitForMap(page);
  const samples = [
    "灵霄台／靈霄臺 · Dragon’s Rest",
    "云梦泽，雲夢澤；龘爨㐂𰻞",
    "江南水乡北地边塞山地林野——长名称与标点（四季行旅）"
  ];
  const ids = await page.evaluate(texts => {
    FMG.Dialog.closeAll();
    FMG.styles.labels.groups.added = {
      attrs: { "font-family": "FMG CJK", "font-size": "22px", fill: "#151515", stroke: "none", "letter-spacing": 0 }
    };
    const ids = texts.map((text, index) => FMG.AddedLabels.place(640, 120 + index * 100, text));
    ids.forEach((id, index) => {
      FMG.AddedLabels.get(id)!.label.fontSize = [70, 100, 130][index];
    });
    FMG.Layers.draw("labels");
    return ids;
  }, samples);
  await page.evaluate(() => document.fonts.ready);
  for (const id of ids) await expect(page.locator(`#addedLabel${id}`)).toBeVisible();
  const bounds = await page.evaluate(
    ids =>
      ids.map(id => {
        const box = document.querySelector<SVGGraphicsElement>(`#addedLabel${id}`)!.getBBox();
        return { width: box.width, height: box.height };
      }),
    ids
  );
  expect(bounds.every(box => box.width > 0 && box.width < 1280 && box.height > 0)).toBe(true);
  await page.screenshot({ path: info.outputPath("mixed-scripts.png") });
  await page.evaluate(() => FMG.zoomTo(640, 360, 1.5, 0));
  for (const id of ids) await expect(page.locator(`#addedLabel${id}`)).toBeVisible();
  await page.evaluate(() => FMG.zoomTo(640, 360, 1, 0));

  const results = await page.evaluate(async () => {
    const sourceUrl = await FMG.Services.ExportMap.getMapURL("svg", { fullMap: true });
    const source = await (await fetch(sourceUrl)).text();
    URL.revokeObjectURL(sourceUrl);
    const results: {
      format: string;
      fontBytes: number;
      readyMs: number;
      svgMs: number;
      pngMs: number;
      svg: string;
      png: string;
    }[] = [];
    for (const format of ["otf", "woff2"]) {
      const url = `/Fantasy-Map-Generator/fonts/NotoSansSC-Regular.${format}`;
      const start = performance.now();
      const bytes = await (await fetch(url, { cache: "no-store" })).arrayBuffer();
      await new FontFace("FMG CJK", bytes).load();
      const readyMs = performance.now() - start;
      const svgStart = performance.now();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(new Blob([bytes], { type: `font/${format}` }));
      });
      const definition = /(@font-face \{font-family: "FMG CJK"; src: )url\([^)]*\)/;
      if (!definition.test(source)) throw new Error("CJK font definition was not found");
      const svg = source.replace(definition, `$1url("${dataUrl}")`);
      const svgMs = performance.now() - svgStart;
      const pngStart = performance.now();
      const pngUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
      try {
        const image = new Image();
        image.src = pngUrl;
        await image.decode();
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext("2d")!.drawImage(image, 0, 0);
        const png = canvas.toDataURL("image/png");
        results.push({
          format,
          fontBytes: bytes.byteLength,
          readyMs,
          svgMs,
          pngMs: performance.now() - pngStart,
          svg,
          png
        });
      } finally {
        URL.revokeObjectURL(pngUrl);
      }
    }
    return results;
  });
  for (const result of results) {
    for (const sample of samples) expect(result.svg).toContain(sample);
    writeFileSync(info.outputPath(`mixed-scripts.${result.format}.svg`), result.svg);
    writeFileSync(
      info.outputPath(`mixed-scripts.${result.format}.png`),
      Buffer.from(result.png.split(",")[1], "base64")
    );
  }
  expect(results[1].fontBytes).toBeLessThan(results[0].fontBytes);
  const metrics = results.map(({ svg, png, ...result }) => ({
    ...result,
    svgBytes: Buffer.byteLength(svg),
    pngBytes: Buffer.from(png.split(",")[1], "base64").byteLength
  }));
  writeFileSync(
    info.outputPath("font-metrics.json"),
    JSON.stringify({ browser: info.project.name, samples, bounds, metrics }, null, 2)
  );
  expect(errors).toEqual([]);
});
