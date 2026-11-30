import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import type { FMGApi } from "@/app/fmg";
import { approvePairing, connectMapHost, openBurg, openMcpPanel, waitForMap } from "./map-mcp-browser";

declare const FMG: FMGApi;

test("only the approved map shares data; reload, revoke, regenerate and close invalidate its session", async ({
  page: a,
  context
}) => {
  const { mapUrl, agent } = await connectMapHost();
  const b = await context.newPage();
  const name = "Twin Atlas";
  await context.addInitScript(() => localStorage.setItem("version", "99.0.0"));
  await a.goto(`${mapUrl}&seed=321`);
  await waitForMap(a, "321");
  await b.goto(`${mapUrl}&seed=654`);
  await waitForMap(b, "654");

  const pending = await agent("context");
  expect(pending.status).toBe(409);
  expect(pending.data.error).toBe("NOT_PAIRED");
  const code = pending.data.pairingCode;
  assert.ok(typeof code === "string" && /^[A-F0-9]{8}$/.test(code), "Missing or invalid pairing code");
  await expect(await approvePairing(a, code)).toHaveText("External client is connected in read-only mode.");
  await expect(await approvePairing(b, code)).toContainText("External client connection failed.");

  const editorA = await openBurg(a, 0, name);
  const editorB = await openBurg(b, 1, name);
  expect(await a.evaluate(() => FMG.options.map.lore.name)).toBe(name);
  expect(await b.evaluate(() => FMG.options.map.lore.name)).toBe(name);
  const id = await editorA.getAttribute("data-entity");
  expect(await editorB.getAttribute("data-entity")).not.toBe(id);
  const burgName = await editorA.locator("#burgName").inputValue();
  const population = await editorA
    .locator("#burgPopulation")
    .evaluate(input => (input as HTMLInputElement).valueAsNumber);

  const approved = await agent("context");
  expect(approved.status).toBe(200);
  expect(approved.data.mapName).toBe(name);
  expect(approved.data.busy).toBe(false);
  expect(approved.data.activeBurg).toMatchObject({ id, name: burgName, population });
  const sessionId = approved.data.sessionId;
  assert.ok(typeof sessionId === "string" && sessionId.length > 0, "Missing agent session ID");

  const query = await agent("query", { sessionId, scope: "selection" });
  expect(query.status).toBe(200);
  expect(query.data.burgs).toEqual([expect.objectContaining({ id, name: burgName, population })]);

  async function expectInvalid(oldId: string) {
    await expect
      .poll(
        async () => {
          const result = await agent("query", { sessionId: oldId });
          expect(result.data).not.toHaveProperty("burgs");
          return [result.status, result.data.error];
        },
        { timeout: 10_000 }
      )
      .toEqual([403, "INVALID_SESSION"]);
  }
  async function pairAgain() {
    const pending = await agent("context");
    assert.equal(pending.status, 409);
    assert.ok(typeof pending.data.pairingCode === "string");
    await expect(await approvePairing(a, pending.data.pairingCode)).toHaveText(
      "External client is connected in read-only mode."
    );
    const approved = await agent("context");
    assert.equal(approved.status, 200);
    assert.ok(typeof approved.data.sessionId === "string");
    return approved.data.sessionId;
  }

  await a.bringToFront();
  await a.reload({ waitUntil: "domcontentloaded" });
  await expectInvalid(sessionId);
  await waitForMap(a, "321");
  const panel = await openMcpPanel(a);
  await expect(panel.locator('> p[role="status"]')).toHaveText("External client is disconnected.");

  const revoked = await pairAgain();
  await panel.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(panel.locator('> p[role="status"]')).toHaveText("External client is disconnected.");
  await expectInvalid(revoked);

  const replaced = await pairAgain();
  await a.evaluate(() => FMG.regenerateMap({ seed: "655" }));
  await waitForMap(a, "655");
  await expectInvalid(replaced);

  const closed = await pairAgain();
  await a.close();
  await expectInvalid(closed);
});
