import { MapText } from "@/model/text-resources/resources";
import { Dialog } from "@/ui/dialog/dialog";
import { tip } from "@/ui/tooltips";
import { t } from "@/utils/i18n";
import { errorText } from "@/utils/string-utils";

/** Builtin values are codes; the separate custom action never infers identity from a translation. */
export function mountTermChoice<T extends object>(
  input: HTMLInputElement,
  entity: T,
  field: keyof T & string,
  namespace: string,
  onChange: ((value: string) => boolean) | ((value: string) => void)
): HTMLSelectElement {
  const select = document.createElement("select");
  for (const name of ["id", "class", "data-col", "data-tip", "style"]) {
    const value = input.getAttribute(name);
    if (value !== null) select.setAttribute(name, value);
  }
  select.setAttribute("aria-label", input.getAttribute("data-tip") || t("Type"));
  const choices = MapText.choices(namespace);
  const counts = new Map<string, number>();
  for (const { label } of choices) counts.set(label, (counts.get(label) ?? 0) + 1);
  const render = () => {
    select.replaceChildren();
    for (const { code, label } of choices)
      select.add(new Option(counts.get(label)! > 1 ? `${label} (${code})` : label, code));
    const value = String(entity[field] ?? "");
    const custom = MapText.isLiteral(entity, field) || !choices.some(choice => choice.code === value);
    if (custom) select.add(new Option(value, "@literal"));
    select.add(new Option(t("Custom text…"), "@custom"));
    select.value = custom ? "@literal" : value;
  };
  const apply = (value: string, literal: boolean) => {
    const previous = MapText.isLiteral(entity, field);
    try {
      MapText.setLiteral(entity, field, literal);
      if (onChange(value) === false) MapText.setLiteral(entity, field, previous);
    } catch (error) {
      MapText.setLiteral(entity, field, previous);
      tip(errorText(error), false, "error");
    }
    render();
  };
  select.addEventListener("change", () => {
    if (select.value === "@literal") return;
    if (select.value === "@custom") {
      render();
      Dialog.prompt(t("Custom text"), { default: MapText.field(entity, field, namespace) }, value => {
        if (value.trim()) apply(value.trim(), true);
      });
    } else apply(select.value, false);
  });
  render();
  input.replaceWith(select);
  return select;
}
