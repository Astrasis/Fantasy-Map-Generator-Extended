import Alea from "alea";
import english from "@/data/text-resources/en.json";
import chinese from "@/data/text-resources/zh-CN.json";
import frontier from "@/data/text-resources/zh-frontier.json";
import jiangnan from "@/data/text-resources/zh-jiangnan.json";
import woodland from "@/data/text-resources/zh-woodland.json";
import {
  generateLexiconName,
  type LegacyGenerator,
  type NameAttemptReport,
  type RandomSource,
  weighted
} from "./name-engine";
import { itemName, NameReservations, namedItems } from "./name-reservations";
import {
  defaultTextSettings,
  type Lexicon,
  type NameEntity,
  type NamingRule,
  type ResourcePack,
  resourcePackSchema,
  type TextSettings
} from "./schema";
import { templateParameters, templateProblem } from "./template-contracts";

export type TextValues = Record<string, string | number | { term: string; fallback?: string }>;

export interface TextResolution {
  value?: string;
  source: "override" | "pack" | "builtin" | "missing";
  language: string;
  packId?: string;
  fallback: boolean;
  shadowed: string[];
}

interface TextBinding {
  id: string;
  values: TextValues;
  fallback: string;
  last: string;
}
interface TextEntity {
  literalFields?: string[];
  textResources?: Record<string, TextBinding>;
}
export interface NameRequest {
  entity: NameEntity;
  id?: number | string;
  culture?: number;
  rule?: NamingRule;
  previousName?: string;
  uniqueKey?: (candidate: string) => string;
}

export interface NamingDiagnostic {
  entity: NameEntity;
  id?: number | string;
  language: string;
  reason: "missing" | "exhausted" | "attempt-limit" | "fallback";
  lexicons: string[];
  attempts: number;
  rejected: NameAttemptReport["rejected"];
}
export interface NamingStatistics {
  requests: number;
  generated: number;
  failed: number;
  fallbacks: number;
}

const builtins: ResourcePack[] = [english, chinese, jiangnan, frontier, woodland].map(pack =>
  resourcePackSchema.parse(pack)
);
const legacySettings = defaultTextSettings();
export const textKey = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
const matches = (a: string, b: string): boolean => a === b || a.split("-")[0] === b.split("-")[0];

export class TextResourceManager {
  constructor(private readonly settingsProvider?: () => TextSettings) {}
  private used = new Map<string, Set<string>>();
  private reservations = new NameReservations();
  readonly missing = new Set<string>();
  readonly namingDiagnostics: NamingDiagnostic[] = [];
  readonly namingStatistics: NamingStatistics = { requests: 0, generated: 0, failed: 0, fallbacks: 0 };

  get settings(): TextSettings {
    if (this.settingsProvider) return this.settingsProvider();
    return typeof options === "undefined" ? legacySettings : (options.map?.textResources ?? legacySettings);
  }

  get language(): string {
    return this.settings.contentLanguage;
  }
  get chinese(): boolean {
    return this.language.startsWith("zh");
  }

  packs(): ResourcePack[] {
    const installed = new Map(builtins.map(pack => [pack.id, pack]));
    for (const pack of this.settings.packs) installed.set(pack.id, pack);
    return [...installed.values()];
  }

  private comparePacks(a: ResourcePack, b: ResourcePack, language?: string): number {
    return (
      Number(this.settings.packs.includes(b)) - Number(this.settings.packs.includes(a)) ||
      b.priority - a.priority ||
      (language ? Number(b.language === language) - Number(a.language === language) : 0) ||
      a.id.localeCompare(b.id)
    );
  }

  private active(language: string): ResourcePack[] {
    return this.packs()
      .filter(pack => pack.enabled && !this.settings.disabled.includes(pack.id) && matches(pack.language, language))
      .sort((a, b) => this.comparePacks(a, b, language));
  }

