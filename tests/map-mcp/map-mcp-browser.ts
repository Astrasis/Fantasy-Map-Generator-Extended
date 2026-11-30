import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { expect, type Page } from "@playwright/test";
import type { FMGApi } from "@/app/fmg";

declare const FMG: FMGApi;

interface Descriptor {
  origin: string;
  secret: string;
}

async function readDescriptor(path: string): Promise<Descriptor | undefined> {
  try {
    const descriptor = JSON.parse(await readFile(path, "utf8")) as Partial<Descriptor> | null;
    if (typeof descriptor?.origin !== "string" || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(descriptor.origin))
      return;
    if (typeof descriptor.secret !== "string" || !/^[0-9a-f]{64}$/.test(descriptor.secret)) return;
    return { origin: descriptor.origin, secret: descriptor.secret };
  } catch {
    return;
  }
}

export async function connectMapHost() {
  const path = process.env.FMG_MCP_DESCRIPTOR;
  assert.ok(path, "Start the local map host with a private FMG_MCP_DESCRIPTOR");
  let descriptor: Descriptor | undefined;
  await expect
    .poll(
      async () => {
        descriptor = await readDescriptor(path);
        return descriptor !== undefined;
      },
      { message: "Local map host must publish its descriptor" }
    )
    .toBe(true);
  assert.ok(descriptor, "Missing map host descriptor");
  const { origin, secret } = descriptor;
  const clientId = randomUUID();

  async function agent(route: "context" | "query" | "propose" | "status", body: object = {}) {
    const response = await fetch(`${origin}/__fmg_mcp/agent/${route}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "X-FMG-Client": clientId },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(10_000)
    }).catch(() => {
      throw new Error("Could not reach the local map agent endpoint");
    });
    const data: unknown = await response.json().catch(() => {
      throw new Error("Agent response was not JSON");
    });
    assert.ok(typeof data === "object" && data && !Array.isArray(data), "Expected an agent response object");
    return { status: response.status, data: data as Record<string, unknown> };
  }

  return { mapUrl: `${origin}/Fantasy-Map-Generator/?mcp=1`, agent };
}

export async function waitForMap(page: Page, seed: string) {
  await page.waitForFunction(seed => typeof FMG !== "undefined" && FMG.mapHistory.at(-1)?.seed === seed, seed, {
    timeout: 30_000
  });
}

export async function openBurg(page: Page, index: number, mapName?: string) {
  const id = await page.evaluate(
    ({ mapName, index }) => {
      if (mapName !== undefined) FMG.Lore.rename(mapName);
      const burg = FMG.pack.burgs.filter(burg => burg.i > 0 && !burg.removed)[index];
      if (!burg) throw new Error("Seeded map did not generate enough burgs");
      FMG.Controllers.BurgEditor.open(burg.i);
      return `burg:${burg.i}`;
    },
    { mapName, index }
  );
  const editor = page.locator("#burgEditor");
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute("data-entity", id);
  return editor;
}

export async function openMcpPanel(page: Page) {
  await page.bringToFront();
  const panel = page.locator("#mapMcpPanel");
  if (await panel.isVisible()) return panel;
  const toggle = page.locator("#mapMcpToggle");
  if (!(await toggle.isVisible())) await page.locator("#optionsTrigger").click();
  await toggle.click();
  return page.locator("#mapMcpPanel");
}

export async function approvePairing(page: Page, code: string) {
  const panel = await openMcpPanel(page);
  const input = panel.locator("#mapMcpCode");
  await expect(input).toBeVisible();
  await input.fill(code);
  await panel.getByRole("button", { name: "Approve pairing", exact: true }).click();
  return panel.locator('> p[role="status"]');
}
