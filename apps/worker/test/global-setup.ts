/** Garantit que la base de test (ghr_test) est au dernier schéma avant les tests du worker. */
import { prepareTestDatabase } from '@ghr/database/testing';
import { loadWorkspaceEnv } from '@ghr/server-kit';

export default function setup(): void {
  loadWorkspaceEnv(import.meta.dirname);
  prepareTestDatabase();
}