  resolve(section: "terms" | "templates", id: string, language = this.language): TextResolution {
    const languages = [...new Set([language, "en"])];
    for (const current of languages) {
      const override =
        this.settings.overrides[current]?.[section][id] ??
        this.settings.overrides[current.split("-")[0]]?.[section][id];
      const packs = this.active(current).filter(pack => pack[section][id] !== undefined);
      const common = { language: current, fallback: !matches(current, language) };
      if (override !== undefined)
        return { ...common, value: override, source: "override", shadowed: packs.map(pack => pack.id) };
      if (packs.length)
        return {
          ...common,
          value: packs[0][section][id],
          source: "pack",
          packId: packs[0].id,
          shadowed: packs.slice(1).map(pack => pack.id)
        };
    }
    const value = builtins[0][section][id];
    return {
      value,
      source: value === undefined ? "missing" : "builtin",
      language: "en",
      fallback: language !== "en",
      shadowed: []
    };
  }

  private lookup(section: "terms" | "templates", id: string, language: string): string | undefined {
    const result = this.resolve(section, id, language);
    if (result.fallback || result.value === undefined) this.missing.add(`${language}:${section}:${id}`);
    return result.value;
  }

  term(id: string, fallback = id, language = this.language): string {
    return this.lookup("terms", id, language) ?? fallback;
  }

  /** Canonical legacy codes remain stable identifiers; only their presentation is resolved here. */
  label(namespace: string, code: string): string {
    return code ? this.term(`${namespace}.${textKey(code)}`, code) : "";
  }

  choices(namespace: string): { code: string; label: string }[] {
    const prefix = `${namespace}.`;
    return Object.entries(english.terms)
      .filter(([id]) => id.startsWith(prefix) && !id.slice(prefix.length).includes("."))
      .map(([id, code]) => ({ code, label: this.term(id) }));
  }

  isLiteral(entity: object, field: string): boolean {
    return !!(entity as TextEntity).literalFields?.includes(field);
  }

  setLiteral(entity: object, field: string, literal: boolean): void {
    const target = entity as TextEntity;
    const fields = new Set(target.literalFields ?? []);
    if (literal) fields.add(field);
    else fields.delete(field);
    if (fields.size) target.literalFields = [...fields];
    else delete target.literalFields;
  }

  field<T extends object>(entity: T, field: keyof T & string, namespace: string): string {
    const value = String(entity[field] ?? "");
    return this.isLiteral(entity, field) ? value : this.label(namespace, value);
  }

  /** Names may already contain a generic suffix; retain them verbatim in CJK. */
  entityName(name: string, namespace: string, code: string, literal = false): string {
    if (/\p{Script=Han}/u.test(name)) return name;
    const type = literal ? code : this.label(namespace, code);
    return name.endsWith(type) ? name : `${name} ${type}`;
  }

  format(id: string, values: TextValues = {}, fallback = id): string {
    let template = this.lookup("templates", id, this.language) ?? fallback;
    if (templateProblem(id, template)) {
      this.missing.add(`template:invalid:${id}`);
      template = builtins[0].templates[id] ?? fallback;
    }
    const missing = templateParameters(template).filter(key => values[key] === undefined);
    if (missing.length) this.missing.add(`template:parameters:${id}:${missing.join(",")}`);
    return template.replace(/\{([\w.-]+)\}/g, (_token, name: string) => {
      const value = values[name];
      return typeof value === "object" ? this.term(value.term, value.fallback) : String(value ?? "");
    });
  }

  ref(namespace: string, code: string): { term: string; fallback: string } {
    return { term: `${namespace}.${textKey(code)}`, fallback: code };
  }

  bind<T extends object>(
    entity: T,
    field: keyof T & string,
    id: string,
    values: TextValues = {},
    fallback?: string
  ): string {
    const target = entity as T & TextEntity;
    const original = fallback ?? String(entity[field] ?? id);
    const value = Object.keys(values).length ? this.format(id, values, original) : this.term(id, original);
    const binding: TextBinding = { id, values, fallback: original, last: value };
    target.textResources ??= {};
    target.textResources[field] = binding;
    Reflect.set(entity, field, value);
    return value;
  }

