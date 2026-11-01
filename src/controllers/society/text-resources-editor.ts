import { Options } from "@/model/options/options-model";
import { Names } from "@/model/society/names-generator";
import { MapText } from "@/model/text-resources/resources";
import {
  ENTITY_TYPES,
  type Lexicon,
  lexiconSchema,
  type NameEntity,
  type NamingRule,
  parseResourcePack,
  type ResourcePack,
  resourcePackSchema,
  type WeightedText
} from "@/model/text-resources/schema";
import { Layers } from "@/renderers/layers";
import { Dialog } from "@/ui/dialog/dialog";
import { downloadFile } from "@/utils/file-utils";
import { t } from "@/utils/i18n";
import { ensureEl } from "@/utils/node-utils";

const ID = "textResourcesEditor";
let selected = "builtin.zh-CN";
let error: HTMLElement;
let body: HTMLElement;

function open(): void {
  if (options.app.mode) return;
  Dialog.destroy(ID);
  body = node("div", ensureEl("dialogs"));
  body.id = ID;
  body.className = "dialog stable textual";
  body.style.cssText = "max-height:75vh;overflow:auto;min-width:28em;padding:.5em";
  render();
  Dialog.open(ID, { title: t("Map text resources"), width: "58em", resizable: true });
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
  const element = node("button", parent, label);
  element.type = "button";
  element.addEventListener("click", () => {
    void attempt(action);
  });
  return element;
}

async function attempt(action: () => void | Promise<void>): Promise<void> {
  try {
    error.textContent = "";
    await action();
  } catch (reason) {
    error.textContent = `${t("Invalid resource")}: ${reason instanceof Error ? reason.message : String(reason)}`;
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
  return element;
}

function section(parent: HTMLElement, title: string, expanded = false): HTMLElement {
  const details = node("details", parent);
  details.open = expanded;
  node("summary", details, title);
  return node("div", details);
}

function changed(): void {
  Options.save();
  MapText.refresh([pack, options.map.lore]);
  Layers.drawAll();
}

function render(): void {
  body.replaceChildren();
  error = node("p", body);
  error.setAttribute("role", "alert");
  error.style.cssText = "color:var(--danger,#a22);white-space:pre-wrap";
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
    Options.save();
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
    Options.save();
    render();
  });
  const upload = node("input", controls);
  upload.type = "file";
  upload.accept = ".json,.txt";
  upload.hidden = true;
  button(controls, t("Import"), () => {
    upload.click();
  });
  upload.addEventListener("change", () => {
    void attempt(async () => {
      const file = upload.files?.[0];
      if (!file) return;
      if (file.size > 5_000_000) throw new Error(t("Resource pack exceeds 5 MB"));
      const source = await file.text();
      const imported = source.trim().startsWith("{") ? parseResourcePack(source) : importLegacy(source);
      MapText.install(imported);
      selected = imported.id;
      changed();
      render();
    });
  });
  const source = MapText.packs().find(pack => pack.id === selected);
  if (source) renderPack(source);
  const diagnostics = section(body, t("Resource diagnostics"));
  button(diagnostics, t("Check resources"), () => {
    const english = MapText.packs().find(pack => pack.language === "en");
    for (const id of Object.keys(english?.terms ?? {})) MapText.term(id);
    for (const id of Object.keys(english?.templates ?? {})) MapText.format(id);
    const messages = [...MapText.missing];
    node("pre", diagnostics, messages.length ? messages.join("\n") : t("No missing resources"));
  });
}

