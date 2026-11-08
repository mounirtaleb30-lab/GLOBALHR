import type { OrgTreeNode } from '@ghr/contracts';
import { describe, expect, it } from 'vitest';
import { NODE_W, childrenOf, layoutTree } from './org-layout';

const node = (id: string, parentId: string | null, depth: number): OrgTreeNode => ({
  id,
  code: id,
  parentId,
  depth,
  labels: { fr: id },
  unitType: { id: 't', code: 'T', labels: { fr: 'T' }, rank: 1 },
  costCenterId: null,
  versionFrom: '2026-01-01',
  versionTo: null,
});

// DG → { FIN, RH → { PAIE, RECRUT } }
const nodes = [
  node('DG', null, 0),
  node('RH', 'DG', 1),
  node('FIN', 'DG', 1),
  node('PAIE', 'RH', 2),
  node('RECRUT', 'RH', 2),
];

describe('disposition de l’organigramme', () => {
  it('trie les enfants par code', () => {
    expect(
      childrenOf(nodes)
        .get('DG')
        ?.map((n) => n.id),
    ).toEqual(['FIN', 'RH']);
  });

  it('aligne les feuilles, centre chaque parent et sépare les niveaux', () => {
    const p = layoutTree(nodes);
    const x = (id: string) => p.get(id)!.x;
    // Feuilles dans l'ordre : FIN, PAIE, RECRUT
    expect([x('FIN'), x('PAIE'), x('RECRUT')]).toEqual([0, expect.any(Number), expect.any(Number)]);
    expect(x('PAIE')).toBeLessThan(x('RECRUT'));
    expect(x('PAIE') - x('FIN')).toBeGreaterThanOrEqual(NODE_W);
    expect(x('RH')).toBe((x('PAIE') + x('RECRUT')) / 2);
    expect(x('DG')).toBe((x('FIN') + x('RH')) / 2);
    expect(p.get('DG')!.y).toBeLessThan(p.get('RH')!.y);
    expect(p.get('RH')!.y).toBeLessThan(p.get('PAIE')!.y);
    // Aucune superposition sur une même ligne
    const row = (depth: number) =>
      nodes
        .filter((n) => n.depth === depth)
        .map((n) => x(n.id))
        .sort((a, b) => a - b);
    for (const depth of [1, 2]) {
      const xs = row(depth);
      xs.slice(1).forEach((v, i) => expect(v - xs[i]!).toBeGreaterThanOrEqual(NODE_W));
    }
  });
});
