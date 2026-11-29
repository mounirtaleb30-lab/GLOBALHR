import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as contracts from './index.js';
import { noDefaults } from './update.js';

describe('modifications partielles', () => {
  it('noDefaults : un champ absent reste absent ; schéma strict conservé', () => {
    const create = z.strictObject({
      name: z.string(),
      active: z.boolean().default(true),
      tags: z.array(z.string()).default([]),
    });
    const update = noDefaults(create.partial());
    expect(update.parse({})).toEqual({});
    expect(update.parse({ active: false })).toEqual({ active: false });
    expect(update.safeParse({ other: 1 }).success).toBe(false);
  });

  it('aucun schéma de modification des contrats n’injecte de valeur par défaut', () => {
    const leaking: string[] = [];
    // Typage large : l'union de tous les exports dépasse ce que TypeScript sait représenter
    for (const [name, schema] of Object.entries(contracts as Record<string, unknown>)) {
      if (!/^update[A-Z]\w*Schema$/.test(name) || !(schema instanceof z.ZodType)) continue;
      const parsed = schema.safeParse({});
      // Schémas qui exigent au moins un champ : sans objet ici
      if (!parsed.success) continue;
      if (parsed.data && typeof parsed.data === 'object' && Object.keys(parsed.data).length)
        leaking.push(`${name}: ${Object.keys(parsed.data).join(', ')}`);
    }
    expect(leaking).toEqual([]);
  });
});
