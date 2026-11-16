import { describe, expect, it } from 'vitest';
import ar from './ar.json';
import en from './en.json';
import fr from './fr.json';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === 'object' ? keys(v as object, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('Traductions', () => {
  const reference = keys(fr).sort();

  it.each([
    ['en', en],
    ['ar', ar],
  ])('%s contient exactement les mêmes clés que fr', (_locale, messages) => {
    expect(keys(messages).sort()).toEqual(reference);
  });

  it('n’utilise aucun point dans les clés (réservé à l’imbrication par next-intl)', () => {
    const dotted = (obj: object): string[] =>
      Object.entries(obj).flatMap(([k, v]) => [
        ...(k.includes('.') ? [k] : []),
        ...(v && typeof v === 'object' ? dotted(v as object) : []),
      ]);
    expect(dotted(fr)).toEqual([]);
  });

  it('a une clé de libellé pour chaque paramètre global', async () => {
    const { PLATFORM_SETTING_KEYS } = await import('@ghr/contracts');
    for (const key of PLATFORM_SETTING_KEYS) {
      expect(Object.keys(fr.settings.keys)).toContain(key.replaceAll('.', '_'));
    }
  });

  it('n’a aucune valeur vide', () => {
    const values = (obj: object): unknown[] =>
      Object.values(obj).flatMap((v) => (v && typeof v === 'object' ? values(v as object) : [v]));
    for (const messages of [fr, en, ar]) {
      expect(values(messages).filter((v) => typeof v !== 'string' || v.trim() === '')).toEqual([]);
    }
  });

  it('libelle chaque module de permissions et chaque type de périmètre', async () => {
    const { PERMISSIONS, SCOPE_TYPES } = await import('@ghr/contracts');
    for (const module of new Set(PERMISSIONS.map((p) => p.module))) {
      expect(Object.keys(fr.roles.modules), module).toContain(module);
    }
    expect(Object.keys(fr.enums.scopeType).sort()).toEqual([...SCOPE_TYPES].sort());
  });

  it('traduit chaque anomalie de workflow et chaque erreur de condition', async () => {
    const { GRAPH_ISSUE_CODES } = await import('@ghr/workflow-engine');
    const { ExpressionErrorCode } = await import('@ghr/expression-engine');
    expect(Object.keys(fr.workflow.designer.issues).sort()).toEqual([...GRAPH_ISSUE_CODES].sort());
    expect(Object.keys(fr.workflow.designer.expressionErrors).sort()).toEqual(
      Object.values(ExpressionErrorCode).sort(),
    );
    const { WORKFLOW_SUBJECT_TYPES } = await import('@ghr/contracts');
    expect(Object.keys(fr.workflow.subjects).sort()).toEqual([...WORKFLOW_SUBJECT_TYPES].sort());
  });

  it('libelle chaque catégorie, événement et variable de notification', async () => {
    const {
      COMMON_NOTIFICATION_VARIABLES,
      NOTIFICATION_CATEGORIES,
      NOTIFICATION_EVENTS,
      NOTIFICATION_EVENT_TYPES,
    } = await import('@ghr/contracts');
    const variables = new Set([
      ...COMMON_NOTIFICATION_VARIABLES,
      ...Object.values(NOTIFICATION_EVENTS).flatMap((e) => [...e.variables]),
    ]);
    for (const messages of [fr, en, ar]) {
      const n = messages.notifications;
      for (const c of NOTIFICATION_CATEGORIES) expect(Object.keys(n.categories), c).toContain(c);
      for (const e of NOTIFICATION_EVENT_TYPES)
        expect(Object.keys(n.events), e).toContain(e.replace('.', '_'));
      for (const v of variables) expect(Object.keys(n.variables), v).toContain(v);
    }
  });

  it('traduit chaque règle du recrutement', async () => {
    const { RECRUITMENT_RULES } = await import('@ghr/contracts');
    for (const messages of [fr, en, ar]) {
      expect(Object.keys(messages.errors.recruitmentRules).sort()).toEqual(
        [...RECRUITMENT_RULES].sort(),
      );
    }
  });

  it('traduit chaque code d’erreur de l’API', async () => {
    const { ErrorCode } = await import('@ghr/contracts');
    for (const code of Object.values(ErrorCode)) {
      expect(Object.keys(fr.errors), code).toContain(code);
    }
  });
});
