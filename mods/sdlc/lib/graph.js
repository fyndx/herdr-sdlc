// Where nodes and edges go on the canvas, in canvas units (zoom 1).
export const NODE = { w: 216, h: 124, gap: 64, top: 34, left: 28 };

export function layoutGraph(phases) {
  const nodes = phases.map((p, i) => ({ id: p.id, x: NODE.left + i * (NODE.w + NODE.gap), y: NODE.top, w: NODE.w, h: NODE.h }));
  const at = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const edges = nodes.slice(1).map((n, i) => ({ kind: "next", from: nodes[i].id, to: n.id, x1: nodes[i].x + NODE.w, y1: NODE.top + NODE.h / 2, x2: n.x, y2: NODE.top + NODE.h / 2 }));
  const loops = new Map();
  for (const p of phases) for (const r of p.runs) {
    const from = r.sentBackFrom && at[r.sentBackFrom.phase];
    if (!from) continue;
    const key = `${from.id}>${p.id}`;
    loops.set(key, { count: (loops.get(key)?.count ?? 0) + 1, from, to: at[p.id] });
  }
  let depth = 0;
  for (const { count, from, to } of loops.values()) {
    depth += 1;
    const y = NODE.top + NODE.h;
    edges.push({ kind: "back", from: from.id, to: to.id, count, x1: from.x + from.w / 2, y1: y, x2: to.x + to.w / 2, y2: y, drop: 26 + depth * 14 });
  }
  const last = nodes[nodes.length - 1];
  return { nodes, edges, width: last ? last.x + NODE.w + NODE.left : 0, height: NODE.top + NODE.h + 50 + loops.size * 14 };
}

export const clampZoom = (z) => Math.min(1.6, Math.max(0.5, z));
/** Zooms around a point so what is under the pointer stays there. */
export function zoomAt(view, point, factor) {
  const zoom = clampZoom(view.zoom * factor), k = zoom / view.zoom;
  return { zoom, x: point.x - (point.x - view.x) * k, y: point.y - (point.y - view.y) * k };
}
/** The view that shows the whole graph, never larger than life. */
export function fit(graph, size) {
  if (!size?.width || !graph.width) return { x: 0, y: 0, zoom: 1 };
  const zoom = clampZoom(Math.min(1, size.width / graph.width, size.height / graph.height));
  return { zoom, x: Math.max(0, (size.width - graph.width * zoom) / 2), y: Math.max(0, (size.height - graph.height * zoom) / 2) };
}
/** Keeps at least part of the graph on screen. */
export function clampPan(view, graph, size) {
  const keep = 80, w = graph.width * view.zoom, h = graph.height * view.zoom;
  return { ...view, x: Math.min(size.width - keep, Math.max(keep - w, view.x)), y: Math.min(size.height - keep, Math.max(keep - h, view.y)) };
}
