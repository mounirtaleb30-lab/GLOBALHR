import {
  type Locale,
  NOTIFICATION_EVENTS,
  type NotificationEventType,
  type NotificationText,
  SUPPORTED_LOCALES,
  brandPalette,
  defaultNotificationText,
  renderNotificationTemplate,
} from '@ghr/contracts';

/**
 * Rendu des notifications (ADR-066), sans accès aux données : textes du client ou standard,
 * valeurs mises en forme dans la langue du destinataire, e-mail (texte + HTML) aux couleurs
 * du client. Toute valeur insérée dans le HTML est échappée.
 */

/** Valeur d'une variable : texte, nombre, date (AAAA-MM-JJ), date et heure, libellés */
export type NotificationValue =
  | string
  | number
  | { date: string }
  | { datetime: string }
  | { month: string }
  | { labels: Readonly<Record<string, string>> }
  | null
  | undefined;
export type NotificationValues = Readonly<Record<string, NotificationValue>>;

const INTL: Record<Locale, string> = { fr: 'fr-FR', en: 'en-GB', ar: 'ar-MA' };

export function asLocale(value: string | null | undefined, fallback: Locale = 'fr'): Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value ?? '')
    ? (value as Locale)
    : fallback;
}

export function formatValue(value: NotificationValue, locale: Locale): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') return value || undefined;
  if (typeof value === 'number') return new Intl.NumberFormat(INTL[locale]).format(value);
  if ('date' in value) {
    return new Intl.DateTimeFormat(INTL[locale], { dateStyle: 'long', timeZone: 'UTC' }).format(
      new Date(`${value.date.slice(0, 10)}T00:00:00Z`),
    );
  }
  if ('datetime' in value) {
    return new Intl.DateTimeFormat(INTL[locale], {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: 'UTC',
    }).format(new Date(value.datetime));
  }
  if ('month' in value) {
    return new Intl.DateTimeFormat(INTL[locale], {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${value.month.slice(0, 7)}-01T00:00:00Z`));
  }
  return value.labels[locale] ?? value.labels['fr'] ?? Object.values(value.labels)[0];
}

/** Une ligne, sans caractères de contrôle (objet d'e-mail, titre) */
export function singleLine(text: string, max: number): string {
  const line = Array.from(text, (c) => {
    const code = c.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : c;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Texte rendu d'un événement pour un destinataire */
export function renderNotification(input: {
  eventType: NotificationEventType;
  locale: Locale;
  /** Texte personnalisé du client dans cette langue, s'il existe */
  custom?: NotificationText | null;
  values: NotificationValues;
}): NotificationText {
  const text = input.custom ?? defaultNotificationText(input.eventType, input.locale);
  const formatted: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(input.values)) {
    // Une valeur ne s'étend jamais sur plusieurs paragraphes du titre (objet d'e-mail)
    formatted[name] = formatValue(value, input.locale);
  }
  const body = renderNotificationTemplate(text.body, formatted)
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    title: singleLine(renderNotificationTemplate(text.title, formatted), 300),
    body: body.length > 8000 ? `${body.slice(0, 7999)}…` : body,
  };
}

// ---------------------------------------------------------------------------
// E-mail
// ---------------------------------------------------------------------------
const CHROME: Record<
  Locale,
  { open: string; activate: string; reset: string; preferences: string; security: string }
> = {
  fr: {
    open: "Ouvrir dans l'application",
    activate: 'Activer mon compte',
    reset: 'Choisir un nouveau mot de passe',
    preferences:
      'Vous recevez cet e-mail selon vos préférences de notification, modifiables dans « Mon compte ».',
    security: 'E-mail de sécurité de votre compte : il est toujours envoyé.',
  },
  en: {
    open: 'Open in the application',
    activate: 'Activate my account',
    reset: 'Choose a new password',
    preferences:
      'You receive this e-mail according to your notification preferences, which you can change in "My account".',
    security: 'Security e-mail about your account: it is always sent.',
  },
  ar: {
    open: 'فتح في التطبيق',
    activate: 'تفعيل حسابي',
    reset: 'اختيار كلمة مرور جديدة',
    preferences: 'تتلقى هذه الرسالة وفق تفضيلات الإشعارات الخاصة بك، ويمكنك تعديلها في «حسابي».',
    security: 'رسالة أمان تخص حسابك: تُرسل دائمًا.',
  },
};

export const PLATFORM_COLOR = '#1d4ed8';

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** E-mail complet : objet, version texte et version HTML (mise en page du client) */
export function buildEmail(input: {
  eventType: NotificationEventType;
  locale: Locale;
  tenantName: string;
  brandColor: string | null;
  title: string;
  body: string;
  /** Lien absolu du bouton (application ou lien d'activation) */
  actionUrl: string | null;
}): RenderedEmail {
  const chrome = CHROME[input.locale];
  const security = NOTIFICATION_EVENTS[input.eventType].category === 'SECURITY';
  const action =
    input.eventType === 'security.invitation'
      ? chrome.activate
      : input.eventType === 'security.password_reset'
        ? chrome.reset
        : chrome.open;
  const footer = security ? chrome.security : chrome.preferences;
  const subject = singleLine(input.title, 200);
  const text = [
    input.body,
    ...(input.actionUrl ? ['', `${action} : ${input.actionUrl}`] : []),
    '',
    '—',
    input.tenantName,
    footer,
  ].join('\n');

  const palette = brandPalette(input.brandColor ?? PLATFORM_COLOR);
  const dir = input.locale === 'ar' ? 'rtl' : 'ltr';
  const paragraphs = input.body
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`,
    )
    .join('');
  const button = input.actionUrl
    ? `<p style="margin:22px 0 6px"><a href="${escapeHtml(input.actionUrl)}" style="display:inline-block;background:${palette.primary};color:${palette.primaryForeground};text-decoration:none;font-weight:600;padding:11px 20px;border-radius:8px">${escapeHtml(action)}</a></p>`
    : '';
  const html = `<!doctype html>
<html lang="${input.locale}" dir="${dir}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f6f7f9;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#111827">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:24px 12px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e5e7eb">
<tr><td style="background:${palette.primary};color:${palette.primaryForeground};padding:16px 24px;font-size:16px;font-weight:600">${escapeHtml(input.tenantName)}</td></tr>
<tr><td style="padding:24px;font-size:15px" dir="${dir}">
<h1 style="margin:0 0 18px;font-size:19px;line-height:1.35">${escapeHtml(subject)}</h1>
${paragraphs}${button}
</td></tr>
<tr><td style="padding:14px 24px;border-top:1px solid #e5e7eb;font-size:12px;color:#6b7280" dir="${dir}">${escapeHtml(footer)}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}
