/** Bundled SIL OFL font used when the selected Latin face has no CJK glyphs. */
export const CJK_FONT_FAMILY = "FMG CJK";
export function withCjkFallback(family: string): string {
  return family.includes(CJK_FONT_FAMILY) ? family : `${family}, "${CJK_FONT_FAMILY}"`;
}
