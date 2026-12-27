import { Options } from "@/model/options/options-model";
import { Names } from "@/model/society/names-generator";
import { TextResourceDraft } from "@/model/text-resources/draft";
import { MapText as LiveText, TextResourceManager } from "@/model/text-resources/resources";
import {
  ENTITY_TYPES,
  type Lexicon,
  lexiconSchema,
  type NameEntity,
  type NamingRule,
  parseResourcePack,
  RESOURCE_PACK_BYTE_LIMIT,
  type ResourcePack,
  resourcePackBytes,
  resourcePackSchema,
  serializeResourcePack
} from "@/model/text-resources/schema";
import { Layers } from "@/renderers/layers";
import { TextLibrary } from "@/services/text-resource-library";
import { Dialog } from "@/ui/dialog/dialog";
import { readWeightedEntries, WeightedTextError, writeWeightedEntries } from "@/ui/weighted-text";
import { downloadFile } from "@/utils/file-utils";
import { t } from "@/utils/i18n";
import { ensureEl } from "@/utils/node-utils";
import { escapeHtml } from "@/utils/string-utils";

const ID = "textResourcesEditor";
let selected = "builtin.zh-CN";
let error: HTMLElement;
let body: HTMLElement;
let status: HTMLElement;
let draft: TextResourceDraft;
let MapText: TextResourceManager;
let mapIdentity: object;
let epoch = 0;
interface EditorSession {
  map: object;
  draft: TextResourceDraft;
  epoch: number;
}
const captureSession = (): EditorSession => ({ map: mapIdentity, draft, epoch });
const isCurrent = (session: EditorSession): boolean =>
  session.map === options.map && session.map === mapIdentity && session.draft === draft && session.epoch === epoch;
let rawDirty = false;
let redoButton: HTMLButtonElement;
const raw = new Map<string, { value: string; checked: boolean }>();
const pending = new Map<string, () => void>();
const extraRows = new Map<string, { pools: number; strategies: number }>();
const expanded = new Map<string, boolean>();
const scrollPositions = new Map<string, number>();

