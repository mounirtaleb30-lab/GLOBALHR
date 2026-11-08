import type { OrgTreeNode } from '@ghr/contracts';

export const NODE_W = 210;
export const NODE_H = 72;
const GAP_X = 24;
const GAP_Y = 64;

/** Enfants de chaque unité (racines sous la clé null), triés par code */
export function childrenOf(nodes: readonly OrgTreeNode[]) {
  const map = new Map<string | null, OrgTreeNode[]>();
  for (const n of nodes) map.set(n.parentId, [...(map.get(n.parentId) ?? []), n]);
  for (const list of map.values()) list.sort((a, b) => a.code.localeCompare(b.code));
  return map;
}

/**
 * Disposition arborescente : les feuilles occupent des colonnes successives, chaque parent
 * est centré au-dessus de ses enfants, une ligne par profondeur. Aucun chevauchement.
 */
export function layoutTree(nodes: readonly OrgTreeNode[]): Map<string, { x: number; y: number }> {
  const children = childrenOf(nodes);
  const positions = new Map<string, { x: number; y: number }>();
  let slot = 0;
  const place = (n: OrgTreeNode): number => {
    const kids = children.get(n.id) ?? [];
    let x: number;
    if (kids.length === 0) {
      x = slot * (NODE_W + GAP_X);
      slot += 1;
    } else {
      const xs = kids.map(place);
      x = (xs[0]! + xs[xs.length - 1]!) / 2;
    }
    positions.set(n.id, { x, y: n.depth * (NODE_H + GAP_Y) });
    return x;
  };
  (children.get(null) ?? []).forEach(place);
  return positions;
}
