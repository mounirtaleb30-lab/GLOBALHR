import { z } from 'zod';

/**
 * Schéma de MODIFICATION PARTIELLE sans valeurs par défaut.
 *
 * Avec Zod 4, `.partial()` conserve les `.default()` du schéma de création : un champ absent de
 * la requête reçoit sa valeur par défaut, et une modification partielle ÉCRASE la donnée
 * (ex. renommer une campagne remettait ses options et vidait ses populations). Ici, tout champ
 * absent reste absent (« inchangé ») ; les types restent ceux du schéma d'origine.
 */
export function noDefaults<T extends z.ZodObject>(schema: T): T {
  const shape: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(schema.shape as Record<string, z.ZodType>)) {
    let inner: z.ZodType = field;
    if (inner instanceof z.ZodOptional) {
      const unwrapped = inner.unwrap() as z.ZodType;
      if (unwrapped instanceof z.ZodDefault) inner = (unwrapped.unwrap() as z.ZodType).optional();
    } else if (inner instanceof z.ZodDefault) inner = (inner.unwrap() as z.ZodType).optional();
    shape[key] = inner;
  }
  return schema.extend(shape) as unknown as T;
}
