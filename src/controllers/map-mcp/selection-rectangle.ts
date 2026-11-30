import { pointer } from "d3";
import { type SelectionBounds, selectionBounds } from "./selection";

const SVG = "http://www.w3.org/2000/svg";

export function startSelectionRectangle(
  map: SVGSVGElement,
  viewbox: SVGGElement,
  onFinish: (bounds: SelectionBounds | null) => void
): () => void {
  const events = new AbortController();
  const { signal } = events;
  const overlay = document.createElementNS(SVG, "g");
  overlay.id = "mapMcpSelectionRectangleOverlay";
  overlay.setAttribute("aria-hidden", "true");
  const target = document.createElementNS(SVG, "rect");
  target.setAttribute("width", "100%");
  target.setAttribute("height", "100%");
  target.setAttribute("fill", "transparent");
  Object.assign(target.style, { cursor: "crosshair", touchAction: "none", pointerEvents: "all" });
  const outline = document.createElementNS(SVG, "rect");
  outline.setAttribute("fill", "#1478c440");
  outline.setAttribute("stroke", "#1478c4");
  outline.setAttribute("vector-effect", "non-scaling-stroke");
  outline.style.pointerEvents = "none";
  overlay.append(target, outline);
  map.append(overlay);

  let start: PointerEvent | null = null;
  function stop(): void {
    events.abort();
    overlay.remove();
  }
  function finish(bounds: SelectionBounds | null = null): void {
    stop();
    onFinish(bounds);
  }

  target.addEventListener(
    "pointerdown",
    event => {
      if (start || event.button !== 0) return;
      event.preventDefault();
      start = event;
    },
    { signal }
  );
  for (const type of ["mousedown", "touchstart", "wheel", "dblclick"])
    target.addEventListener(type, event => event.stopPropagation(), { signal });
  window.addEventListener(
    "pointermove",
    event => {
      if (!start || event.pointerId !== start.pointerId) return;
      const { left, top, right, bottom } = selectionBounds(pointer(start, map), pointer(event, map));
      outline.setAttribute("x", String(left));
      outline.setAttribute("y", String(top));
      outline.setAttribute("width", String(right - left));
      outline.setAttribute("height", String(bottom - top));
    },
    { signal }
  );
  window.addEventListener(
    "pointerup",
    event => {
      if (!start || event.pointerId !== start.pointerId) return;
      const distance = Math.hypot(start.clientX - event.clientX, start.clientY - event.clientY);
      finish(distance >= 4 ? selectionBounds(pointer(start, viewbox), pointer(event, viewbox)) : null);
    },
    { signal }
  );
  window.addEventListener(
    "pointercancel",
    event => {
      if (event.pointerId === start?.pointerId) finish();
    },
    { signal }
  );
  window.addEventListener("blur", () => finish(), { signal });
  window.addEventListener(
    "keydown",
    event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finish();
    },
    { capture: true, signal }
  );
  return stop;
}