  /** Only fields still equal to their last automatic text follow a language switch. */
  refresh(roots: object[]): void {
    const seen = new WeakSet<object>();
    const visit = (object: object): void => {
      if (ArrayBuffer.isView(object) || seen.has(object)) return;
      seen.add(object);
      const target = object as TextEntity;
      for (const [field, binding] of Object.entries(target.textResources ?? {})) {
        if (Reflect.get(object, field) !== binding.last) {
          delete target.textResources![field];
          continue;
        }
        binding.last = Object.keys(binding.values).length
          ? this.format(binding.id, binding.values, binding.fallback)
          : this.term(binding.id, binding.fallback);
        Reflect.set(object, field, binding.last);
      }
      for (const [field, value] of Object.entries(object)) {
        if (field !== "textResources" && value && typeof value === "object") visit(value);
      }
    };
    roots.forEach(visit);
  }

  hasTemplate(id: string): boolean {
    return (
      !!this.settings.overrides[this.language]?.templates[id] ||
      this.active(this.language).some(pack => id in pack.templates)
    );
  }

  original<T extends object>(entity: T, field: keyof T & string): string {
    return (entity as TextEntity).textResources?.[field]?.fallback ?? String(entity[field] ?? "");
  }

  resetNames(resetCounters = true): void {
    this.used.clear();
    this.reservations.clear();
    this.missing.clear();
    this.namingDiagnostics.length = 0;
    Object.assign(this.namingStatistics, { requests: 0, generated: 0, failed: 0, fallbacks: 0 });
    if (resetCounters) this.settings.nameCounters = {};
  }

  reserveNames(entity: NameEntity, names: Iterable<string | undefined>): void {
    const used = this.used.get(entity) ?? new Set<string>();
    for (const name of names) if (name) used.add(name.normalize("NFC").trim());
    this.used.set(entity, used);
  }

  rule(request: NameRequest): NamingRule {
    const config = this.settings;
    return {
      ...config.naming,
      ...config.cultureRules[String(request.culture)],
      ...config.entityRules[request.entity],
      ...config.entityRules[`${request.entity}:${request.id}`],
      ...request.rule
    };
  }

  lexicons(): Lexicon[] {
    const definitions = new Map<string, { base: Lexicon; pack: ResourcePack }>();
    const packs = this.packs()
      .filter(pack => pack.enabled && !this.settings.disabled.includes(pack.id))
      .sort(
        (a, b) =>
          Number(this.settings.packs.includes(a)) - Number(this.settings.packs.includes(b)) ||
          a.priority - b.priority ||
          a.id.localeCompare(b.id)
      );
    for (const pack of packs)
      for (const base of pack.lexicons) {
        const previous = definitions.get(base.id);
        if (!previous || this.comparePacks(pack, previous.pack) < 0) definitions.set(base.id, { base, pack });
      }
    return [...definitions.values()].map(value => value.base);
  }

  resolveLexicon(id: string): { packId?: string; shadowed: string[] } {
    const packs = this.packs()
      .filter(
        pack => pack.enabled && !this.settings.disabled.includes(pack.id) && pack.lexicons.some(base => base.id === id)
      )
      .sort((a, b) => this.comparePacks(a, b));
    return { packId: packs[0]?.id, shadowed: packs.slice(1).map(pack => pack.id) };
  }

  allowsLegacy(request: NameRequest): boolean {
    const rule = this.rule(request);
    return (!rule.lexicon && (!rule.language || rule.language === "legacy")) || rule.fallback === "legacy";
  }

  existingName(request: NameRequest): string | undefined {
    if (request.previousName) return request.previousName;
    if (request.id !== undefined) {
      const entity = namedItems(request.entity).find(item => item?.i === request.id && !item.removed);
      const old = entity && itemName(request.entity, entity);
      if (old) return old;
    }
    return undefined;
  }

