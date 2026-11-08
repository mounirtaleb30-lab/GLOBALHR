import { describe, expect, it } from 'vitest';
import type { PermissionCode } from '../iam/permissions.js';
import {
  MENU_PAGE_CODES,
  type MenuEntry,
  SYSTEM_PAGES,
  canOpenSystemPage,
  defaultMenu,
  filterMenu,
  menuSchema,
} from './menu.js';

const grants =
  (...permissions: PermissionCode[]) =>
  (p: PermissionCode) =>
    permissions.includes(p);
const modules =
  (...codes: string[]) =>
  (m: string) =>
    codes.includes(m);

describe('catalogue des pages', () => {
  it('épingle Accueil et Mon compte, propose les autres pages', () => {
    expect(MENU_PAGE_CODES).not.toContain('home');
    expect(MENU_PAGE_CODES).not.toContain('account');
    expect(defaultMenu().items).toHaveLength(Object.keys(SYSTEM_PAGES).length - 2);
  });

  it('applique les permissions (au moins une) et le module de la page', () => {
    expect(canOpenSystemPage('tasks', grants(), modules())).toBe(true);
    expect(canOpenSystemPage('users', grants(), modules())).toBe(false);
    expect(canOpenSystemPage('users', grants('iam.user:read'), modules())).toBe(true);
    expect(canOpenSystemPage('builder', grants('builder.menu:manage'), modules())).toBe(false);
    expect(canOpenSystemPage('builder', grants('builder.menu:manage'), modules('builder'))).toBe(
      true,
    );
  });
});

describe('menuSchema', () => {
  const ok = (items: unknown[]) => menuSchema.safeParse({ items }).success;
  it('accepte pages, liens HTTPS et groupes', () => {
    expect(
      ok([
        { type: 'SYSTEM_PAGE', page: 'users' },
        {
          type: 'GROUP',
          labels: { fr: 'Liens' },
          children: [
            { type: 'EXTERNAL_LINK', url: 'https://example.com/a?b=1#c', labels: { fr: 'A' } },
          ],
        },
      ]),
    ).toBe(true);
  });
  it.each([
    ['http', 'http://example.com'],
    ['javascript', 'javascript:alert(1)'],
    ['data', 'data:text/html,x'],
    ['identifiants', 'https://u:p@example.com'],
    ['identifiant seul', 'https://u@example.com/'],
    ['relative', '/app/users'],
  ])('refuse un lien %s', (_l, url) => {
    expect(ok([{ type: 'EXTERNAL_LINK', url, labels: { fr: 'x' } }])).toBe(false);
  });
  it('accepte un @ après le nom d’hôte (chemin), refuse les doublons de page', () => {
    expect(
      ok([{ type: 'EXTERNAL_LINK', url: 'https://example.com/@equipe', labels: { fr: 'x' } }]),
    ).toBe(true);
    expect(
      ok([
        { type: 'SYSTEM_PAGE', page: 'users' },
        { type: 'GROUP', labels: { fr: 'G' }, children: [{ type: 'SYSTEM_PAGE', page: 'users' }] },
      ]),
    ).toBe(false);
  });
});

describe('filterMenu', () => {
  const items: MenuEntry[] = [
    { type: 'SYSTEM_PAGE', page: 'users', labels: { fr: 'Comptes' } },
    { type: 'SYSTEM_PAGE', page: 'tasks', requiredPermission: 'audit.log:read' },
    {
      type: 'GROUP',
      labels: { fr: 'G' },
      children: [
        { type: 'SYSTEM_PAGE', page: 'roles' },
        { type: 'EXTERNAL_LINK', url: 'https://example.com', labels: { fr: 'L' } },
      ],
    },
    { type: 'GROUP', labels: { fr: 'Vide' }, children: [{ type: 'SYSTEM_PAGE', page: 'audit' }] },
  ];

  it('retire les entrées non autorisées, les groupes vides et les permissions exigées', () => {
    expect(filterMenu(items, grants('iam.user:read'), modules())).toEqual([
      { type: 'SYSTEM_PAGE', page: 'users', labels: { fr: 'Comptes' } },
      {
        type: 'GROUP',
        labels: { fr: 'G' },
        children: [{ type: 'EXTERNAL_LINK', url: 'https://example.com', labels: { fr: 'L' } }],
      },
    ]);
  });

  it('une permission exigée s’ajoute à celles de la page (jamais d’élargissement)', () => {
    const result = filterMenu(items, grants('audit.log:read'), modules());
    expect(result.map((e) => (e.type === 'GROUP' ? e.labels.fr : e.type))).toEqual([
      'SYSTEM_PAGE',
      'G',
      'Vide',
    ]);
    expect(result[0]).toEqual({ type: 'SYSTEM_PAGE', page: 'tasks' });
  });
});
