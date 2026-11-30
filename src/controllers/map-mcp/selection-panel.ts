import { t } from "@/utils/i18n";
import { MAX_PROPOSAL_TARGETS } from "@/utils/map-mcp-protocol";
import { findEl } from "@/utils/node-utils";
import type { MapMcpConnection } from "./connection";
import type { SelectionResult } from "./selection";
import { startSelectionRectangle } from "./selection-rectangle";

export function createSelectionPanel(connection: MapMcpConnection, locateBurg: (id: number) => void) {
  const section = document.createElement("section");
  section.id = "mapMcpSelection";
  const count = document.createElement("h3");
  const controls = document.createElement("div");
  Object.assign(controls.style, { display: "flex", flexWrap: "wrap", gap: "0.25em" });
  const add = button("mapMcpAddOpenBurg", t("Add open burg"), () => showResult(connection.addOpenBurg()));
  const rectangle = button("mapMcpSelectRectangle", t("Select by rectangle"), toggleRectangle);
  rectangle.setAttribute("aria-pressed", "false");
  const clear = button("mapMcpClearSelection", t("Clear selection"), () => {
    connection.removeSelectedBurg();
    status.textContent = "";
    render();
    add.focus();
  });
  controls.append(add, rectangle, clear);
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const list = document.createElement("ul");
  list.id = "mapMcpSelectionList";
  Object.assign(list.style, { maxHeight: "min(8em, 20vh)", overflowY: "auto", overflowWrap: "anywhere" });
  section.append(count, controls, status, list);
  const unavailable = t("Burg selection is unavailable.");
  let signature = "";
  let wasEnabled = false;
  let stop: (() => void) | undefined;

  function cancelRectangle(): void {
    if (!stop) return;
    stop();
    stop = undefined;
    rectangle.setAttribute("aria-pressed", "false");
    status.textContent = "";
  }

  function toggleRectangle(): void {
    if (stop) {
      cancelRectangle();
      return;
    }
    const map = findEl<SVGSVGElement>("map");
    const viewbox = findEl<SVGGElement>("viewbox");
    if (!connection.canSelectBurgs || !map || !viewbox || !map.contains(viewbox)) {
      showResult("unavailable");
      return;
    }
    rectangle.setAttribute("aria-pressed", "true");
    status.textContent = t("Rectangle selection active.");
    stop = startSelectionRectangle(map, viewbox, bounds => {
      cancelRectangle();
      if (bounds) showResult(connection.addSelectionRectangle(bounds));
    });
  }

  function showResult(result: SelectionResult): void {
    if (result === "empty") status.textContent = t("No burgs to add to the selection.");
    else if (result === "limit") {
      status.textContent = t("Selection unchanged: at most {{max}} burgs can be selected.", {
        max: MAX_PROPOSAL_TARGETS
      });
    } else if (result === "unavailable") status.textContent = unavailable;
    else status.textContent = "";
    render();
  }

  function render(): void {
    const selected = connection.selectedBurgs.map(({ i, name }) => ({ i, name: name ?? `burg:${i}` }));
    const enabled = connection.canSelectBurgs;
    section.hidden = connection.status !== "paired" && !selected.length;
    if (!enabled) cancelRectangle();
    if (!enabled || !wasEnabled) status.textContent = !enabled && !section.hidden ? unavailable : "";
    wasEnabled = enabled;
    add.disabled = rectangle.disabled = !enabled;
    clear.disabled = !selected.length;
    count.textContent = t("Selected burgs: {{count}} of {{max}}", {
      count: selected.length,
      max: MAX_PROPOSAL_TARGETS
    });
    const next = JSON.stringify(selected);
    if (signature === next) return;
    signature = next;
    list.hidden = !selected.length;
    list.replaceChildren(
      ...selected.map(({ i, name }, index) => {
        const row = document.createElement("li");
        row.dataset.burgId = `burg:${i}`;
        const locate = button("", `${name} (burg:${i})`, () => locateBurg(i));
        locate.dataset.action = "locate";
        locate.className = "link";
        const remove = button("", t("Remove"), () => {
          connection.removeSelectedBurg(i);
          status.textContent = "";
          render();
          const buttons = list.querySelectorAll<HTMLButtonElement>("button[data-action=remove]");
          (buttons[Math.min(index, buttons.length - 1)] ?? add).focus();
        });
        remove.dataset.action = "remove";
        remove.setAttribute("aria-label", t("Remove {{- name}}", { name }));
        row.append(locate, " ", remove);
        return row;
      })
    );
  }

  return { section, render, cancelRectangle };
}

function button(id: string, label: string, action: () => void): HTMLButtonElement {
  const element = document.createElement("button");
  if (id) element.id = id;
  element.type = "button";
  element.textContent = label;
  element.addEventListener("click", action);
  return element;
}
