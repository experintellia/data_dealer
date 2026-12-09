// Render-side instance registry: the `_ids` map (indexed by `id`) that
// every RenderNode subclass registers itself into in RenderNode.init, and
// the counter that hands out each node's numeric `_id`.  Lifted out of
// Render.js's IIFE in PR 40 of issue #147.

import type { RenderNode } from './RenderNode.js';

const _ids: Record<string, RenderNode> = {};
let _count = 0;

/** A fresh numeric `_id` for a new node (never reused). */
export function nextNodeId(): number {
  return _count++;
}

/** Register a node under its string id. */
export function registerNode(node: RenderNode): void {
  _ids[node.id] = node;
}

/** Drop the node from the registry, unless a newer node took its id. */
export function unregisterNode(node: RenderNode): void {
  if (_ids[node.id] === node) delete _ids[node.id];
}

/** Look up a node by its string id (e.g. `"Node42"`, `"Sprite7"`). */
export function getNodeById(id: string): RenderNode | undefined {
  return _ids[id];
}
