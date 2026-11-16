import { describe, expect, it } from 'vitest';
import { SUPPORTED_LOCALES } from '../i18n.js';
import { NOTIFICATION_DEFAULTS } from './defaults.js';
import {
  NOTIFICATION_EVENT_TYPES,
  NOTIFICATION_LIMITS,
  defaultNotificationText,
  notificationTemplateIssues,
  notificationTextSchema,
  notificationVariables,
  renderNotificationTemplate,
} from './index.js';

describe('Catalogue des notifications', () => {
  it('fournit un texte standard valide pour chaque événement et chaque langue', () => {
    expect(Object.keys(NOTIFICATION_DEFAULTS).sort()).toEqual([...NOTIFICATION_EVENT_TYPES].sort());
    for (const event of NOTIFICATION_EVENT_TYPES) {
      const allowed = notificationVariables(event);
      for (const locale of SUPPORTED_LOCALES) {
        const text = defaultNotificationText(event, locale);
        expect(notificationTemplateIssues(text.title, allowed), `${event} ${locale}`).toEqual([]);
        expect(notificationTemplateIssues(text.body, allowed), `${event} ${locale}`).toEqual([]);
        expect(notificationTextSchema.safeParse(text).success, `${event} ${locale}`).toBe(true);
        expect(text.title.length).toBeLessThanOrEqual(NOTIFICATION_LIMITS.title);
      }
    }
  });

  it("n'expose aucune variable confidentielle (montants, salaire, banque, motif)", () => {
    const forbidden = /amount|salary|net|gross|iban|account|bank(?!Change)|medical|reason/i;
    for (const event of NOTIFICATION_EVENT_TYPES) {
      for (const variable of notificationVariables(event)) {
        // Le motif d'une délégation est saisi par le délégant pour le délégataire : autorisé
        if (event.startsWith('delegation.') && variable === 'reason') continue;
        expect(forbidden.test(variable), `${event}.${variable}`).toBe(false);
      }
    }
  });
});

describe('Textes des notifications', () => {
  const allowed = ['name', 'comment'];

  it('signale les variables inconnues et les accolades mal formées', () => {
    expect(notificationTemplateIssues('Bonjour {{name}}', allowed)).toEqual([]);
    expect(notificationTemplateIssues('Bonjour {{ name }}', allowed)).toEqual([]);
    expect(notificationTemplateIssues('Salaire {{salary}}', allowed)).toEqual([
      { code: 'UNKNOWN_VARIABLE', variable: 'salary' },
    ]);
    expect(notificationTemplateIssues('Bonjour {{name}', allowed)).toEqual([{ code: 'MALFORMED' }]);
    expect(notificationTemplateIssues('{{#comment}}sans fin', allowed)).toEqual([
      { code: 'MALFORMED' },
    ]);
    expect(notificationTemplateIssues('{{#secret}}x{{/secret}}', allowed)).toEqual([
      { code: 'UNKNOWN_VARIABLE', variable: 'secret' },
    ]);
    expect(notificationTemplateIssues('{{1abc}}', allowed)).toEqual([{ code: 'MALFORMED' }]);
  });

  it('remplace les variables et retire les blocs sans valeur', () => {
    const text = 'Bonjour {{name}}.{{#comment}} Commentaire : {{comment}}{{/comment}}';
    expect(renderNotificationTemplate(text, { name: 'Sara' })).toBe('Bonjour Sara.');
    expect(renderNotificationTemplate(text, { name: 'Sara', comment: 'OK' })).toBe(
      'Bonjour Sara. Commentaire : OK',
    );
    // Une valeur contenant des accolades n'est jamais réinterprétée
    expect(renderNotificationTemplate('{{name}}', { name: '{{comment}}' })).toBe('{{comment}}');
    expect(
      renderNotificationTemplate('A{{#name}}[{{#comment}}c{{/comment}}]{{/name}}', { name: 'x' }),
    ).toBe('A[]');
  });

  it("refuse un titre sur plusieurs lignes (pas d'injection d'en-tête d'e-mail)", () => {
    expect(notificationTextSchema.safeParse({ title: 'a\r\nBcc: x@y.z', body: 'b' }).success).toBe(
      false,
    );
  });
});
