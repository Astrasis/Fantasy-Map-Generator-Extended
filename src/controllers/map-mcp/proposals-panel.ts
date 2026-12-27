import { Catalog, t } from "@/utils/i18n";
import {
  type ChangeLocation,
  type ProposalChangeItem,
  type ProposalError,
  type ProposalSkipItem,
  type ProposalView,
  safeSlice
} from "@/utils/map-mcp-protocol";
import type { MapMcpConnection } from "./connection";

type Action = Parameters<MapMcpConnection["act"]>[1];
export type LocateTarget = { id: string; location?: ChangeLocation };

export function createProposalsPanel(
  connection: MapMcpConnection,
  locateTarget: (target: LocateTarget) => void,
  onChange: () => void
) {
  const section = document.createElement("section");
  section.id = "mapMcpProposals";
  const headerBar = document.createElement("div");
  Object.assign(headerBar.style, {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "0.5em"
  });
  const heading = document.createElement("h3");
  heading.textContent = t("Change proposals");
  const clearFinished = document.createElement("button");
  clearFinished.id = "mapMcpClearFinished";
  clearFinished.type = "button";
  clearFinished.textContent = t("Clear finished");
  clearFinished.hidden = true;
  clearFinished.addEventListener("click", () => {
    if (connection.clearFinishedProposals() > 0) {
      feedback.textContent = "";
      onChange();
    }
  });
  headerBar.append(heading, clearFinished);

  const empty = document.createElement("p");
  empty.textContent = t("No proposals yet.");
  const list = document.createElement("ul");
  Object.assign(list.style, { maxHeight: "min(22em, 45vh)", overflowY: "auto", overflowWrap: "anywhere" });
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");
  section.append(headerBar, empty, list, feedback);
  let signature = "";

  function render(proposals: ProposalView[]): void {
    section.hidden = !connection.allowsProposals && !proposals.length && !feedback.textContent;
    empty.hidden = proposals.length > 0;
    list.hidden = !proposals.length;
    clearFinished.hidden = !proposals.some(
      proposal => proposal.status === "stale" || proposal.status === "discarded" || proposal.status === "unchanged"
    );
    if (!proposals.length && !connection.allowsProposals) feedback.textContent = "";
    feedback.hidden = !feedback.textContent;

    const next = JSON.stringify(proposals);
    if (signature === next) return;
    signature = next;
    list.replaceChildren(
      ...proposals
        .slice()
        .reverse()
        .sort((a, b) => Number(b.status === "pending") - Number(a.status === "pending"))
        .map(proposal => renderProposal(proposal, locateTarget, act, dismiss))
    );
  }

  function act(id: string, action: Action): void {
    const result = connection.act(id, action);
    feedback.textContent = "error" in result ? actionError(result.error) : "";
    onChange();
  }

  function dismiss(id: string): void {
    if (connection.dismissProposal(id)) {
      feedback.textContent = "";
      onChange();
    }
  }

  return { section, render };
}

function renderProposal(
  proposal: ProposalView,
  locateTarget: (target: LocateTarget) => void,
  act: (id: string, action: Action) => void,
  dismiss: (id: string) => void
): HTMLLIElement {
  const { proposalId, summary, status, changes, skipped } = proposal;
  const item = document.createElement("li");
  item.dataset.proposalId = proposalId;
  item.dataset.status = status;

  const header = document.createElement("div");
  const title = document.createElement("strong");
  title.textContent = summary;
  const states = {
    pending: t("Pending review"),
    applied: t("Applied"),
    discarded: t("Discarded"),
    stale: t("No longer valid"),
    undone: t("Undone"),
    unchanged: t("No changes")
  };
  header.append(title, " — ", states[status]);

  const totals = document.createElement("div");
  totals.textContent = t("Changes: {{changed}} · Skipped: {{skipped}}", {
    changed: changes.length,
    skipped: skipped.length
  });

  const details = document.createElement("ul");
  const number = new Intl.NumberFormat(Catalog.language);
  details.append(
    ...changes.map(row => renderChangeRow(row, number, locateTarget)),
    ...skipped.map(row => renderSkipRow(row, locateTarget))
  );
  item.append(header, totals, details);

  const labels = { apply: t("Apply"), discard: t("Discard"), undo: t("Undo"), redo: t("Redo") };
  const actions: Action[] =
    status === "pending" ? ["apply", "discard"] : status === "applied" ? ["undo"] : status === "undone" ? ["redo"] : [];
  for (const action of actions) {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.action = action;
    button.textContent = labels[action];
    button.addEventListener("click", () => act(proposalId, action));
    item.append(button, " ");
  }
  if (status === "stale" || status === "discarded" || status === "unchanged" || status === "undone") {
    const remove = document.createElement("button");
    remove.type = "button";
    remove.dataset.action = "dismiss";
    remove.textContent = t("Remove");
    remove.addEventListener("click", () => dismiss(proposalId));
    item.append(remove, " ");
  }
  return item;
}

