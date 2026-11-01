import english from "@/data/text-resources/en.json";
import chinese from "@/data/text-resources/zh-CN.json";

export const templateParameters = (text: string): string[] =>
  [...new Set(Array.from(text.matchAll(/\{([\w.-]+)\}/g), match => match[1]))].sort();

export function templateProblem(id: string, text: string): string | undefined {
  if (/[{}]/.test(text.replace(/\{[\w.-]+\}/g, ""))) return `Malformed placeholder in ${id}`;
  const en = (english.templates as Record<string, string>)[id];
  const zh = (chinese.templates as Record<string, string>)[id];
  if (en === undefined) return;
  const variants = [en, zh ?? en].map(templateParameters);
  const allowed = new Set(variants.flat());
  const required = variants[0].filter(key => variants.every(keys => keys.includes(key)));
  const actual = templateParameters(text);
  const unknown = actual.filter(key => !allowed.has(key));
  const missing = required.filter(key => !actual.includes(key));
  if (unknown.length || missing.length)
    return `Invalid parameters in ${id}: unknown [${unknown.join(", ")}], missing [${missing.join(", ")}]`;
}