  failureName(request: NameRequest): string {
    const previous = this.existingName(request);
    if (previous) return previous;
    const language = this.rule(request).language ?? this.language;
    const id = request.id ?? this.settings.nameCounters?.[`${request.entity}:anonymous`] ?? 0;
    return language.startsWith("zh") ? `未命名（${id}）` : `Unnamed (${request.entity}:${id})`;
  }

  name(request: NameRequest, legacy?: LegacyGenerator, random?: RandomSource, history = this.used): string | undefined {
    const rule = this.rule(request);
    if (!rule.lexicon && (!rule.language || rule.language === "legacy")) return undefined;
    const record = history === this.used;
    if (record) this.namingStatistics.requests++;
    if (!random) {
      const key = `${request.entity}:${request.id ?? "anonymous"}`;
      this.settings.nameCounters ??= {};
      const counters = this.settings.nameCounters;
      const sequence = counters[key] ?? 0;
      counters[key] = sequence + 1;
      random = Alea(typeof options === "undefined" ? "" : String(options.map?.seed ?? ""), key, String(sequence));
    }
    const available = this.lexicons().filter(
      base => base.enabled && base.weight > 0 && base.entities.includes(request.entity)
    );
    const primary = available.filter(base =>
      rule.lexicon
        ? base.id === rule.lexicon
        : matches(base.language, rule.language ?? "en") && (!rule.style || base.style === rule.style)
    );
    const policy = rule.fallback ?? (rule.lexicon ? "none" : "language");
    const language = primary[0]?.language ?? rule.language ?? "en";
    const secondary =
      policy === "language"
        ? available.filter(base => !primary.includes(base) && matches(base.language, language))
        : [];
    const used = record ? this.reservations.names(request.entity) : (history.get(request.entity) ?? new Set<string>());
    if (record) {
      for (const name of history.get(request.entity) ?? []) used.add(name);
    } else history.set(request.entity, used);
    const report: NameAttemptReport = { attempts: 0, rejected: {} };
    const tried: string[] = [];
    const diagnose = (reason: NamingDiagnostic["reason"]) => {
      if (!record) return;
      this.namingDiagnostics.push({
        entity: request.entity,
        id: request.id,
        language,
        reason,
        lexicons: [...tried],
        ...report
      });
      if (this.namingDiagnostics.length > 200) this.namingDiagnostics.shift();
    };
    for (const [index, candidates] of [primary, secondary].entries()) {
      while (candidates.length) {
        const base = weighted(candidates, item => item.weight, random);
        if (!base) break;
        tried.push(base.id);
        const value = generateLexiconName(base, random, used, legacy, report, request.uniqueKey);
        if (value) {
          if (record) {
            const key = (request.uniqueKey?.(value) ?? value).normalize("NFC").trim();
            this.reservations.add(request.entity, request.id, key);
            this.namingStatistics.generated++;
            if (index) this.namingStatistics.fallbacks++;
          }
          if (index) diagnose("fallback");
          return value;
        }
        candidates.splice(candidates.indexOf(base), 1);
      }
    }
    if (record) {
      this.namingStatistics.failed++;
      this.missing.add(`name:${request.entity}:${rule.lexicon ?? rule.language}`);
    }
    diagnose(!tried.length ? "missing" : report.limited ? "attempt-limit" : "exhausted");
    return undefined;
  }

  preview(request: NameRequest, count = 12, seed = "preview", legacy?: LegacyGenerator): string[] {
    const random = Alea(seed);
    const history = new Map<string, Set<string>>();
    return Array.from({ length: Math.min(count, 100) }, () => this.name(request, legacy, random, history) ?? "—");
  }

  install(pack: ResourcePack): void {
    const validated = resourcePackSchema.parse(pack);
    const packs = this.settings.packs.filter(item => item.id !== validated.id);
    packs.push(validated);
    this.settings.packs = packs;
  }
}

export const MapText = new TextResourceManager();