function createTargetNode(
  id: string,
  label: string,
  location: ChangeLocation | undefined,
  locateTarget: (target: LocateTarget) => void
): HTMLElement {
  if (id === "lore") {
    const span = document.createElement("span");
    span.textContent = t("Lore");
    return span;
  }
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = "locate";
  button.className = "link";
  button.textContent = `${label} (${id})`;
  button.addEventListener("click", () => locateTarget({ id, location }));
  return button;
}

function truncatePreview(text: string, limit = 80): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${safeSlice(flat, limit)}…` : flat;
}

function renderChangeRow(
  { id, name, field, before, after, location }: ProposalChangeItem,
  number: Intl.NumberFormat,
  locateTarget: (target: LocateTarget) => void
): HTMLLIElement {
  const row = document.createElement("li");
  row.dataset.entityId = id;
  if (id.startsWith("burg:")) row.dataset.burgId = id;
  row.dataset.changeField = field;
  const target = createTargetNode(id, name, location, locateTarget);
  const beforeSpan = document.createElement("span");
  beforeSpan.dataset.field = "before";
  const afterSpan = document.createElement("span");
  afterSpan.dataset.field = "after";

  if (field === "population") {
    const formatPeople = (val: number) => t("{{- population}} people", { population: number.format(val) });
    beforeSpan.textContent = formatPeople(Number(before));
    afterSpan.textContent = formatPeople(Number(after));
    row.append(target, ": ", beforeSpan, " → ", afterSpan);
    return row;
  }
  if (field === "name") {
    beforeSpan.textContent = String(before);
    afterSpan.textContent = String(after);
    row.append(target, ": ", beforeSpan, " → ", afterSpan);
    return row;
  }
  if (field === "burg" || field === "marker") {
    const isAdd = before === "";
    const verb =
      field === "burg" ? (isAdd ? t("Add burg") : t("Remove burg")) : isAdd ? t("Place marker") : t("Remove marker");
    beforeSpan.textContent = String(before);
    afterSpan.textContent = String(after);
    row.append(verb, " ", target, ": ", isAdd ? afterSpan : beforeSpan);
    return row;
  }

  const fieldLabels: Record<string, string> = {
    location: t("Location"),
    port: t("Port"),
    capital: t("Capital"),
    group: t("Group"),
    type: t("Type"),
    culture: t("Culture"),
    buildings: t("Buildings"),
    note: t("Note"),
    lore_name: t("Map name"),
    lore_year: t("Year"),
    lore_era: t("Era"),
    lore_description: t("Description")
  };
  const label = fieldLabels[field] ?? field;
  if (field === "port" || field === "capital") {
    beforeSpan.textContent = before ? t("Yes") : t("No");
    afterSpan.textContent = after ? t("Yes") : t("No");
  } else if (field === "note" || field === "lore_description") {
    beforeSpan.textContent = truncatePreview(String(before)) || "—";
    afterSpan.textContent = truncatePreview(String(after)) || "—";
  } else {
    beforeSpan.textContent = String(before);
    afterSpan.textContent = String(after);
  }
  row.append(target, ` [${label}]: `, beforeSpan, " → ", afterSpan);
  return row;
}

function renderSkipRow(
  { id, name, reason }: ProposalSkipItem,
  locateTarget: (target: LocateTarget) => void
): HTMLLIElement {
  const row = document.createElement("li");
  row.dataset.entityId = id;
  if (id.startsWith("burg:")) row.dataset.burgId = id;
  const target = createTargetNode(id, name, undefined, locateTarget);
  const skipped = document.createElement("span");
  skipped.dataset.skipReason = reason;
  const reasons = {
    locked: t("Locked entity"),
    manual: t("Manually named"),
    unknown: t("Unknown name origin"),
    label: t("Custom label"),
    exhausted: t("Lexicon exhausted"),
    unchanged: t("No change")
  };
  skipped.textContent = t("Skipped: {{- reason}}", { reason: reasons[reason] });
  row.append(target, " · ", skipped);
  return row;
}

function actionError(error: ProposalError): string {
  if (error === "MAP_BUSY") return t("The map is busy. Try again after the current edit or load finishes.");
  if (error === "STALE_PROPOSAL") return t("This proposal no longer matches the map.");
  if (error === "LOCKED") return t("A target entity in this proposal is locked.");
  if (error === "FORBIDDEN") return t("Changes are not allowed in this map.");
  return t("Could not perform this proposal action.");
}
