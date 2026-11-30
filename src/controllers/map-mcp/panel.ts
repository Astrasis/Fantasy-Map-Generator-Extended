import { Dialog } from "@/ui/dialog/dialog";
import { revealEntity } from "@/ui/map/reveal";
import { showDataTip } from "@/ui/tooltips";
import { t } from "@/utils/i18n";
import { ensureEl, findEl } from "@/utils/node-utils";
import { MapMcpConnection } from "./connection";
import { createProposalsPanel } from "./proposals-panel";
import { createSelectionPanel } from "./selection-panel";

const PANEL = "mapMcpPanel";

export function initMapMcp(): void {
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

  const consent = document.createElement("p");
  const consentLabel = document.createElement("label");
  const allowProposals = document.createElement("input");
  allowProposals.id = "mapMcpAllowProposals";
  allowProposals.type = "checkbox";
  allowProposals.className = "native";
  allowProposals.autocomplete = "off";
  consentLabel.append(allowProposals, " ", t("Allow change proposals. Only you can apply them."));
  consent.append(consentLabel);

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
  const connection = new MapMcpConnection(window, render);

  function locateBurg(id: number): void {
    if (!Number.isSafeInteger(id) || id <= 0 || !findEl("map") || !findEl("viewbox")) return;
    const cover = panel.closest<HTMLElement>(".dialog-window")?.getBoundingClientRect();
    revealEntity({ type: "burg", id }, cover);
  }

  const selectionPanel = createSelectionPanel(connection, locateBurg);
  const proposalsPanel = createProposalsPanel(connection, locateBurg, render);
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
  form.addEventListener("submit", event => {
    event.preventDefault();
    const consented = allowProposals.checked;
    void connection.pair(code.value, consented);
    code.value = "";
  });
  disconnect.addEventListener("click", () => {
    allowProposals.checked = false;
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
    status.textContent = state !== "paired" ? messages[state] : proposalsAllowed ? proposalConnection : messages.paired;

    const canPair = state === "disconnected" || state === "failed";
    form.hidden = !canPair;
    consent.hidden = !canPair && state !== "paired";
    if (state === "paired" && !allowProposals.disabled) {
      allowProposals.checked = proposalsAllowed;
    } else if (!canPair) {
      code.value = "";
      allowProposals.checked = false;
    }

    disconnect.hidden = state !== "paired" && state !== "pairing";
    disconnect.textContent = state === "pairing" ? t("Cancel") : t("Disconnect");

    const count = list.filter(proposal => proposal.status === "pending").length;
    badge.hidden = state !== "paired" && !list.length && !connection.selectedBurgs.length;
    badge.textContent = count ? `MCP (${count})` : "MCP";
    const badgeLabel = count ? t("Pending proposals: {{count}}", { count }) : title;
    badge.dataset.tip = badgeLabel;
    badge.setAttribute("aria-label", badgeLabel);
    toggle.setAttribute("aria-label", count ? `${title}: ${badgeLabel}` : title);

    selectionPanel.render();
    proposalsPanel.render(list);
  }
}

function keepTabInDialog(event: KeyboardEvent): void {
  if (event.key === "Tab") event.stopPropagation();
}
