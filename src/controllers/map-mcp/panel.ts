import { MapEntities } from "@/model/map-entities";
import { Dialog } from "@/ui/dialog/dialog";
import { reveal, revealEntity } from "@/ui/map/reveal";
import { showDataTip } from "@/ui/tooltips";
import { t } from "@/utils/i18n";
import type { ChangeLocation } from "@/utils/map-mcp-protocol";
import { ensureEl, findEl } from "@/utils/node-utils";
import { MapMcpConnection } from "./connection";
import { createProposalsPanel, type LocateTarget } from "./proposals-panel";
import { createSelectionPanel } from "./selection-panel";

const PANEL = "mapMcpPanel";
const SVG_NS = "http://www.w3.org/2000/svg";
const PREVIEW_ID = "mapMcpSpatialPreview";

export interface MapMcpHandle {
  open: () => void;
  setEnabled: (enabled: boolean) => void;
}

const handles = new WeakMap<HTMLElement, MapMcpHandle>();

export function initMapMcp(initOptions?: { adoptCurrentMap?: boolean; open?: boolean }): MapMcpHandle {
  const existingPanel = findEl(PANEL);
  const existingHandle = existingPanel && handles.get(existingPanel);
  if (existingHandle) {
    existingHandle.setEnabled(true);
    if (initOptions?.open) existingHandle.open();
    return existingHandle;
  }

  let enabled = true;
  const title = t("External client (MCP)");
  const toggle = document.createElement("button");
  toggle.id = "mapMcpToggle";
  toggle.type = "button";
  toggle.className = "icon-link";
  toggle.dataset.tip = title;
  toggle.setAttribute("aria-label", title);
  toggle.setAttribute("aria-controls", PANEL);
  toggle.setAttribute("aria-expanded", "false");
  toggle.addEventListener("mouseover", showDataTip);
  ensureEl("sticked").append(toggle);

  const badge = document.createElement("button");
  badge.id = "mapMcpBadge";
  badge.type = "button";
  badge.setAttribute("aria-controls", PANEL);
  badge.setAttribute("aria-expanded", "false");
  badge.addEventListener("mouseover", showDataTip);
  Object.assign(badge.style, { position: "fixed", top: "1em", right: "1em", zIndex: "99" });
  document.body.append(badge);

  const panel = document.createElement("section");
  panel.id = PANEL;
  panel.className = "dialog";
  panel.style.display = "none";
  const warning = document.createElement("p");
  warning.textContent = t(
    "Pairing lets an external client read map structure and propose changes for your confirmation. If that client uses a cloud model, returned map data may be sent to that service."
  );
  const status = document.createElement("p");
  status.setAttribute("role", "status");

  const consent = document.createElement("div");
  const proposalsRow = document.createElement("p");
  const consentLabel = document.createElement("label");
  const allowProposals = document.createElement("input");
  allowProposals.id = "mapMcpAllowProposals";
  allowProposals.type = "checkbox";
  allowProposals.className = "native";
  allowProposals.autocomplete = "off";
  consentLabel.append(allowProposals, " ", t("Allow change proposals. Only you can apply them."));
  proposalsRow.append(consentLabel);

  const notesRow = document.createElement("p");
  const notesLabel = document.createElement("label");
  notesLabel.dataset.tip = t("Entity HTML notes stay hidden until you enable this option.");
  notesLabel.addEventListener("mouseover", showDataTip);
  const allowNotes = document.createElement("input");
  allowNotes.id = "mapMcpAllowNotes";
  allowNotes.type = "checkbox";
  allowNotes.className = "native";
  allowNotes.autocomplete = "off";
  notesLabel.append(allowNotes, " ", t("Allow reading and proposing entity notes."));
  notesRow.append(notesLabel);
  consent.append(proposalsRow, notesRow);

  const form = document.createElement("form");
  const label = document.createElement("label");
  label.htmlFor = "mapMcpCode";
  label.textContent = t("Pairing code");
  const code = document.createElement("input");
  code.id = label.htmlFor;
  code.type = "text";
  code.autocomplete = "off";
  code.spellcheck = false;
  code.required = true;
  code.pattern = "[A-Fa-f0-9]{8}";
  code.maxLength = 8;
  code.size = 10;
  Object.assign(code.style, { textTransform: "uppercase", fontFamily: "monospace" });
  const approve = document.createElement("button");
  approve.type = "submit";
  approve.textContent = t("Approve pairing");
  form.append(label, " ", code, " ", approve);

  const disconnect = document.createElement("button");
  disconnect.id = "mapMcpDisconnect";
  disconnect.type = "button";

  panel.append(warning, status, consent, form, disconnect);
  ensureEl("dialogs").append(panel);

  const messages = {
    unavailable: t("Wait for a map to finish loading or generating."),
    disconnected: t("External client is disconnected."),
    pairing: t("Pairing with the external client..."),
    paired: t("External client is connected in read-only mode."),
    disconnecting: t("Disconnecting from the external client..."),
    failed: t("External client connection failed. Check the pairing code or restart the local bridge.")
  };
  const proposalConnection = t("External client can submit change proposals for your review.");
  const connection = new MapMcpConnection(window, render, initOptions?.adoptCurrentMap === true);

  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  function clearSpatialPreview(): void {
    if (previewTimer) {
      clearTimeout(previewTimer);
      previewTimer = undefined;
    }
    findEl(PREVIEW_ID)?.remove();
  }
  window.addEventListener("map:changing", clearSpatialPreview);
  window.addEventListener("map:generated", clearSpatialPreview);

  function showSpatialPreview(location: ChangeLocation): void {
    const debug = findEl("debug");
    if (!debug) return;
    const group = document.createElementNS(SVG_NS, "g");
    group.id = PREVIEW_ID;
    group.setAttribute("pointer-events", "none");
    if (location.fromX !== undefined && location.fromY !== undefined) {
      const line = document.createElementNS(SVG_NS, "line");
      line.setAttribute("x1", String(location.fromX));
      line.setAttribute("y1", String(location.fromY));
      line.setAttribute("x2", String(location.x));
      line.setAttribute("y2", String(location.y));
      line.setAttribute("stroke", "#1478c4");
      line.setAttribute("stroke-width", "2");
      line.setAttribute("stroke-dasharray", "4 3");
      line.setAttribute("vector-effect", "non-scaling-stroke");
      const origin = document.createElementNS(SVG_NS, "circle");
      origin.setAttribute("cx", String(location.fromX));
      origin.setAttribute("cy", String(location.fromY));
      origin.setAttribute("r", "3");
      origin.setAttribute("fill", "none");
      origin.setAttribute("stroke", "#666");
      origin.setAttribute("stroke-width", "1.5");
      origin.setAttribute("vector-effect", "non-scaling-stroke");
      group.append(line, origin);
    }
    const dest = document.createElementNS(SVG_NS, "circle");
    dest.setAttribute("cx", String(location.x));
    dest.setAttribute("cy", String(location.y));
    dest.setAttribute("r", "4");
    dest.setAttribute("fill", "#d0240f33");
    dest.setAttribute("stroke", "#d0240f");
    dest.setAttribute("stroke-width", "2");
    dest.setAttribute("vector-effect", "non-scaling-stroke");
    group.append(dest);
    debug.append(group);
    previewTimer = setTimeout(clearSpatialPreview, 5_000);
  }

  function locateTarget({ id, location }: LocateTarget): void {
    clearSpatialPreview();
    if (!findEl("map") || !findEl("viewbox")) return;
    const cover = panel.closest<HTMLElement>(".dialog-window")?.getBoundingClientRect();
    if (location?.fromX !== undefined && location.fromY !== undefined) {
      reveal(
        [
          [location.fromX, location.fromY],
          [location.x, location.y]
        ],
        { layers: ["burgIcons", "labels", "markers"], maxScale: 8, element: () => null, cover }
      );
      showSpatialPreview(location);
      return;
    }
    const ref = MapEntities.parseKey(id);
    if (ref && MapEntities.get(ref)) {
      revealEntity(ref, cover);
      return;
    }
    if (location) {
      reveal([[location.x, location.y]], {
        layers: ["burgIcons", "labels", "markers"],
        maxScale: 8,
        element: () => null,
        cover
      });
      showSpatialPreview(location);
    }
  }

  function locateBurg(id: number): void {
    if (!Number.isSafeInteger(id) || id <= 0) return;
    locateTarget({ id: `burg:${id}` });
  }

  const selectionPanel = createSelectionPanel(connection, locateBurg);
  const proposalsPanel = createProposalsPanel(connection, locateTarget, render);
  panel.append(selectionPanel.section, proposalsPanel.section);
  render();

  toggle.addEventListener("click", () => {
    if (Dialog.isOpen(PANEL)) Dialog.close(PANEL);
    else openPanel();
  });
  badge.addEventListener("click", openPanel);
  allowProposals.addEventListener("change", () => {
    if (connection.status !== "paired") return;
    const requested = allowProposals.checked;
    allowProposals.disabled = true;
    void connection.setAllowProposals(requested).then(ok => {
      allowProposals.disabled = false;
      if (!ok) allowProposals.checked = connection.allowsProposals;
      render();
    });
  });
  allowNotes.addEventListener("change", () => {
    if (connection.status !== "paired") return;
    const requested = allowNotes.checked;
    allowNotes.disabled = true;
    void connection.setAllowNotes(requested).then(ok => {
      allowNotes.disabled = false;
      if (!ok) allowNotes.checked = connection.allowsNotes;
      render();
    });
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    void connection.pair(code.value, allowProposals.checked, allowNotes.checked);
    code.value = "";
  });
  disconnect.addEventListener("click", () => {
    allowProposals.checked = false;
    allowNotes.checked = false;
    connection.disconnect();
  });

  function openPanel(): void {
    Dialog.open(PANEL, {
      title,
      width: "26em",
      persistent: true,
      rememberPosition: false,
      onClose: () => {
        code.value = "";
        clearSpatialPreview();
        selectionPanel.cancelRectangle();
        setExpanded(false);
      }
    });
    const frame = panel.closest<HTMLElement>(".dialog-window");
    if (frame) {
      frame.classList.remove("dialog-minimized");
      frame.addEventListener("keydown", keepTabInDialog);
      frame.addEventListener("keyup", keepTabInDialog);
      frame.focus();
    }
    setExpanded(true);
    render();
  }

  function setExpanded(expanded: boolean): void {
    for (const opener of [toggle, badge]) opener.setAttribute("aria-expanded", String(expanded));
  }

  function render(): void {
    const list = connection.proposals;
    const state = connection.status;
    const proposalsAllowed = connection.allowsProposals;
    const notesAllowed = connection.allowsNotes;
    status.textContent = state !== "paired" ? messages[state] : proposalsAllowed ? proposalConnection : messages.paired;

    const canPair = state === "disconnected" || state === "failed";
    form.hidden = !canPair;
    consent.hidden = !canPair && state !== "paired";
    if (state === "paired") {
      if (!allowProposals.disabled) allowProposals.checked = proposalsAllowed;
      if (!allowNotes.disabled) allowNotes.checked = notesAllowed;
    } else if (!canPair) {
      code.value = "";
      allowProposals.checked = false;
      allowNotes.checked = false;
    }

    disconnect.hidden = state !== "paired" && state !== "pairing";
    disconnect.textContent = state === "pairing" ? t("Cancel") : t("Disconnect");

    const count = list.filter(proposal => proposal.status === "pending").length;
    toggle.hidden = !enabled;
    badge.hidden = !enabled || (state !== "paired" && !list.length && !connection.selectedBurgs.length);
    badge.textContent = count ? `MCP (${count})` : "MCP";
    const badgeLabel = count ? t("Pending proposals: {{count}}", { count }) : title;
    badge.dataset.tip = badgeLabel;
    badge.setAttribute("aria-label", badgeLabel);
    toggle.setAttribute("aria-label", count ? `${title}: ${badgeLabel}` : title);

    selectionPanel.render();
    proposalsPanel.render(list);
  }

  const handle: MapMcpHandle = {
    open: openPanel,
    setEnabled(next: boolean) {
      enabled = next;
      if (!enabled) {
        allowProposals.checked = false;
        allowNotes.checked = false;
        connection.disconnect();
        clearSpatialPreview();
        if (Dialog.isOpen(PANEL)) Dialog.close(PANEL);
      }
      render();
    }
  };
  handles.set(panel, handle);
  if (initOptions?.open) openPanel();
  return handle;
}

function keepTabInDialog(event: KeyboardEvent): void {
  if (event.key === "Tab") event.stopPropagation();
}