function renderRuleEditor(parent: HTMLElement, languages: [string, string][]): void {
  const container = section(parent, t("Naming overrides"));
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
  const key = () =>
    kind.value === "culture" ? id.value.trim() : `${entity.value}${id.value.trim() ? `:${id.value.trim()}` : ""}`;
  const rules = () => (kind.value === "culture" ? MapText.settings.cultureRules : MapText.settings.entityRules);
  button(container, t("Read rule"), () => {
    const rule = rules()[key()] ?? {};
    language.value = rule.language ?? "";
    lexicon.value = rule.lexicon ?? "";
    style.value = rule.style ?? "";
  });
  button(container, t("Save rule"), () => {
    if (kind.value === "culture" && !id.value.trim()) throw new Error(t("A culture ID is required"));
    const rule: NamingRule = {};
    if (language.value) rule.language = language.value;
    if (lexicon.value) rule.lexicon = lexicon.value;
    if (style.value.trim()) rule.style = style.value.trim();
    rules()[key()] = rule;
    Options.save();
  });
  button(container, t("Remove rule"), () => {
    delete rules()[key()];
    Options.save();
  });
}

function renderPack(source: ResourcePack): void {
  const container = section(body, t("Resource pack settings"), true);
  const enabled = !MapText.settings.disabled.includes(source.id) && source.enabled;
  button(container, enabled ? t("Disable") : t("Enable"), () => {
    if (enabled) MapText.settings.disabled.push(source.id);
    else {
      MapText.settings.disabled = MapText.settings.disabled.filter(id => id !== source.id);
      MapText.install({ ...source, enabled: true });
    }
    changed();
    render();
  });
  button(container, t("Export"), () => {
    downloadFile(JSON.stringify(source, null, 2), `${source.id}.json`, "application/json;charset=utf-8");
  });
  button(container, t("Duplicate resource pack"), () => {
    const copy = structuredClone(source);
    copy.id = `user.${crypto.randomUUID()}`;
    copy.name += ` (${t("Copy")})`;
    copy.lexicons.forEach((base, index) => {
      base.id = `${copy.id}.${index}`;
    });
    MapText.install(copy);
    selected = copy.id;
    Options.save();
    render();
  });
  button(container, t("Remove custom pack or restore built-in"), () => {
    MapText.settings.packs = MapText.settings.packs.filter(pack => pack.id !== source.id);
    MapText.settings.disabled = MapText.settings.disabled.filter(id => id !== source.id);
    changed();
    render();
  });
  const name = field(container, t("Name"), source.name);
  const language = field(container, t("Language"), source.language);
  const priority = field(container, t("Priority"), source.priority);
  button(container, t("Save pack settings"), () => {
    MapText.install({ ...source, name: name.value, language: language.value, priority: Number(priority.value) });
    changed();
    render();
  });
  renderLexicons(source);
  renderDictionary(source, "terms", t("Fixed terminology"));
  renderDictionary(source, "templates", t("Text templates"));
}

function renderDictionary(source: ResourcePack, type: "terms" | "templates", label: string): void {
  const container = section(body, `${label} (${Object.keys(source[type]).length})`);
  const search = field(container, t("Search"), "");
  const list = node("div", container);
  list.style.cssText = "max-height:24em;overflow:auto";
  const renderEntries = () => {
    list.replaceChildren();
    for (const [key, value] of Object.entries(source[type]).filter(([key, value]) =>
      `${key} ${value}`.toLowerCase().includes(search.value.toLowerCase())
    )) {
      const row = node("div", list);
      const input = field(row, key, value, type === "templates");
      button(row, t("Save"), () => {
        MapText.install({ ...source, [type]: { ...source[type], [key]: input.value } });
        changed();
        render();
      });
      button(row, t("Remove"), () => {
        const entries = { ...source[type] };
        delete entries[key];
        MapText.install({ ...source, [type]: entries });
        changed();
        render();
      });
    }
  };
  search.addEventListener("input", renderEntries);
  renderEntries();
  const id = field(container, t("Semantic ID"), "");
  const value = field(container, t("Translation or template"), "", true);
  button(container, t("Add entry"), () => {
    MapText.install({ ...source, [type]: { ...source[type], [id.value]: value.value } });
    changed();
    render();
  });
}

