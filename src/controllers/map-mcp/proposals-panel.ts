import { Catalog, t } from "@/utils/i18n";
import type { ProposalChangeItem, ProposalError, ProposalSkipItem, ProposalView } from "@/utils/map-mcp-protocol";
import type { MapMcpConnection } from "./connection";

type Action = Parameters<MapMcpConnection["act"]>[1];

export function createProposalsPanel(
  connection: MapMcpConnection,
  locateBurg: (id: number) => void,
  onChange: () => void
) {
  const section = document.createElement("section");
  section.id = "mapMcpProposals";
  const heading = document.createElement("h3");
  heading.textContent = t("Change proposals");
  const empty = document.createElement("p");
  empty.textContent = t("No proposals yet.");
  const list = document.createElement("ul");
  Object.assign(list.style, { maxHeight: "min(22em, 45vh)", overflowY: "auto", overflowWrap: "anywhere" });
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");
  section.append(heading, empty, list, feedback);
  let signature = "";

  function render(proposals: ProposalView[]): void {
    section.hidden = !connection.allowsProposals && !proposals.length && !feedback.textContent;
    empty.hidden = proposals.length > 0;
    list.hidden = !proposals.length;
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
        .map(proposal => renderProposal(proposal, locateBurg, act))
    );
  }

  function act(id: string, action: Action): void {
    const result = connection.act(id, action);
    feedback.textContent = "error" in result ? actionError(result.error) : "";
    onChange();
  }

  return { section, render };
}

function renderProposal(
  proposal: ProposalView,
  locateBurg: (id: number) => void,
  act: (id: string, action: Action) => void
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
    ...changes.map(row => renderChangeRow(row, number, locateBurg)),
    ...skipped.map(row => renderSkipRow(row, locateBurg))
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
  return item;
}

function createBurgButton(id: string, label: string, locateBurg: (id: number) => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = "locate";
  button.className = "link";
  button.textContent = `${label} (${id})`;
  const burgId = Number(id.slice(5));
  button.addEventListener("click", () => locateBurg(burgId));
  return button;
}

function renderChangeRow(
  { id, name, field, before, after }: ProposalChangeItem,
  number: Intl.NumberFormat,
  locateBurg: (id: number) => void
): HTMLLIElement {
  const row = document.createElement("li");
  row.dataset.burgId = id;
  row.dataset.changeField = field;
  const target = createBurgButton(id, name, locateBurg);
  const beforeSpan = document.createElement("span");
  beforeSpan.dataset.field = "before";
  const afterSpan = document.createElement("span");
  afterSpan.dataset.field = "after";

  if (field === "population") {
    const formatPeople = (val: number) => t("{{- population}} people", { population: number.format(val) });
    beforeSpan.textContent = formatPeople(Number(before));
    afterSpan.textContent = formatPeople(Number(after));
  } else {
    beforeSpan.textContent = String(before);
    afterSpan.textContent = String(after);
  }
  row.append(target, ": ", beforeSpan, " → ", afterSpan);
  return row;
}

function renderSkipRow({ id, name, reason }: ProposalSkipItem, locateBurg: (id: number) => void): HTMLLIElement {
  const row = document.createElement("li");
  row.dataset.burgId = id;
  const target = createBurgButton(id, name, locateBurg);
  const skipped = document.createElement("span");
  skipped.dataset.skipReason = reason;
  const reasons = {
    locked: t("Locked burg"),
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
  if (error === "LOCKED") return t("A target burg in this proposal is locked.");
  if (error === "FORBIDDEN") return t("Changes are not allowed in this map.");
  return t("Could not perform this proposal action.");
}
