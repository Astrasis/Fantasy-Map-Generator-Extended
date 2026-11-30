import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { FMGApi } from "@/app/fmg";
import { approvePairing, connectMapHost, openBurg, openMcpPanel, waitForMap } from "./map-mcp-browser";

declare const FMG: FMGApi;

const seed = "321";
const targetPopulation = 12_000;

test("proposals support live permission toggle, stay applicable/undoable after disconnect, and survive save/load", async ({
  page,
  context
}) => {
  const { mapUrl, agent } = await connectMapHost();
  await context.addInitScript(() => localStorage.setItem("version", "99.0.0"));
  await page.goto(`${mapUrl}&seed=${seed}`);
  await waitForMap(page, seed);

  const panel = await openMcpPanel(page);
  const consent = panel.locator("#mapMcpAllowProposals");
  const disconnect = panel.locator("#mapMcpDisconnect");
  const allRows = panel.locator("[data-proposal-id]");

  // Pair in read-only mode first:
  const pending = await agent("context");
  expect(pending.status).toBe(409);
  const code = pending.data.pairingCode;
  assert.ok(typeof code === "string" && /^[A-F0-9]{8}$/.test(code));
  await expect(await approvePairing(page, code)).toHaveText("External client is connected in read-only mode.");

  const paired = await agent("context");
  expect(paired.status).toBe(200);
  const sessionId = String(paired.data.sessionId);

  const forbidden = await agent("propose", {
    sessionId,
    requestId: randomUUID(),
    operations: [{ kind: "set_burg_population", id: "burg:1", people: targetPopulation }]
  });
  expect([forbidden.status, forbidden.data.error]).toEqual([403, "FORBIDDEN"]);

  // Enable proposals live without disconnecting!
  await consent.check();
  await expect(panel.locator('> p[role="status"]')).toHaveText(
    "External client can submit change proposals for your review."
  );

  const editor = await openBurg(page, 0);
  const id = String(await editor.getAttribute("data-entity"));
  const burgId = Number(id.slice(5));
  const name = await editor.locator("#burgName").inputValue();
  const population = editor.locator("#burgPopulation");
  const original = Number(await population.inputValue());
  await page.locator("#mapMcpBadge").click();

  async function propose(after: number) {
    const body = {
      sessionId,
      requestId: randomUUID(),
      operations: [{ kind: "set_burg_population", id, people: after }]
    };
    const result = await agent("propose", body);
    expect(result.status).toBe(200);
    const proposalId = String(result.data.proposalId);
    const row = panel.locator(`[data-proposal-id="${proposalId}"]`);
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-status", "pending");
    return { body, proposalId, row };
  }

  const stale = await propose(original === 14_000 ? 14_100 : 14_000);
  const manualPopulation = original === 9_000 ? 9_100 : 9_000;
  await population.fill(String(manualPopulation));
  await population.press("Tab");
  const staleStatus = await agent("status", { sessionId, proposalId: stale.proposalId });
  expect(staleStatus.data.status).toBe("stale");
  await expect(stale.row.locator('[data-action="apply"]')).toHaveCount(0);

  const proposal = await propose(targetPopulation);
  const retry = await agent("propose", proposal.body);
  expect(retry.data.proposalId).toBe(proposal.proposalId);

  // Disconnect BEFORE applying — local pending proposal stays valid and applicable!
  await disconnect.click();
  await expect(panel.locator('> p[role="status"]')).toHaveText("External client is disconnected.");
  await expect(proposal.row).toHaveAttribute("data-status", "pending");
  await proposal.row.locator('[data-action="apply"]').click();
  await expect(proposal.row).toHaveAttribute("data-status", "applied");
  await expect(population).toHaveValue(String(targetPopulation));

  await proposal.row.locator('[data-action="undo"]').click();
  await expect(proposal.row).toHaveAttribute("data-status", "undone");
  await expect(population).toHaveValue(String(manualPopulation));
  await proposal.row.locator('[data-action="redo"]').click();
  await expect(proposal.row).toHaveAttribute("data-status", "applied");

  const saved = await page.evaluate(() => FMG.Services.Save.prepareMapData());
  await page.goto(`${mapUrl}&seed=654`);
  await waitForMap(page, "654");
  await page.evaluate(data => FMG.Services.Load.uploadMap(new File([data], "population-proposal.map")), saved);
  await waitForMap(page, seed);
  await page.evaluate(burgId => FMG.Controllers.BurgEditor.open(burgId), burgId);
  await expect(editor.locator("#burgName")).toHaveValue(name);
  await expect(population).toHaveValue(String(targetPopulation));
  await expect(allRows).toHaveCount(0);
});
