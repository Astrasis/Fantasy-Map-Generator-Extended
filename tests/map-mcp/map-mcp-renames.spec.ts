import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, type Page, test } from "@playwright/test";
import type { FMGApi } from "@/app/fmg";
import { approvePairing, connectMapHost, openMcpPanel, waitForMap } from "./map-mcp-browser";

declare const FMG: FMGApi;

const seed = "321";
const lexiconId = "zh.jiangnan.burg";
type Agent = Awaited<ReturnType<typeof connectMapHost>>["agent"];

test.beforeEach(async ({ context }) => {
  await context.addInitScript(() => localStorage.setItem("version", "99.0.0"));
});

async function pair(page: Page, agent: Agent, allowProposals: boolean) {
  const pending = await agent("context");
  expect(pending.status).toBe(409);
  const code = String(pending.data.pairingCode);
  const panel = await openMcpPanel(page);
  const consent = panel.locator("#mapMcpAllowProposals");
  if (allowProposals) await consent.check();
  const status = await approvePairing(page, code);
  await expect(status).toHaveText(
    allowProposals
      ? "External client can submit change proposals for your review."
      : "External client is connected in read-only mode."
  );
  const paired = await agent("context");
  expect(paired.status).toBe(200);
  return String(paired.data.sessionId);
}

function readBurgNames(page: Page): Promise<Record<number, string | undefined>> {
  return page.evaluate(() => {
    const names: Record<number, string | undefined> = {};
    for (const burg of FMG.pack.burgs) if (burg?.i > 0 && !burg.removed) names[burg.i] = burg.name;
    return names;
  });
}

function eligibleBurgIds(page: Page) {
  return page.evaluate(() => {
    const burgs = FMG.pack.burgs.filter(burg => burg?.i > 0 && !burg.removed);
    const nameCounts = new Map<string, number>();
    for (const { name } of burgs) {
      const key = name?.normalize("NFC").trim();
      if (key) nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    return burgs
      .filter(
        ({ lock, name, label }) =>
          name &&
          nameCounts.get(name.normalize("NFC").trim()) === 1 &&
          !lock &&
          (label?.text === undefined || label.text === name)
      )
      .map(({ i }) => i);
  });
}

async function addOpenBurg(page: Page, id: number, manualName?: string) {
  await page.evaluate(id => FMG.Controllers.BurgEditor.open(id), id);
  const editor = page.locator("#burgEditor");
  await expect(editor).toHaveAttribute("data-entity", `burg:${id}`);
  if (manualName !== undefined) {
    await editor.locator("#burgName").fill(manualName);
    await editor.locator("#burgName").press("Tab");
  }
  await page.locator("#mapMcpBadge").click();
  await page.locator("#mapMcpAddOpenBurg").click();
  await page.evaluate(() => FMG.Dialog.close("burgEditor"));
}

test("drafts custom and style renames on a frozen selection and renames reloaded .map files smoothly", async ({
  page
}) => {
  const { mapUrl, agent } = await connectMapHost();
  await page.goto(`${mapUrl}&seed=${seed}`);
  await waitForMap(page, seed);

  const sessionId = await pair(page, agent, true);
  const ids = await eligibleBurgIds(page);
  const [firstId, secondId, manualId, outsideId] = ids;
  assert.ok(outsideId, "Seeded map did not generate enough burgs");

  await addOpenBurg(page, firstId);
  await addOpenBurg(page, secondId);
  await addOpenBurg(page, manualId, "Manually Named Harbor");

  const query = await agent("query", { sessionId, scope: "selection", freezeSelection: true });
  expect(query.status).toBe(200);
  const selectionId = String(query.data.selectionId);
  expect(query.data.burgs).toHaveLength(3);

  // Changing UI selection afterwards does not redirect the frozen selectionId:
  await page.locator("#mapMcpClearSelection").click();
  await addOpenBurg(page, outsideId);

  const result = await agent("propose", {
    sessionId,
    requestId: randomUUID(),
    operations: [{ kind: "rename_burgs_by_style", lexiconId, selectionId }]
  });
  expect(result.status).toBe(200);
  expect(result.data.status).toBe("pending");
  expect(result.data.changes).toHaveLength(2);
  expect(result.data.skipped).toEqual([
    expect.objectContaining({ id: `burg:${manualId}`, reason: "manual" })
  ]);

  const proposalId = String(result.data.proposalId);
  const row = page.locator(`#mapMcpProposals [data-proposal-id="${proposalId}"]`);
  await row.locator("[data-action=apply]").click();
  await expect(row).toHaveAttribute("data-status", "applied");

  // Reloading a saved .map still allows style renaming by default (no unknown-origin deadlock):
  const saved = await page.evaluate(() => FMG.Services.Save.prepareMapData());
  await page.evaluate(async data => {
    await new Promise<void>(resolve => {
      window.addEventListener("map:change-ended", () => resolve(), { once: true });
      FMG.Services.Load.uploadMap(new File([data], "reloaded.map"));
    });
  }, saved);
  await waitForMap(page, seed);

  const postLoadSession = await pair(page, agent, true);
  const postLoadProposal = await agent("propose", {
    sessionId: postLoadSession,
    requestId: randomUUID(),
    operations: [{ kind: "rename_burgs_by_style", lexiconId, ids: [`burg:${firstId}`] }]
  });
  expect(postLoadProposal.status).toBe(200);
  expect(postLoadProposal.data.status).toBe("pending");
  expect(postLoadProposal.data.changes).toHaveLength(1);
  const currentNames = await readBurgNames(page);
  expect(currentNames[manualId]).toBe("Manually Named Harbor");
});
