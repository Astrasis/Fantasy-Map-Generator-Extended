import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import type { FMGApi } from "@/app/fmg";
import { approvePairing, connectMapHost, openMcpPanel, waitForMap } from "./map-mcp-browser";

declare const FMG: FMGApi;

const seed = "321";

test("supports M3-A multi-entity/lore/opt-in notes and M3-B port candidates, spatial move/add, preview, and cleanup", async ({
  page,
  context
}) => {
  const { mapUrl, agent } = await connectMapHost();
  await context.addInitScript(() => localStorage.setItem("version", "99.0.0"));
  await page.goto(`${mapUrl}&seed=${seed}`);
  await waitForMap(page, seed);

  const panel = await openMcpPanel(page);
  const allowProposals = panel.locator("#mapMcpAllowProposals");
  const allowNotes = panel.locator("#mapMcpAllowNotes");

  const pending = await agent("context");
  expect(pending.status).toBe(409);
  const code = String(pending.data.pairingCode);
  await allowProposals.check();
  await expect(await approvePairing(page, code)).toHaveText(
    "External client can submit change proposals for your review."
  );

  const paired = await agent("context");
  expect(paired.status).toBe(200);
  const sessionId = String(paired.data.sessionId);
  expect(paired.data.capabilities).toEqual(["read", "propose"]);

  // Notes are gated behind opt-in allowNotes:
  const deniedNotes = await agent("query", { sessionId, scope: "notes" });
  expect([deniedNotes.status, deniedNotes.data.error]).toEqual([403, "FORBIDDEN"]);
  const deniedNoteWrite = await agent("propose", {
    sessionId,
    requestId: randomUUID(),
    operations: [{ kind: "set_note", id: "burg:1", html: "<p>Blocked</p>" }]
  });
  expect([deniedNoteWrite.status, deniedNoteWrite.data.error]).toEqual([403, "FORBIDDEN"]);

  // Enable notes live without disconnecting:
  await allowNotes.check();
  await expect
    .poll(async () => (await agent("context")).data.capabilities, { timeout: 10_000 })
    .toEqual(["read", "propose", "notes"]);

  // Find a non-capital, non-province-capital inland burg via map_query:
  const burgsQuery = await agent("query", { sessionId, scope: "burgs", limit: 100 });
  expect(burgsQuery.status).toBe(200);
  const burgs = burgsQuery.data.burgs as {
    id: string;
    capital: boolean;
    provinceCapital?: boolean;
    port: boolean;
    locked: boolean;
  }[];
  const inland = burgs.find(b => !b.locked && !b.capital && !b.provinceCapital && !b.port);
  assert.ok(inland, "Seeded map needs at least one inland ordinary burg");

  const portSearch = await agent("query", {
    sessionId,
    scope: "cells",
    nearBurgId: inland.id,
    portOnly: true,
    freeOfBurg: true,
    movableOnly: true,
    limit: 5
  });
  expect(portSearch.status).toBe(200);
  const cells = portSearch.data.cells as { cell: number; portWaterId: string | null; canMoveHere?: boolean }[];
  assert.ok(cells.length >= 2, "Expected at least two movable port candidate cells");
  const [moveTarget, addTarget] = cells;
  expect(moveTarget.canMoveHere).toBe(true);
  expect(moveTarget.portWaterId).toMatch(/^feature:\d+$/);

  const statesQuery = await agent("query", { sessionId, scope: "states", limit: 2 });
  const riversQuery = await agent("query", { sessionId, scope: "rivers", limit: 2 });
  const stateId = (statesQuery.data.states as { id: string }[])[0].id;
  const riverId = (riversQuery.data.rivers as { id: string }[])[0].id;

  const proposed = await agent("propose", {
    sessionId,
    requestId: randomUUID(),
    summary: "M3 spatial & worldbuilding batch",
    operations: [
      { kind: "move_burg", id: inland.id, cell: moveTarget.cell, setPort: true },
      { kind: "add_burg", cell: addTarget.cell, name: "望海港", people: 5000, port: true },
      { kind: "rename_entities_by_style", entityType: "state", lexiconId: "zh.classical.state", ids: [stateId] },
      { kind: "rename_entities_by_style", entityType: "river", lexiconId: "zh.jiangnan.river", ids: [riverId] },
      { kind: "set_lore", name: "东海舆图", year: 1512, era: "海晏纪", eraShort: "海晏" },
      {
        kind: "place_marker",
        cell: addTarget.cell,
        type: "lighthouse",
        name: "望海灯塔",
        note: "<p>守望海疆</p>",
        icon: "🗼"
      },
      { kind: "set_note", id: inland.id, html: "<p>迁港新城</p>" }
    ]
  });
  expect(proposed.status).toBe(200);
  expect(proposed.data.status).toBe("pending");
  const proposalId = String(proposed.data.proposalId);
  const row = panel.locator(`[data-proposal-id="${proposalId}"]`);
  await expect(row).toBeVisible();

  // Clicking the location change previews the move vector on #debug:
  await row.locator('[data-change-field="location"] [data-action="locate"]').click();
  await expect(page.locator("#mapMcpSpatialPreview line")).toHaveCount(1);

  await row.locator('[data-action="apply"]').click();
  await expect(row).toHaveAttribute("data-status", "applied");

  const notes = await agent("query", { sessionId, scope: "notes", query: "迁港新城" });
  expect(notes.status).toBe(200);
  expect((notes.data.notes as { id: string }[]).some(n => n.id === inland.id)).toBe(true);

  const liveState = await page.evaluate(
    ({ burgId }) => ({
      loreName: FMG.options.map.lore.name,
      port: FMG.pack.burgs[burgId].port,
      added: FMG.pack.burgs.some(b => b?.name === "望海港" && !b.removed),
      marker: FMG.pack.markers.some(m => m.name === "望海灯塔")
    }),
    { burgId: Number(inland.id.slice(5)) }
  );
  expect(liveState).toEqual({ loreName: "东海舆图", port: expect.any(Number), added: true, marker: true });
  expect(liveState.port).toBeGreaterThan(0);

  // Create and discard a second proposal, then clear finished proposals cleanly:
  const extra = await agent("propose", {
    sessionId,
    requestId: randomUUID(),
    operations: [{ kind: "set_lore", year: 1600 }]
  });
  const extraRow = panel.locator(`[data-proposal-id="${String(extra.data.proposalId)}"]`);
  await extraRow.locator('[data-action="discard"]').click();
  await expect(extraRow).toHaveAttribute("data-status", "discarded");
  await panel.locator("#mapMcpClearFinished").click();
  await expect(extraRow).toHaveCount(0);
  await expect(row).toHaveCount(1);
});