function renderLexicons(source: ResourcePack): void {
  const container = section(body, t("Name lexicons"), true);
  const language = field(container, t("Filter by language or style"), "");
  const type = select(
    container,
    t("Type"),
    [["", t("All")], ...ENTITY_TYPES.map((type): [string, string] => [type, MapText.term(`entity.${type}`, type)])],
    ""
  );
  const picker = select(container, t("Lexicon"), [], "");
  const editor = node("div", container);
  const refresh = () => {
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
    show();
  };
  const save = (base: Lexicon) => {
    MapText.install({ ...source, lexicons: [...source.lexicons.filter(item => item.id !== base.id), base] });
    Options.save();
    render();
  };
  const show = () => {
    editor.replaceChildren();
    const base = source.lexicons.find(base => base.id === picker.value);
    if (base) renderLexicon(editor, base, save);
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
    const base = source.lexicons.find(base => base.id === picker.value);
    if (base)
      save({ ...structuredClone(base), id: `user.${crypto.randomUUID()}`, name: `${base.name} (${t("Copy")})` });
  });
  button(container, t("Delete lexicon"), () => {
    MapText.install({ ...source, lexicons: source.lexicons.filter(base => base.id !== picker.value) });
    Options.save();
    render();
  });
  refresh();
}

function renderLexicon(parent: HTMLElement, source: Lexicon, save: (base: Lexicon) => void): void {
  const base = structuredClone(source);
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
    return input;
  });
  node("p", parent, t("One entry per line. Append | weight to assign a weight. Full names are never split."));
  const samples = field(parent, t("Complete names"), writeEntries(base.samples), true);
  const suffixes = field(parent, t("Generic suffixes, one per line"), base.suffixes.join("\n"), true);
  const forbidden = field(parent, t("Forbidden fragments, one per line"), base.forbidden.join("\n"), true);
  const tokens = section(parent, t("Morpheme pools"));
  const pools = Object.entries(base.tokens).map(([key, values]) => ({
    key: field(tokens, t("Pool ID"), key),
    values: field(tokens, t("Entries"), writeEntries(values), true)
  }));
  button(tokens, t("Add pool"), () => {
    pools.push({ key: field(tokens, t("Pool ID"), ""), values: field(tokens, t("Entries"), "", true) });
  });
  const strategies = section(parent, t("Generation strategies"), true);
  const strategyFields: {
    kind: HTMLSelectElement;
    weight: HTMLInputElement | HTMLTextAreaElement;
    templates: HTMLInputElement | HTMLTextAreaElement;
    legacy: HTMLInputElement | HTMLTextAreaElement;
  }[] = [];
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
    const templates = field(row, t("Templates, e.g. {stem}{suffix}"), writeEntries(strategy.templates ?? []), true);
    const legacy = field(row, t("Original namesbase index"), strategy.base ?? 0);
    strategyFields.push({ kind, weight, templates, legacy });
  };
  base.strategies.forEach(addStrategy);
  button(strategies, t("Add strategy"), () => {
    addStrategy({ kind: "sample", weight: 1 });
  });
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
      suffixes: lines(suffixes.value),
      forbidden: lines(forbidden.value),
      tokens: Object.fromEntries(
        pools.filter(pool => pool.key.value.trim()).map(pool => [pool.key.value.trim(), readEntries(pool.values.value)])
      ),
      strategies: strategyFields
        .filter(strategy => Number(strategy.weight.value) > 0)
        .map(strategy => ({
          kind: strategy.kind.value,
          weight: Number(strategy.weight.value),
          templates: readEntries(strategy.templates.value),
          base: Number(strategy.legacy.value)
        }))
    });
  const seed = field(parent, t("Preview seed"), "preview");
  const preview = node("p", parent);
  button(parent, t("Preview names"), async () => {
    const { previewLexicon } = await import("@/model/text-resources/name-engine");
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
const writeEntries = (entries: WeightedText[]): string =>
  entries.map(item => (typeof item === "string" ? item : `${item.text} | ${item.weight}`)).join("\n");
function readEntries(value: string): WeightedText[] {
  return lines(value).map(line => {
    const match = line.match(/^(.*?)\s*\|\s*([\d.]+)$/);
    return match ? { text: match[1].trim(), weight: Number(match[2]) } : line;
  });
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