function clearForms(): void {
  raw.clear();
  pending.clear();
  extraRows.clear();
  rawDirty = false;
}
function livePack(id: string): ResourcePack {
  return MapText.packs().find(pack => pack.id === id)!;
}
function updateStatus(): void {
  if (!status) return;
  status.textContent =
    rawDirty || draft.dirty
      ? t("Unapplied changes")
      : TextLibrary.isSaved(draft.value)
        ? t("Saved in this browser")
        : t("Applied to map; not saved in this browser");
  if (TextLibrary.error) status.textContent += `: ${resourceError(TextLibrary.error)}`;
}
function rememberControl(
  element: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement,
  parent: HTMLElement,
  label: string
): void {
  const scope = parent.closest<HTMLElement>("[data-form]");
  if (!scope) return;
  const index = [...scope.querySelectorAll<HTMLElement>("[data-field]")].filter(
    item => item.dataset.field === label
  ).length;
  element.dataset.field = label;
  const key = `${scope.dataset.form}/${label}/${index}`;
  const value = raw.get(key);
  if (value) {
    element.dataset.restoreValue = value.value;
    element.value = value.value;
    if (element instanceof HTMLInputElement) element.checked = value.checked;
  }
  let previous = { value: element.value, checked: element instanceof HTMLInputElement && element.checked };
  const remember = () => {
    const next = { value: element.value, checked: element instanceof HTMLInputElement && element.checked };
    if (next.value === previous.value && next.checked === previous.checked) return;
    previous = next;
    raw.set(key, next);
    if (element.dataset.view !== "true") {
      rawDirty = true;
      draft.discardRedo();
      if (redoButton) redoButton.disabled = true;
    }
    updateStatus();
  };
  element.addEventListener("input", remember);
  element.addEventListener("change", remember);
}
function flush(): void {
  const before = structuredClone(draft.value);
  try {
    for (const read of pending.values()) read();
    draft.checkpoint();
    rawDirty = false;
    extraRows.clear();
  } catch (error) {
    draft.value = before;
    throw error;
  }
}
function forget(prefix: string): void {
  const match = (key: string) => key === prefix || key.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`);
  for (const key of raw.keys()) if (match(key)) raw.delete(key);
  for (const key of pending.keys()) if (match(key)) pending.delete(key);
  for (const key of extraRows.keys()) if (match(key)) extraRows.delete(key);
}
function ruleReferences(ids: string[]): string[] {
  const rules = {
    default: MapText.settings.naming,
    ...MapText.settings.entityRules,
    ...Object.fromEntries(
      Object.entries(MapText.settings.cultureRules).map(([key, value]) => [`culture:${key}`, value])
    )
  };
  return Object.entries(rules)
    .filter(([, rule]) => rule.lexicon && ids.includes(rule.lexicon))
    .map(([key]) => key);
}
function confirmReferences(ids: string[], action: () => void): void {
  flush();
  const session = captureSession();
  const reviewed = JSON.stringify(draft.value);
  const references = ruleReferences(ids);
  if (!references.length) {
    action();
    return;
  }
  Dialog.confirm({
    title: t("Referenced lexicon"),
    message: escapeHtml(t("These rules reference this lexicon: {{rules}}", { rules: references.join(", ") })),
    onConfirm: () => {
      void attempt(() => {
        flush();
        if (reviewed !== JSON.stringify(draft.value)) confirmReferences(ids, action);
        else action();
      }, session);
    }
  });
}
function confirmReplacement(
  readPrevious: () => ResourcePack | undefined,
  next: ResourcePack,
  replace: () => void | Promise<void>
): void {
  const session = captureSession();
  const previous = readPrevious();
  const reviewed = JSON.stringify(previous);
  if (!previous || reviewed === JSON.stringify(next)) {
    void attempt(replace, session);
    return;
  }
  const lines = [t("Replace resource pack {{name}}?", { name: previous.name })];
  for (const [section, label] of [
    ["terms", t("Fixed terms")],
    ["templates", t("Text templates")],
    ["lexicons", t("Lexicon")]
  ] as const) {
    const a =
      section === "lexicons" ? Object.fromEntries(previous.lexicons.map(base => [base.id, base])) : previous[section];
    const b = section === "lexicons" ? Object.fromEntries(next.lexicons.map(base => [base.id, base])) : next[section];
    const added = Object.keys(b).filter(id => !(id in a)).length;
    const removed = Object.keys(a).filter(id => !(id in b)).length;
    const changed = Object.keys(b).filter(id => id in a && JSON.stringify(a[id]) !== JSON.stringify(b[id])).length;
    lines.push(
      t("{{section}}: {{added}} added, {{changed}} changed, {{removed}} removed", {
        section: label,
        added,
        changed,
        removed
      })
    );
  }
  lines.push(t("Pack settings and generation rules will also be replaced."));
  const references = ruleReferences(
    previous.lexicons.filter(base => !next.lexicons.some(item => item.id === base.id)).map(base => base.id)
  );
  if (references.length)
    lines.push(t("These rules reference this lexicon: {{rules}}", { rules: references.join(", ") }));
  Dialog.confirm({
    title: t("Replace resource pack"),
    message: lines.map(escapeHtml).join("<br>"),
    onConfirm: () => {
      void attempt(() => {
        flush();
        if (reviewed !== JSON.stringify(readPrevious())) {
          confirmReplacement(readPrevious, next, replace);
          return;
        }
        return replace();
      }, session);
    }
  });
}
function importIntoDraft(resource: ResourcePack): void {
  flush();
  confirmReplacement(
    () => MapText.packs().find(pack => pack.id === resource.id),
    resource,
    () => {
      forget(resource.id);
      MapText.install(resource);
      selected = resource.id;
      draft.checkpoint();
      render();
    }
  );
}
async function apply(): Promise<void> {
  flush();
  const session = captureSession();
  draft.value.nameCounters = LiveText.settings.nameCounters;
  options.map.textResources = draft.markApplied();
  LiveText.refresh([pack, options.map.lore]);
  Layers.drawAll();
  Options.acceptTextResources();
  updateStatus();
  try {
    await TextLibrary.saveDefaults(options.map.textResources);
    if (isCurrent(session)) Options.persist();
  } finally {
    if (isCurrent(session)) updateStatus();
  }
}

function open(): void {
  if (options.app.mode) return;
  if (mapIdentity !== options.map) {
    draft = new TextResourceDraft(LiveText.settings);
    MapText = new TextResourceManager(() => draft.value);
    mapIdentity = options.map;
    clearForms();
  }
  Dialog.destroy(ID);
  body = node("div", ensureEl("dialogs"));
  body.id = ID;
  body.className = "dialog stable textual";
  body.style.cssText = "overflow:auto;min-width:0;padding:.5em";
  render();
  Dialog.open(ID, {
    title: t("Map text resources"),
    width: "58em",
    maxHeight: window.innerHeight - 32,
    resizable: true
  });
}

function node<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  parent: HTMLElement,
  text?: string
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  parent.append(element);
  return element;
}

function button(parent: HTMLElement, label: string, action: () => void | Promise<void>): HTMLButtonElement {
  const session = captureSession();
  const element = node("button", parent, label);
  element.type = "button";
  element.addEventListener("click", () => {
    void attempt(action, session);
  });
  return element;
}

function resourceError(message: string): string {
  switch (message) {
    case "Resource library changed in another window. Refresh the library and review before retrying.":
      return t("Resource library changed in another window. Refresh the library and review before retrying.");
    case "Resource storage timed out":
      return t("Resource storage timed out");
    case "Resource storage verification failed":
      return t("Resource storage verification failed");
    case "Resource operation cancelled":
      return t("Resource operation cancelled");
    case "IndexedDB is not supported":
      return t("This browser does not support local resource storage");
    case "Referenced resource library is missing":
      return t("The saved resource library could not be found");
    case "Resource library is unavailable":
      return t("Resource library is unavailable");
    case "Resource pack exceeds 5 MB":
      return t("Resource pack exceeds 5 MB");
    default:
      return message;
  }
}

async function attempt(action: () => void | Promise<void>, session = captureSession()): Promise<void> {
  if (!isCurrent(session)) return;
  try {
    error.textContent = "";
    await action();
  } catch (reason) {
    if (!isCurrent(session)) return;
    error.textContent = `${t("Invalid resource")}: ${reason instanceof Error ? resourceError(reason.message) : String(reason)}`;
  }
}

function field(
  parent: HTMLElement,
  label: string,
  value: string | number,
  multiline = false
): HTMLInputElement | HTMLTextAreaElement {
  const wrapper = node("label", parent);
  wrapper.style.cssText = "display:block;margin:.4em 0";
  node("span", wrapper, `${label}: `);
  const element = multiline ? node("textarea", wrapper) : node("input", wrapper);
  element.setAttribute("aria-label", `${label}:`);
  element.value = String(value);
  element.style.width = multiline ? "98%" : "18em";
  if (element instanceof HTMLTextAreaElement) {
    element.rows = 4;
    element.spellcheck = false;
  }
  rememberControl(element, wrapper, label);
  return element;
}

function select(parent: HTMLElement, label: string, values: [string, string][], value: string): HTMLSelectElement {
  const wrapper = node("label", parent, `${label}: `);
  wrapper.style.cssText = "display:inline-block;margin:.4em .7em .4em 0";
  const element = node("select", wrapper);
  element.setAttribute("aria-label", `${label}:`);
  values.forEach(([id, name]) => {
    element.add(new Option(name, id));
  });
  element.value = value;
  rememberControl(element, wrapper, label);
  return element;
}

function section(parent: HTMLElement, title: string, expanded = false): HTMLElement {
  const details = node("details", parent);
  details.open = sectionState(title, expanded);
  details.addEventListener("toggle", () => {
    rememberSection(title, details.open);
  });
  node("summary", details, title);
  return node("div", details);
}

const sectionState = (title: string, fallback: boolean) => expanded.get(`${selected}/${title}`) ?? fallback;
const rememberSection = (title: string, value: boolean) => {
  expanded.set(`${selected}/${title}`, value);
};

function changed(): void {
  flush();
  updateStatus();
}

function render(): void {
  const scroll = body.scrollTop;
  body.replaceChildren();
  queueMicrotask(() => {
    body.scrollTop = scroll;
  });
  error = node("p", body);
  error.setAttribute("role", "alert");
  error.style.cssText = "color:var(--danger,#a22);white-space:pre-wrap";
  status = node("p", body);
  status.setAttribute("role", "status");
  updateStatus();
  const actions = node("div", body);
  button(actions, t("Apply changes to map"), apply);
  button(actions, t("Undo draft"), () => {
    if (rawDirty) flush();
    draft.undo();
    epoch++;
    clearForms();
    render();
  });
  redoButton = button(actions, t("Redo draft"), () => {
    if (rawDirty) flush();
    if (!draft.canRedo) return;
    draft.redo();
    epoch++;
    clearForms();
    render();
  });
  redoButton.disabled = !draft.canRedo;
  button(actions, t("Discard draft"), () => {
    draft = new TextResourceDraft(LiveText.settings);
    clearForms();
    render();
  });
  node("p", actions, t("Edits stay in this draft until applied. Closing this window keeps the draft for this map."));
  renderLibrary();
  const languages: [string, string][] = [
    ...new Set(["en", "zh-CN", ...MapText.packs().map(pack => pack.language)])
  ].map(language => [language, language === "zh-CN" ? "简体中文" : language === "en" ? "English" : language]);
  const preferences = section(body, t("Language and naming"), true);
  node(
    "p",
    preferences,
    t(
      "Interface language is set in Options. Content language and new names are independent; existing names stay unchanged."
    )
  );
  const content = select(preferences, t("Map content language"), languages, MapText.language);
  content.addEventListener("change", () => {
    MapText.settings.contentLanguage = content.value;
    changed();
  });
  const naming = select(
    preferences,
    t("New names language"),
    [["legacy", t("Original culture namebases")], ...languages],
    MapText.settings.naming.language ?? "legacy"
  );
  naming.addEventListener("change", () => {
    MapText.settings.naming = { language: naming.value };
    changed();
    render();
  });
  const styleNames: Record<string, string> = {
    classical: t("Classical Chinese"),
    jiangnan: t("Jiangnan waterways"),
    frontier: t("Northern frontier"),
    woodland: t("Woodland mountains")
  };
  const styles = select(
    preferences,
    t("Naming style"),
    [
      ["", t("All styles")],
      ...[
        ...new Set(
          MapText.lexicons()
            .filter(base => base.language === naming.value)
            .map(base => base.style)
        )
      ].map(style => [style, styleNames[style] ?? style] as [string, string])
    ],
    MapText.settings.naming.style ?? ""
  );
  styles.addEventListener("change", () => {
    MapText.settings.naming.style = styles.value || undefined;
    changed();
  });
  renderRuleEditor(preferences, languages);

  const controls = node("div", body);
  const picker = select(
    controls,
    t("Resource pack"),
    MapText.packs().map(pack => [pack.id, `${pack.name} (${pack.language})`]),
    selected
  );
  if (!picker.value) picker.selectedIndex = 0;
  selected = picker.value;
  picker.addEventListener("change", () => {
    selected = picker.value;
    render();
  });
  button(controls, t("Create resource pack"), () => {
    const pack = resourcePackSchema.parse({
      format: "fmg-text-resources",
      version: 1,
      id: `user.${crypto.randomUUID()}`,
      name: t("New resource pack"),
      language: MapText.language
    });
    MapText.install(pack);
    selected = pack.id;
    changed();
    render();
  });
  const upload = node("input", controls);
  upload.type = "file";
  upload.accept = ".json,.txt";
  upload.hidden = true;
  button(controls, t("Import"), () => {
    upload.click();
  });
  const uploadSession = captureSession();
  upload.addEventListener("change", () => {
    void attempt(async () => {
      const file = upload.files?.[0];
      if (!file) return;
      if (file.size > RESOURCE_PACK_BYTE_LIMIT) throw new Error(t("Resource pack exceeds 5 MB"));
      const source = await file.text();
      if (!isCurrent(uploadSession)) return;
      const imported = source.trim().startsWith("{") ? parseResourcePack(source) : importLegacy(source);
      upload.value = "";
      importIntoDraft(imported);
    }, uploadSession);
  });
  const source = MapText.packs().find(pack => pack.id === selected);
  if (source) renderPack(source);
  const diagnostics = section(body, t("Resource diagnostics"));
  button(diagnostics, t("Check resources"), () => {
    const english = MapText.packs().find(pack => pack.language === "en");
    const messages: string[] = [];
    for (const section of ["terms", "templates"] as const)
      for (const id of Object.keys(english?.[section] ?? {})) {
        const result = MapText.resolve(section, id);
        if (result.fallback || result.value === undefined) messages.push(`${section}:${id}`);
      }
    node("pre", diagnostics, messages.length ? messages.join("\n") : t("No missing resources"));
    node(
      "pre",
      diagnostics,
      JSON.stringify({ ...LiveText.namingStatistics, details: LiveText.namingDiagnostics }, null, 2)
    );
  });
}

function renderLibrary(): void {
  const container = section(body, t("Local resource library"));
  node("p", container, t("Installed packs are separate from this map. Importing a map does not install its packs."));
  const session = captureSession();
  button(container, t("Retry storage"), async () => {
    await Options.retryTextResources();
    if (isCurrent(session)) render();
  });
  button(container, t("Refresh library"), async () => {
    await TextLibrary.refresh();
    if (isCurrent(session)) render();
  });
  node("p", container, t("Refreshing keeps this draft. Review changed packs and saved settings before saving again."));
  button(container, t("Restore saved text settings"), () => {
    const saved = TextLibrary.defaults();
    if (!saved) throw new Error(TextLibrary.error || t("Resource library is unavailable"));
    flush();
    draft.value = saved;
    draft.checkpoint();
    epoch++;
    clearForms();
    render();
  });
  button(container, t("Save selected pack to library"), () => {
    flush();
    const resource = livePack(selected);
    confirmReplacement(
      () => TextLibrary.packs().find(pack => pack.id === resource.id),
      resource,
      async () => {
        await TextLibrary.install(resource);
        if (isCurrent(session)) render();
      }
    );
  });
  for (const resource of TextLibrary.packs()) {
    const row = node("div", container);
    node("span", row, `${resource.name} (${resource.language}) `);
    button(row, t("Use in this map"), () => importIntoDraft(resource));
    button(row, t("Remove from library"), async () => {
      await TextLibrary.remove(resource.id);
      if (isCurrent(session)) render();
    });
    button(row, t("Export local pack"), () => {
      downloadFile(serializeResourcePack(resource), `${resource.id}.json`, "application/json;charset=utf-8");
    });
  }
}

function renderRuleEditor(parent: HTMLElement, languages: [string, string][]): void {
  const container = section(parent, t("Naming overrides"));
  container.dataset.form = "@rules";
  node(
    "p",
    container,
    t("Leave the entity ID empty to apply to the whole type. A culture ID applies to all its entities.")
  );
  const kind = select(
    container,
    t("Scope"),
    [
      ["entity", t("Entity")],
      ["culture", t("Culture")]
    ],
    "entity"
  );
  const entity = select(
    container,
    t("Type"),
    ENTITY_TYPES.map(type => [type, MapText.term(`entity.${type}`, type)]),
    "burg"
  );
  const id = field(container, t("Entity or culture ID"), "");
  const language = select(
    container,
    t("Language"),
    [["", t("Inherit")], ["legacy", t("Original culture namebases")], ...languages],
    ""
  );
  const lexicon = select(
    container,
    t("Lexicon"),
    [["", t("Automatic")], ...MapText.lexicons().map((base): [string, string] => [base.id, base.name])],
    ""
  );
  const style = field(container, t("Naming style"), "");
  const fallback = select(
    container,
    t("Naming fallback"),
    [
      ["", t("Automatic")],
      ["none", t("Strict selected lexicon")],
      ["language", t("Same language")],
      ["legacy", t("Original algorithm")]
    ],
    ""
  );
  const key = () =>
    kind.value === "culture" ? id.value.trim() : `${entity.value}${id.value.trim() ? `:${id.value.trim()}` : ""}`;
  const rules = () => (kind.value === "culture" ? MapText.settings.cultureRules : MapText.settings.entityRules);
  button(container, t("Read rule"), () => {
    const rule = rules()[key()] ?? {};
    language.value = rule.language ?? "";
    lexicon.value = rule.lexicon ?? "";
    style.value = rule.style ?? "";
    fallback.value = rule.fallback ?? "";
  });
  button(container, t("Save rule"), () => {
    if (kind.value === "culture" && !id.value.trim()) throw new Error(t("A culture ID is required"));
    const rule: NamingRule = {};
    if (language.value) rule.language = language.value;
    if (lexicon.value) rule.lexicon = lexicon.value;
    if (style.value.trim()) rule.style = style.value.trim();
    if (fallback.value) rule.fallback = fallback.value as NamingRule["fallback"];
    rules()[key()] = rule;
    changed();
  });
  button(container, t("Remove rule"), () => {
    delete rules()[key()];
    changed();
  });
}

function renderPack(source: ResourcePack): void {
  const container = section(body, t("Resource pack settings"), true);
  container.dataset.form = `${source.id}/settings`;
  const enabled = !MapText.settings.disabled.includes(source.id) && source.enabled;
  button(container, enabled ? t("Disable") : t("Enable"), () => {
    if (enabled) MapText.settings.disabled.push(source.id);
    else {
      MapText.settings.disabled = MapText.settings.disabled.filter(id => id !== source.id);
      MapText.install({ ...livePack(source.id), enabled: true });
    }
    changed();
    render();
  });
  button(container, t("Export"), () => {
    flush();
    downloadFile(serializeResourcePack(livePack(source.id)), `${source.id}.json`, "application/json;charset=utf-8");
    updateStatus();
  });
  button(container, t("Duplicate resource pack"), () => {
    flush();
    const copy = structuredClone(livePack(source.id));
    copy.id = `user.${crypto.randomUUID()}`;
    copy.name += ` (${t("Copy")})`;
    copy.lexicons.forEach((base, index) => {
      base.id = `${copy.id}.${index}`;
    });
    MapText.install(copy);
    selected = copy.id;
    changed();
    render();
  });
  button(container, t("Remove custom pack or restore built-in"), () => {
    confirmReferences(
      source.lexicons.map(base => base.id),
      () => {
        forget(`${source.id}/`);
        MapText.settings.packs = MapText.settings.packs.filter(pack => pack.id !== source.id);
        MapText.settings.disabled = MapText.settings.disabled.filter(id => id !== source.id);
        changed();
        render();
      }
    );
  });
  const bytes = resourcePackBytes(source);
  node(
    "p",
    container,
    t("Export size: {{bytes}} / {{limit}} bytes. Save edits to recalculate.", {
      bytes,
      limit: RESOURCE_PACK_BYTE_LIMIT
    })
  );
  if (bytes >= RESOURCE_PACK_BYTE_LIMIT * 0.9)
    node("p", container, t("Split large packs before exporting. Map files keep their complete embedded resources."));
  const name = field(container, t("Name"), source.name);
  const language = field(container, t("Language"), source.language);
  const priority = field(container, t("Priority"), source.priority);
  pending.set(`${source.id}/settings`, () => {
    const current = livePack(source.id);
    if (
      current.name !== name.value ||
      current.language !== language.value ||
      current.priority !== Number(priority.value)
    )
      MapText.install({ ...current, name: name.value, language: language.value, priority: Number(priority.value) });
  });
  button(container, t("Save pack settings"), () => {
    MapText.install({
      ...livePack(source.id),
      name: name.value,
      language: language.value,
      priority: Number(priority.value)
    });
    changed();
    render();
  });
  renderLexicons(source);
  renderDictionary(source, "terms", t("Fixed terminology"));
  renderDictionary(source, "templates", t("Text templates"));
}

function renderDictionary(source: ResourcePack, type: "terms" | "templates", label: string): void {
  const container = section(body, `${label} (${Object.keys(source[type]).length})`);
  container.dataset.form = `${source.id}/${type}/search`;
  const search = field(container, t("Search"), "");
  search.dataset.view = "true";
  const list = node("div", container);
  list.style.cssText = "max-height:24em;overflow:auto";
  const scrollKey = `${source.id}/${type}`;
  list.addEventListener("scroll", () => {
    scrollPositions.set(scrollKey, list.scrollTop);
  });
  const renderEntries = () => {
    list.replaceChildren();
    for (const [key, value] of Object.entries(source[type]).filter(([key, value]) =>
      `${key} ${value}`.toLowerCase().includes(search.value.toLowerCase())
    )) {
      const row = node("div", list);
      const formKey = `${source.id}/${type}/${key}`;
      row.dataset.form = formKey;
      const input = field(row, key, value, type === "templates");
      pending.set(formKey, () => {
        const current = livePack(source.id);
        if (current[type][key] !== input.value)
          MapText.install({ ...current, [type]: { ...current[type], [key]: input.value } });
      });
      const resolved = MapText.resolve(type, key);
      node(
        "small",
        row,
        t("Resolved from {{source}}; overridden sources: {{shadowed}}", {
          source: resolved.packId ?? resolved.source,
          shadowed: resolved.shadowed.join(", ") || "—"
        })
      );
      button(row, t("Save"), () => {
        MapText.install({ ...livePack(source.id), [type]: { ...livePack(source.id)[type], [key]: input.value } });
        changed();
        render();
      });
      button(row, t("Remove"), () => {
        const entries = { ...livePack(source.id)[type] };
        delete entries[key];
        forget(formKey);
        MapText.install({ ...livePack(source.id), [type]: entries });
        changed();
        render();
      });
    }
  };
  search.addEventListener("input", renderEntries);
  renderEntries();
  list.scrollTop = scrollPositions.get(scrollKey) ?? 0;
  const id = field(container, t("Semantic ID"), "");
  const value = field(container, t("Translation or template"), "", true);
  button(container, t("Add entry"), () => {
    flush();
    const current = livePack(source.id);
    const key = id.value.trim();
    if (Object.hasOwn(current[type], key))
      throw new Error(t("This semantic ID already exists. Edit the existing entry."));
    MapText.install({ ...current, [type]: { ...current[type], [key]: value.value } });
    draft.checkpoint();
    render();
  });
}

function renderLexicons(source: ResourcePack): void {
  const container = section(body, t("Name lexicons"), true);
  container.dataset.form = `${source.id}/filter`;
  const language = field(container, t("Filter by language or style"), "");
  const type = select(
    container,
    t("Type"),
    [["", t("All")], ...ENTITY_TYPES.map((type): [string, string] => [type, MapText.term(`entity.${type}`, type)])],
    ""
  );
  const picker = select(container, t("Lexicon"), [], "");
  for (const control of [language, type, picker]) control.dataset.view = "true";
  const editor = node("div", container);
  const refresh = () => {
    const previous = picker.value || picker.dataset.restoreValue;
    picker.replaceChildren();
    source.lexicons
      .filter(
        base =>
          `${base.language} ${base.style} ${base.name}`.toLowerCase().includes(language.value.toLowerCase()) &&
          (!type.value || base.entities.includes(type.value as NameEntity))
      )
      .forEach(base => {
        picker.add(new Option(base.name, base.id));
      });
    if (previous && [...picker.options].some(option => option.value === previous)) picker.value = previous;
    show();
  };
  const save = (base: Lexicon) => {
    MapText.install({
      ...livePack(source.id),
      lexicons: [...livePack(source.id).lexicons.filter(item => item.id !== base.id), base]
    });
    changed();
    render();
  };
  const show = () => {
    editor.replaceChildren();
    const base = source.lexicons.find(base => base.id === picker.value);
    if (base) {
      editor.dataset.form = `${source.id}/lexicon/${base.id}`;
      renderLexicon(editor, base, save, source.id);
    }
  };
  picker.addEventListener("change", show);
  language.addEventListener("input", refresh);
  type.addEventListener("change", refresh);
  button(container, t("Create lexicon"), () => {
    save(
      lexiconSchema.parse({
        id: `user.${crypto.randomUUID()}`,
        name: t("New lexicon"),
        language: source.language,
        entities: ["burg"],
        samples: [source.language.startsWith("zh") ? "临川" : "Linden"],
        strategies: [{ kind: "sample" }]
      })
    );
  });
  button(container, t("Duplicate lexicon"), () => {
    flush();
    const base = livePack(source.id).lexicons.find(base => base.id === picker.value);
    if (base)
      save({ ...structuredClone(base), id: `user.${crypto.randomUUID()}`, name: `${base.name} (${t("Copy")})` });
  });
  button(container, t("Delete lexicon"), () => {
    const id = picker.value;
    confirmReferences([id], () => {
      forget(`${source.id}/lexicon/${id}`);
      MapText.install({
        ...livePack(source.id),
        lexicons: livePack(source.id).lexicons.filter(base => base.id !== id)
      });
      changed();
      render();
    });
  });
  refresh();
}

function renderLexicon(parent: HTMLElement, source: Lexicon, save: (base: Lexicon) => void, packId: string): void {
  const formKey = parent.dataset.form!;
  const initialExtra = extraRows.get(formKey);
  const base = structuredClone(source);
  const resolved = MapText.resolveLexicon(base.id);
  node(
    "p",
    parent,
    t("Resolved from {{source}}; overridden sources: {{shadowed}}", {
      source: resolved.packId ?? "—",
      shadowed: resolved.shadowed.join(", ") || "—"
    })
  );
  const name = field(parent, t("Name"), base.name);
  const language = field(parent, t("Language"), base.language);
  const style = field(parent, t("Naming style"), base.style);
  const enabled = select(
    parent,
    t("Enabled"),
    [
      ["true", t("Yes")],
      ["false", t("No")]
    ],
    String(base.enabled)
  );
  const weight = field(parent, t("Weight"), base.weight);
  const min = field(parent, t("Minimum length"), base.min);
  const max = field(parent, t("Maximum length"), base.max);
  const unique = select(
    parent,
    t("Unique names"),
    [
      ["true", t("Yes")],
      ["false", t("No")]
    ],
    String(base.unique)
  );
  const entities = node("fieldset", parent);
  node("legend", entities, t("Applicable entities"));
  const types = ENTITY_TYPES.map(type => {
    const label = node("label", entities, MapText.term(`entity.${type}`, type));
    label.style.cssText = "display:inline-flex;align-items:center;gap:.35em;margin:.2em .8em .2em 0";
    const input = node("input", label);
    input.type = "checkbox";
    input.className = "native";
    input.checked = base.entities.includes(type);
    input.value = type;
    label.prepend(input);
    rememberControl(input, label, `entity:${type}`);
    return input;
  });
  node(
    "p",
    parent,
    t(
      "One entry per line. Use JSON double quotes for literal pipes or spaces. Append | weight; scientific notation is supported."
    )
  );
  const samples = field(parent, t("Complete names"), writeWeightedEntries(base.samples), true);
  const suffixes = field(parent, t("Generic suffixes, one per line"), base.suffixes.join("\n"), true);
  const forbidden = field(parent, t("Forbidden fragments, one per line"), base.forbidden.join("\n"), true);
  const tokens = section(parent, t("Morpheme pools"));
  const pools = Object.entries(base.tokens).map(([key, values]) => ({
    key: field(tokens, t("Pool ID"), key),
    values: field(tokens, t("Entries"), writeWeightedEntries(values), true)
  }));
  const strategyFields: {
    original: Lexicon["strategies"][number];
    kind: HTMLSelectElement;
    weight: HTMLInputElement | HTMLTextAreaElement;
    templates: HTMLInputElement | HTMLTextAreaElement;
    legacy: HTMLInputElement | HTMLTextAreaElement;
  }[] = [];
  const recordExtra = () => {
    const saved = MapText.packs()
      .find(pack => pack.id === packId)
      ?.lexicons.find(item => item.id === source.id);
    const extraPools = Math.max(0, pools.length - Object.keys(saved?.tokens ?? {}).length);
    const extraStrategies = Math.max(0, strategyFields.length - (saved?.strategies.length ?? 0));
    if (extraPools || extraStrategies) extraRows.set(formKey, { pools: extraPools, strategies: extraStrategies });
    else extraRows.delete(formKey);
  };
  const addPool = () => {
    pools.push({ key: field(tokens, t("Pool ID"), ""), values: field(tokens, t("Entries"), "", true) });
  };
  for (let i = 0; i < (initialExtra?.pools ?? 0); i++) addPool();
  tokens.addEventListener("input", recordExtra);
  tokens.addEventListener("change", recordExtra);
  button(tokens, t("Add pool"), () => {
    addPool();
    recordExtra();
  });
  const strategies = section(parent, t("Generation strategies"), true);
  const addStrategy = (strategy: Lexicon["strategies"][number]) => {
    const row = node("fieldset", strategies);
    const kind = select(
      row,
      t("Strategy"),
      [
        ["sample", t("Complete name sampling")],
        ["morpheme", t("Morpheme combination")],
        ["template", t("Template generation")],
        ["legacy", t("Original algorithm")]
      ],
      strategy.kind
    );
    const weight = field(row, t("Weight (0 disables)"), strategy.weight);
    const templates = field(
      row,
      t("Templates, e.g. {stem}{suffix}"),
      writeWeightedEntries(strategy.templates ?? []),
      true
    );
    const legacy = field(row, t("Original namesbase index"), strategy.base ?? 0);
    strategyFields.push({ original: strategy, kind, weight, templates, legacy });
  };
  base.strategies.forEach(addStrategy);
  for (let i = 0; i < (initialExtra?.strategies ?? 0); i++) addStrategy({ kind: "sample", weight: 1 });
  strategies.addEventListener("input", recordExtra);
  strategies.addEventListener("change", recordExtra);
  button(strategies, t("Add strategy"), () => {
    addStrategy({ kind: "sample", weight: 1 });
    recordExtra();
  });
  const readPools = (): Lexicon["tokens"] => {
    const entries: [string, Lexicon["samples"]][] = [];
    const ids = new Set<string>();
    for (const pool of pools) {
      const id = pool.key.value.trim();
      if (!id && !pool.values.value.trim()) continue;
      if (!id || ids.has(id)) {
        pool.key.focus();
        throw new Error(id ? t("Pool ID already exists: {{id}}", { id }) : t("Pool ID is required"));
      }
      ids.add(id);
      entries.push([id, readEntries(pool.values.value)]);
    }
    return Object.fromEntries(entries);
  };
  const read = (): Lexicon =>
    lexiconSchema.parse({
      ...base,
      name: name.value,
      language: language.value,
      style: style.value,
      enabled: enabled.value === "true",
      weight: Number(weight.value),
      min: Number(min.value),
      max: Number(max.value),
      unique: unique.value === "true",
      entities: types.filter(input => input.checked).map(input => input.value),
      samples: readEntries(samples.value),
      suffixes: suffixes.value === base.suffixes.join("\n") ? base.suffixes : lines(suffixes.value),
      forbidden: forbidden.value === base.forbidden.join("\n") ? base.forbidden : lines(forbidden.value),
      tokens: readPools(),
      strategies: strategyFields.map(({ original, kind, weight, templates, legacy }) => ({
        ...original,
        kind: kind.value,
        weight: Number(weight.value),
        ...(kind.value === "legacy" || legacy.value !== String(original.base ?? 0)
          ? { base: Number(legacy.value) }
          : {}),
        ...((kind.value !== "legacy" && kind.value !== "sample") ||
        templates.value !== writeWeightedEntries(original.templates ?? [])
          ? { templates: readEntries(templates.value) }
          : {})
      }))
    });
  pending.set(formKey, () => {
    const current = livePack(packId);
    let value: Lexicon;
    try {
      value = read();
    } catch (reason) {
      recordExtra();
      throw reason;
    }
    const stored = current.lexicons.find(base => base.id === source.id);
    if (JSON.stringify(stored) !== JSON.stringify(value))
      MapText.install({ ...current, lexicons: [...current.lexicons.filter(base => base.id !== value.id), value] });
  });
  const seed = field(parent, t("Preview seed"), "preview");
  seed.dataset.view = "true";
  const preview = node("p", parent);
  const session = captureSession();
  button(parent, t("Preview names"), async () => {
    const { previewLexicon } = await import("@/model/text-resources/name-engine");
    if (!isCurrent(session) || !preview.isConnected) return;
    preview.textContent = previewLexicon(read(), seed.value, (base, min, max, random) =>
      Names.getBase(base, min, max, undefined, random)
    ).join("、");
  });
  button(parent, t("Save lexicon"), () => {
    save(read());
  });
}

const lines = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
function readEntries(value: string): Lexicon["samples"] {
  try {
    return readWeightedEntries(value);
  } catch (error) {
    if (error instanceof WeightedTextError)
      throw new Error(t("Invalid weighted entry on line {{line}}", { line: error.line }));
    throw error;
  }
}

function importLegacy(source: string): ResourcePack {
  const bases = lines(source).map((line, index) => {
    const [name, min, max, _doubled, _multiword, names] = line.split("|");
    if (!name || !names) throw new Error(t("Invalid original namesbase format"));
    return lexiconSchema.parse({
      id: `imported.${crypto.randomUUID()}.${index}`,
      name,
      language: MapText.language,
      entities: [...ENTITY_TYPES],
      min: Number(min),
      max: Number(max),
      samples: names
        .split(",")
        .map(name => name.trim())
        .filter(Boolean),
      strategies: [{ kind: "sample", weight: 1 }]
    });
  });
  if (!bases.length) throw new Error(t("No names found"));
  return resourcePackSchema.parse({
    format: "fmg-text-resources",
    version: 1,
    id: `imported.${crypto.randomUUID()}`,
    name: t("Imported names"),
    language: MapText.language,
    lexicons: bases
  });
}

export const TextResourcesEditor = { open };
