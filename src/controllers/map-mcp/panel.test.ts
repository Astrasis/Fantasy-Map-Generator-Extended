// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { markGeneratedBurgName } from "@/model/political/burg-name-origin";
import { Dialog } from "@/ui/dialog/dialog";
import * as revealModule from "@/ui/map/reveal";
import { initMapMcp } from "./panel";

vi.mock("@/controllers", () => ({ Controllers: {} }));
vi.mock("@/ui/dialog/dialog-helpers", () => ({ refreshEditors: vi.fn() }));
vi.mock("@/ui/map/zoom", () => ({ invokeActiveZooming: vi.fn(), resetZoom: vi.fn() }));

const xssName = '<img src=x onerror="alert(1)">';
const fetchPage = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
const get = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const event = (type: string) => window.dispatchEvent(new Event(type));
const body = (index: number) => JSON.parse(String(fetchPage.mock.calls[index][1].body));

function pendingResponse() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  document.body.innerHTML = '<svg id="map"><g id="viewbox"></g></svg><div id="sticked"></div><div id="dialogs"></div>';
  fetchPage.mockReset();
  vi.stubGlobal("fetch", fetchPage);
  vi.stubGlobal("options", structuredClone(options));
  const b1 = { i: 1, name: xssName, population: 1.2, removed: false, x: 50, y: 60, cell: 1 };
  markGeneratedBurgName(b1);
  vi.stubGlobal("pack", {
    cells: {
      i: [0, 1],
      p: [
        [0, 0],
        [50, 60]
      ],
      burg: [0, 1]
    },
    burgs: [0, b1]
  });
  options.map.lore.name = "Panel World";
  options.map.units.population = { scale: 1000, urbanization: { rate: 1, density: 10 } };
});

afterEach(() => {
  Dialog.destroy("burgEditor");
  Dialog.destroy("mapMcpPanel");
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it("renders unified proposals safely, locates burgs on click, and keeps pending proposals applicable after disconnect", async () => {
  const revealSpy = vi.spyOn(revealModule, "revealEntity").mockReturnValue(true);
  let poll = pendingResponse();
  fetchPage
    .mockResolvedValueOnce(Response.json({ token: "page-token", sessionId: "session-id", allowProposals: true }))
    .mockReturnValueOnce(poll.promise);

  initMapMcp();
  event("map:changing");
  event("map:generated");
  event("map:change-ended");

  get("#mapMcpToggle").click();
  get<HTMLInputElement>("#mapMcpAllowProposals").click();
  get<HTMLInputElement>("#mapMcpCode").value = "abcdef12";
  get<HTMLFormElement>("#mapMcpPanel form").requestSubmit();
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(2));
  expect(body(0)).toEqual({ code: "ABCDEF12", allowProposals: true });

  // Send a combined rename + population proposal:
  const nextPoll = pendingResponse();
  fetchPage.mockResolvedValueOnce(Response.json({})).mockReturnValueOnce(nextPoll.promise);
  poll.resolve(
    Response.json({
      requestId: "poll-1",
      command: {
        kind: "propose",
        requestId: "req-1",
        summary: "Upgrade capital",
        operations: [
          { kind: "rename_burg", id: "burg:1", name: "云梦城" },
          { kind: "set_burg_population", id: "burg:1", people: 5000 }
        ]
      }
    })
  );
  poll = nextPoll;
  await vi.waitFor(() => expect(fetchPage).toHaveBeenCalledTimes(4));

  expect(get("#mapMcpBadge").textContent).toBe("MCP (1)");
  const card = () => get('[data-proposal-id="proposal-1"]');
  expect(card().dataset.status).toBe("pending");
  // Ensure XSS string is rendered as text, never parsed into an <img> element:
  expect(card().querySelector("img")).toBeNull();
  expect(card().textContent).toContain(xssName);
  expect(card().textContent).toContain("云梦城");
  expect(card().textContent).toContain("5,000");

  // Clicking the burg button locates it on the map via revealEntity:
  card().querySelector<HTMLButtonElement>('button[data-action="locate"]')!.click();
  expect(revealSpy).toHaveBeenCalledWith({ type: "burg", id: 1 }, expect.anything());

  // Disconnect external client while proposal is still pending:
  fetchPage.mockResolvedValueOnce(Response.json({}));
  get("#mapMcpDisconnect").click();
  poll.resolve(Response.json({}));
  await vi.waitFor(() => expect(get<HTMLInputElement>("#mapMcpCode").form?.hidden).toBe(false));

  // Proposal MUST remain pending and applicable by the user even after disconnect!
  expect(card().dataset.status).toBe("pending");
  card().querySelector<HTMLButtonElement>('button[data-action="apply"]')!.click();
  expect(card().dataset.status).toBe("applied");
  expect(pack.burgs[1].name).toBe("云梦城");
  expect(pack.burgs[1].population).toBe(5);

  // Undo and Redo also continue working locally:
  card().querySelector<HTMLButtonElement>('button[data-action="undo"]')!.click();
  expect(card().dataset.status).toBe("undone");
  expect(pack.burgs[1].name).toBe(xssName);
});
