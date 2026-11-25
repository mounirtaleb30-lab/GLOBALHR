// Assistant d'installation GLOBAL HR PLATFORM (ADR-081) — interface sans dépendance.
// Toutes les valeurs venant du serveur sont insérées en texte (textContent), jamais en HTML.

const LANGS = ['fr', 'en', 'ar'];
const store = {
  get(k) {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* stockage indisponible : préférence non conservée */
    }
  },
};

let dict = {};
let lang = 'fr';
const t = (key, vars = {}) => {
  let s = key.split('.').reduce((o, k) => (o && typeof o === 'object' ? o[k] : undefined), dict);
  if (typeof s !== 'string') s = key;
  for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
};

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value') el.value = v;
    else if (k === 'checked') el.checked = !!v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : String(c));
  }
  return el;
}

async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: { 'X-GHR-Installer': '1', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || 'ERROR');
    error.code = data.error || 'ERROR';
    error.field = data.field;
    error.status = res.status;
    throw error;
  }
  return data;
}

const errorText = (e) => {
  const code = e?.code || e?.message || 'ERROR';
  if (code.startsWith('INVALID_') && e.field)
    return t('errors.INVALID', { field: t(`fields.${e.field}`) });
  const known = t(`errors.${code}`);
  return known === `errors.${code}` ? t('errors.ERROR', { code }) : known;
};

function download(name, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

// --- État de l'application ---------------------------------------------------------------------

const app = {
  info: null,
  wizard: { step: 0, checks: null, data: null, errors: {} },
  tab: 'status',
  job: null,
  result: null,
  notice: null,
};

const root = () => document.getElementById('app');

async function setLang(next) {
  lang = LANGS.includes(next) ? next : 'fr';
  const res = await fetch(`i18n/${lang}.json`);
  dict = await res.json();
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.title = t('title');
  for (const b of document.querySelectorAll('.lang button'))
    b.setAttribute('aria-pressed', String(b.dataset.lang === lang));
  store.set('ghr-installer-lang', lang);
  render();
}

async function refresh() {
  app.info = await api('GET', '/api/state');
  render();
}

// --- Journal d'une opération (SSE) -------------------------------------------------------------

function follow(jobId, kind, onEnd) {
  app.job = { id: jobId, kind, status: 'running', lines: [] };
  render();
  const source = new EventSource(`/api/jobs/${jobId}/events`);
  source.addEventListener('line', (e) => {
    app.job.lines.push(JSON.parse(e.data));
    appendLogLine(JSON.parse(e.data));
  });
  source.addEventListener('end', async (e) => {
    source.close();
    const d = JSON.parse(e.data);
    app.job.status = d.status;
    app.job.error = d.error;
    if (d.status === 'success') {
      try {
        const r = await api('GET', `/api/jobs/${jobId}/result`);
        app.result = { kind, ...r.result };
      } catch {
        /* pas de résultat à remettre */
      }
    }
    await refresh().catch(() => render());
    onEnd?.(d);
  });
  source.onerror = () => {
    if (app.job?.status === 'running') {
      source.close();
      setTimeout(() => follow(jobId, kind, onEnd), 3000);
    }
  };
}

async function start(path, body, kind, onEnd) {
  app.notice = null;
  try {
    const { jobId } = await api('POST', path, body);
    follow(jobId, kind, onEnd);
  } catch (e) {
    app.notice = { type: 'error', text: errorText(e), field: e.field };
    render();
  }
}

function lineNode(line) {
  const span = h('span', {}, `${line}\n`);
  if (/\s\d\/\d\s/.test(line)) span.className = 'step';
  if (/✖|ÉCHEC|ERROR|error/.test(line)) span.className = 'fail';
  return span;
}

function appendLogLine(line) {
  const pre = document.querySelector('.log pre');
  if (!pre) return;
  const nearEnd = pre.scrollHeight - pre.scrollTop - pre.clientHeight < 40;
  pre.append(lineNode(line));
  if (nearEnd) pre.scrollTop = pre.scrollHeight;
  updateRailFromLog();
}

function logPanel() {
  const job = app.job;
  if (!job) return null;
  const pre = h('pre', { tabindex: '0', 'aria-label': t('log.title') }, job.lines.map(lineNode));
  queueMicrotask(() => (pre.scrollTop = pre.scrollHeight));
  return h(
    'div',
    { class: `log ${job.status}` },
    h(
      'header',
      {},
      h('span', { class: 'live', 'aria-hidden': 'true' }),
      `${t(`jobs.${job.kind.split(':')[0]}`)} — ${t(`log.${job.status}`)}`,
      job.error ? h('span', {}, ` · ${errorText({ code: job.error })}`) : null,
    ),
    pre,
  );
}

function notice() {
  if (!app.notice) return null;
  return h(
    'div',
    { class: `notice ${app.notice.type}`, role: app.notice.type === 'error' ? 'alert' : 'status' },
    app.notice.text,
  );
}

const running = () => app.job?.status === 'running';

// --- Connexion -------------------------------------------------------------------------------

function loginView() {
  const fromHash = new URLSearchParams(location.hash.slice(1)).get('code') || '';
  const input = h('input', {
    type: 'text',
    id: 'code',
    autocomplete: 'one-time-code',
    autocapitalize: 'characters',
    spellcheck: 'false',
    maxlength: '20',
    value: fromHash,
    required: true,
  });
  const form = h(
    'form',
    {
      class: 'block',
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api('POST', '/api/session', { code: input.value });
          history.replaceState(null, '', location.pathname);
          app.notice = null;
          await refresh();
        } catch (err) {
          app.notice = { type: 'error', text: errorText(err) };
          render();
        }
      },
    },
    h(
      'div',
      { class: 'field code' },
      h('label', { for: 'code' }, t('login.code')),
      input,
      h('span', { class: 'help' }, t('login.help')),
    ),
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn primary', type: 'submit' }, t('login.submit')),
    ),
  );
  if (fromHash) queueMicrotask(() => form.requestSubmit());
  return h(
    'div',
    { class: 'login' },
    h('h2', {}, t('login.title')),
    h('p', { class: 'lead' }, t('login.lead')),
    notice(),
    h('section', { class: 'block' }, form),
  );
}

// --- Assistant d'installation ----------------------------------------------------------------

const STEPS = ['checks', 'config', 'admin', 'review', 'install'];

function defaults() {
  const local = app.info.mode === 'local';
  return {
    domain: local ? 'hr.localhost' : '',
    adminEmail: '',
    acmeEmail: '',
    version: app.info.installerVersion,
    registry: app.info.defaultRegistry,
    registryUser: '',
    registryToken: '',
    recoveryKit: null,
    recoveryKitName: '',
    smtpHost: '',
    smtpPort: '587',
    smtpUser: '',
    smtpPassword: '',
    smtpFrom: '',
    smtpSecure: false,
    backupIntervalHours: '24',
    backupRetentionDays: '14',
    saEmail: '',
    saName: '',
  };
}

function updateRailFromLog() {
  const items = document.querySelectorAll('.rail [data-install-step]');
  if (!items.length || !app.job) return;
  let reached = 0;
  for (const l of app.job.lines) {
    const m = /\s(\d)\/6\s/.exec(l);
    if (m) reached = Number(m[1]);
  }
  for (const li of items) {
    const n = Number(li.dataset.installStep);
    li.classList.toggle('done', n < reached || (app.job.status === 'success' && n <= reached));
    li.classList.toggle('current', n === reached && app.job.status === 'running');
    li.classList.toggle('failed', n === reached && app.job.status === 'failure');
  }
}

function rail() {
  const w = app.wizard;
  const items = STEPS.map((id, i) => {
    const cls = [i < w.step ? 'done' : '', i === w.step ? 'current' : ''].join(' ');
    const canGo = i < w.step && !running() && w.step < 4;
    return h(
      'li',
      { class: cls, 'aria-current': i === w.step ? 'step' : false },
      h('span', { class: 'dot', 'aria-hidden': 'true' }, i < w.step ? '✓' : String(i + 1)),
      canGo
        ? h(
            'button',
            { class: 'label', type: 'button', onclick: () => ((w.step = i), render()) },
            t(`wizard.${id}.title`),
            h('span', { class: 'hint' }, t(`wizard.${id}.hint`)),
          )
        : h(
            'span',
            { class: 'label' },
            t(`wizard.${id}.title`),
            h('span', { class: 'hint' }, t(`wizard.${id}.hint`)),
          ),
    );
  });
  return h('ol', { class: 'rail', 'aria-label': t('wizard.steps') }, items);
}

function field(id, labelKey, input, helpKey) {
  const err = app.wizard.errors[id];
  input.id = id;
  if (err) input.setAttribute('aria-invalid', 'true');
  return h(
    'div',
    { class: `field${err ? ' invalid' : ''}` },
    h('label', { for: id }, t(labelKey)),
    input,
    helpKey ? h('span', { class: 'help' }, t(helpKey)) : null,
    err ? h('span', { class: 'err' }, err) : null,
  );
}

function bound(key, type = 'text', extra = {}) {
  const d = app.wizard.data;
  if (type === 'checkbox')
    return h('input', {
      type,
      checked: d[key],
      onchange: (e) => (d[key] = e.target.checked),
      ...extra,
    });
  return h('input', { type, value: d[key], oninput: (e) => (d[key] = e.target.value), ...extra });
}

async function runChecks() {
  const w = app.wizard;
  w.checks = 'loading';
  render();
  try {
    const { checks } = await api('POST', '/api/checks', { domain: w.data.domain || undefined });
    w.checks = checks;
  } catch (e) {
    w.checks = [];
    app.notice = { type: 'error', text: errorText(e) };
  }
  render();
}

function checksList(checks) {
  const icon = { ok: '✓', warning: '!', error: '✕' };
  return h(
    'ul',
    { class: 'checks' },
    checks.map((c) =>
      h(
        'li',
        { class: `s-${c.status}` },
        h('span', { class: 'status-icon', 'aria-label': t(`status.${c.status}`) }, icon[c.status]),
        h(
          'span',
          {},
          t(`checks.${c.code}.label`, c.values || {}),
          h('span', { class: 'detail' }, t(`checks.${c.code}.${c.status}`, c.values || {})),
        ),
      ),
    ),
  );
}

function stepChecks() {
  const w = app.wizard;
  if (w.checks === null) queueMicrotask(runChecks);
  const list = Array.isArray(w.checks) ? w.checks : [];
  const blocking = list.some((c) => c.status === 'error' && c.code !== 'DNS');
  return [
    h('h2', {}, t('wizard.checks.title')),
    h('p', { class: 'lead' }, t(`wizard.checks.lead_${app.info.mode}`)),
    h(
      'section',
      { class: 'block' },
      w.checks === 'loading' || w.checks === null
        ? h('p', { class: 'muted' }, t('wizard.checks.running'))
        : checksList(list),
    ),
    app.info.mode === 'prod' ? h('p', { class: 'muted small' }, t('wizard.checks.dnsLater')) : null,
    h(
      'div',
      { class: 'actions' },
      h('button', { class: 'btn', type: 'button', onclick: runChecks }, t('actions.recheck')),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          disabled: blocking || !Array.isArray(w.checks),
          onclick: () => ((w.step = 1), render()),
        },
        t('actions.next'),
      ),
    ),
    blocking ? h('p', { class: 'notice error' }, t('wizard.checks.blocking')) : null,
  ];
}

function stepConfig() {
  const prod = app.info.mode === 'prod';
  const d = app.wizard.data;
  return [
    h('h2', {}, t('wizard.config.title')),
    h('p', { class: 'lead' }, t(`wizard.config.lead_${app.info.mode}`)),
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('wizard.config.site')),
      field(
        'domain',
        'fields.domain',
        bound('domain', 'text', {
          placeholder: prod ? 'rh.exemple.ma' : 'hr.localhost',
          dir: 'ltr',
          autocomplete: 'off',
        }),
        prod ? 'help.domainProd' : 'help.domainLocal',
      ),
      field(
        'adminEmail',
        'fields.adminEmail',
        bound('adminEmail', 'email', { dir: 'ltr', autocomplete: 'email' }),
        'help.adminEmail',
      ),
      prod
        ? field(
            'acmeEmail',
            'fields.acmeEmail',
            bound('acmeEmail', 'email', { dir: 'ltr', placeholder: d.adminEmail }),
            'help.acmeEmail',
          )
        : null,
    ),
    prod
      ? h(
          'section',
          { class: 'block' },
          h('h3', {}, t('wizard.config.mail')),
          h('p', { class: 'muted small' }, t('help.smtp')),
          h(
            'div',
            { class: 'row' },
            field('smtpHost', 'fields.smtpHost', bound('smtpHost', 'text', { dir: 'ltr' })),
            field(
              'smtpPort',
              'fields.smtpPort',
              bound('smtpPort', 'number', { min: '1', max: '65535', dir: 'ltr' }),
            ),
          ),
          h(
            'div',
            { class: 'row' },
            field(
              'smtpUser',
              'fields.smtpUser',
              bound('smtpUser', 'text', { dir: 'ltr', autocomplete: 'off' }),
            ),
            field(
              'smtpPassword',
              'fields.smtpPassword',
              bound('smtpPassword', 'password', { autocomplete: 'new-password' }),
            ),
          ),
          field('smtpFrom', 'fields.smtpFrom', bound('smtpFrom', 'email', { dir: 'ltr' })),
          h(
            'label',
            { class: 'check' },
            bound('smtpSecure', 'checkbox'),
            h('span', {}, t('fields.smtpSecure')),
          ),
        )
      : h(
          'section',
          { class: 'block' },
          h('h3', {}, t('wizard.config.mail')),
          h('p', { class: 'muted' }, t('help.mailLocal')),
        ),
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('wizard.config.backups')),
      h(
        'div',
        { class: 'row' },
        field(
          'backupIntervalHours',
          'fields.backupIntervalHours',
          bound('backupIntervalHours', 'number', { min: '1', max: '168' }),
        ),
        field(
          'backupRetentionDays',
          'fields.backupRetentionDays',
          bound('backupRetentionDays', 'number', { min: '1', max: '365' }),
        ),
      ),
    ),
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('wizard.config.images')),
      h('p', { class: 'muted small' }, t('help.images')),
      h(
        'div',
        { class: 'row' },
        field('registry', 'fields.registry', bound('registry', 'text', { dir: 'ltr' })),
        field('version', 'fields.version', bound('version', 'text', { dir: 'ltr' })),
      ),
      h(
        'div',
        { class: 'row' },
        field(
          'registryUser',
          'fields.registryUser',
          bound('registryUser', 'text', { dir: 'ltr', autocomplete: 'off' }),
        ),
        field(
          'registryToken',
          'fields.registryToken',
          bound('registryToken', 'password', { autocomplete: 'off' }),
          'help.registryToken',
        ),
      ),
    ),
    recoveryBlock(),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ((app.wizard.step = 0), render()) },
        t('actions.back'),
      ),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => validateConfig() && ((app.wizard.step = 2), render()),
        },
        t('actions.next'),
      ),
    ),
  ];
}

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
/** Reprise d'une installation perdue : clés lues dans le kit de récupération (local au navigateur) */
function recoveryBlock() {
  const d = app.wizard.data;
  const input = h('input', {
    type: 'file',
    accept: '.json,application/json',
    onchange: async (e) => {
      const file = e.target.files?.[0];
      delete app.wizard.errors.recoveryKit;
      d.recoveryKit = null;
      if (file) {
        try {
          const kit = JSON.parse(await file.text());
          if (!kit.platform_encryption_key || !kit.backup_encryption_key) throw new Error('kit');
          d.recoveryKit = {
            platform_encryption_key: kit.platform_encryption_key,
            backup_encryption_key: kit.backup_encryption_key,
          };
          d.recoveryKitName = file.name;
        } catch {
          app.wizard.errors.recoveryKit = t('errors.recoveryKit');
        }
      }
      render();
    },
  });
  return h(
    'details',
    { class: 'block more', open: !!d.recoveryKit || !!app.wizard.errors.recoveryKit },
    h('summary', {}, t('wizard.config.recovery')),
    h('p', { class: 'muted small' }, t('help.recoveryKit')),
    field('recoveryKit', 'fields.recoveryKit', input),
    d.recoveryKit
      ? h(
          'p',
          { class: 'notice ok' },
          t('wizard.config.recoveryLoaded', { name: d.recoveryKitName }),
        )
      : null,
  );
}

function validateConfig() {
  const d = app.wizard.data;
  const errors = app.wizard.errors.recoveryKit
    ? { recoveryKit: app.wizard.errors.recoveryKit }
    : {};
  const prod = app.info.mode === 'prod';
  if (
    !/^[a-z0-9.-]+$/i.test(d.domain.trim()) ||
    (prod && (!d.domain.includes('.') || /localhost$/.test(d.domain)))
  )
    errors.domain = t('errors.domain');
  if (!EMAIL.test(d.adminEmail.trim())) errors.adminEmail = t('errors.email');
  if (prod && d.acmeEmail && !EMAIL.test(d.acmeEmail.trim())) errors.acmeEmail = t('errors.email');
  if (prod && d.smtpHost && !EMAIL.test(d.smtpFrom.trim())) errors.smtpFrom = t('errors.email');
  if (d.registryToken && !d.registryUser.trim()) errors.registryUser = t('errors.required');
  app.wizard.errors = errors;
  if (Object.keys(errors).length) render();
  return !Object.keys(errors).length;
}

function stepAdmin() {
  const d = app.wizard.data;
  if (!d.saEmail) d.saEmail = d.adminEmail;
  return [
    h('h2', {}, t('wizard.admin.title')),
    h('p', { class: 'lead' }, t('wizard.admin.lead')),
    h(
      'section',
      { class: 'block' },
      field('saEmail', 'fields.saEmail', bound('saEmail', 'email', { dir: 'ltr' })),
      field('saName', 'fields.saName', bound('saName', 'text', { autocomplete: 'name' })),
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ((app.wizard.step = 1), render()) },
        t('actions.back'),
      ),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => {
            const errors = {};
            if (!EMAIL.test(d.saEmail.trim())) errors.saEmail = t('errors.email');
            if (!d.saName.trim()) errors.saName = t('errors.required');
            app.wizard.errors = errors;
            if (!Object.keys(errors).length) app.wizard.step = 3;
            render();
          },
        },
        t('actions.next'),
      ),
    ),
  ];
}

function installBody() {
  const d = app.wizard.data;
  const prod = app.info.mode === 'prod';
  return {
    domain: d.domain.trim(),
    adminEmail: d.adminEmail.trim(),
    acmeEmail: prod ? d.acmeEmail.trim() || d.adminEmail.trim() : undefined,
    version: d.version.trim(),
    registry: d.registry.trim(),
    registryUser: d.registryUser.trim(),
    registryToken: d.registryToken || undefined,
    smtp:
      prod && d.smtpHost
        ? {
            host: d.smtpHost.trim(),
            port: Number(d.smtpPort),
            user: d.smtpUser.trim(),
            secure: d.smtpSecure,
            from: d.smtpFrom.trim(),
          }
        : null,
    smtpPassword: prod && d.smtpHost ? d.smtpPassword : undefined,
    backupIntervalHours: Number(d.backupIntervalHours),
    backupRetentionDays: Number(d.backupRetentionDays),
    superAdmin: { email: d.saEmail.trim(), name: d.saName.trim() },
    recoveryKit: d.recoveryKit || undefined,
  };
}

function stepReview() {
  const b = installBody();
  const rows = [
    ['fields.domain', b.domain],
    ['fields.adminEmail', b.adminEmail],
    ...(b.acmeEmail ? [['fields.acmeEmail', b.acmeEmail]] : []),
    [
      'wizard.config.mail',
      app.info.mode === 'local'
        ? t('review.mailpit')
        : b.smtp
          ? `${b.smtp.host}:${b.smtp.port}`
          : t('review.noMail'),
    ],
    [
      'wizard.config.backups',
      t('review.backups', { h: b.backupIntervalHours, d: b.backupRetentionDays }),
    ],
    [
      'wizard.config.images',
      b.registry === 'local' ? t('review.localImages') : `${b.registry} · ${b.version}`,
    ],
    ['fields.saEmail', `${b.superAdmin.name} <${b.superAdmin.email}>`],
    ...(b.recoveryKit ? [['wizard.config.recovery', t('review.recovery')]] : []),
  ];
  return [
    h('h2', {}, t('wizard.review.title')),
    h('p', { class: 'lead' }, t('wizard.review.lead')),
    notice(),
    h(
      'section',
      { class: 'block' },
      h(
        'dl',
        { class: 'summary' },
        rows.map(([k, v]) => [h('dt', {}, t(k)), h('dd', { dir: 'auto' }, v)]),
      ),
    ),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ((app.wizard.step = 2), render()) },
        t('actions.back'),
      ),
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          onclick: () => {
            app.wizard.step = 4;
            start('/api/install', installBody(), 'install');
          },
        },
        t('actions.install'),
      ),
    ),
  ];
}

function superAdminCard(result) {
  return h(
    'section',
    { class: 'block' },
    h('h3', {}, t('result.superadmin', { email: result.email })),
    h('p', { class: 'muted' }, t('result.passwordOnce')),
    h(
      'div',
      { class: 'secret' },
      h('code', {}, result.temporaryPassword),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: async (e) => {
            try {
              await navigator.clipboard.writeText(result.temporaryPassword);
              e.target.textContent = t('actions.copied');
            } catch {
              /* copie manuelle */
            }
          },
        },
        t('actions.copy'),
      ),
      h(
        'button',
        { class: 'btn', type: 'button', onclick: () => ((app.result = null), render()) },
        t('actions.noted'),
      ),
    ),
    h('p', { class: 'small muted' }, t('result.mfa')),
  );
}

function stepInstall() {
  const job = app.job;
  const installRail = h(
    'ol',
    { class: 'rail' },
    [1, 2, 3, 4, 5, 6].map((n) =>
      h(
        'li',
        { 'data-install-step': String(n) },
        h('span', { class: 'dot', 'aria-hidden': 'true' }, String(n)),
        h('span', { class: 'label' }, t(`install.s${n}`)),
      ),
    ),
  );
  queueMicrotask(updateRailFromLog);
  const failed = job?.status === 'failure';
  return [
    h(
      'h2',
      {},
      t(job?.status === 'success' ? 'install.done' : failed ? 'install.failed' : 'install.title'),
    ),
    h('p', { class: 'lead' }, t(failed ? 'install.failedLead' : 'install.lead')),
    notice(),
    job?.status === 'success' && app.result?.temporaryPassword ? superAdminCard(app.result) : null,
    job?.status === 'success'
      ? h(
          'div',
          { class: 'actions mb' },
          h(
            'a',
            { class: 'btn primary', href: siteUrl(), target: '_blank', rel: 'noopener' },
            t('install.open'),
          ),
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () => (
                (app.job = null),
                (app.wizard.step = 0),
                (app.tab = 'status'),
                render()
              ),
            },
            t('install.console'),
          ),
        )
      : null,
    h('section', { class: 'block' }, installRail),
    logPanel(),
    failed
      ? h(
          'div',
          { class: 'actions' },
          h(
            'button',
            {
              class: 'btn',
              type: 'button',
              onclick: () => ((app.wizard.step = 3), (app.job = null), render()),
            },
            t('actions.back'),
          ),
          h(
            'button',
            { class: 'btn', type: 'button', onclick: diagnostic },
            t('actions.diagnostic'),
          ),
        )
      : null,
  ];
}

function wizardView() {
  const w = app.wizard;
  if (!w.data) w.data = defaults();
  const body = [stepChecks, stepConfig, stepAdmin, stepReview, stepInstall][w.step]();
  return h(
    'div',
    { class: 'shell' },
    h('nav', {}, rail()),
    h('main', {}, w.step < 3 ? notice() : null, body),
  );
}

// --- Console d'exploitation (installation existante) ------------------------------------------

const TABS = ['status', 'update', 'backups', 'accounts', 'settings', 'diagnostic', 'uninstall'];

function siteUrl() {
  const c = app.info.state?.config;
  return c ? `https://${c.domain}` : '';
}

async function diagnostic() {
  try {
    const report = await api('GET', '/api/diagnostic');
    download(`ghr-diagnostic-${new Date().toISOString().slice(0, 10)}.json`, report);
  } catch (e) {
    app.notice = { type: 'error', text: errorText(e) };
    render();
  }
}

/** Taille lisible selon la langue (Ko / Mo / Go) */
function formatSize(bytes) {
  const units = ['kb', 'mb', 'gb'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const n = new Intl.NumberFormat(lang, { maximumFractionDigits: value < 10 ? 1 : 0 }).format(
    value,
  );
  return t(`units.${units[unit]}`, { n });
}

function pill(s) {
  // Tâche ponctuelle terminée normalement (migrations, dépôt des secrets) : état « terminé »
  const done = s.state === 'exited' && s.exitCode === 0;
  const value = done ? 'done' : s.health || s.state;
  const cls =
    s.health === 'healthy' || (s.state === 'running' && !s.health) || done
      ? 'ok'
      : s.health === 'starting'
        ? 'warn'
        : 'bad';
  return h(
    'span',
    { class: `pill ${cls}` },
    t(`state.${value}`) === `state.${value}` ? value : t(`state.${value}`),
  );
}

function tabStatus() {
  const el = h('section', { class: 'block' }, h('p', { class: 'muted' }, t('console.loading')));
  api('GET', '/api/status')
    .then(({ services }) => {
      el.replaceChildren(
        h('h3', {}, t('console.services')),
        h(
          'div',
          { class: 'table-wrap' },
          h(
            'table',
            { class: 'services' },
            h(
              'thead',
              {},
              h('tr', {}, h('th', {}, t('console.service')), h('th', {}, t('console.state'))),
            ),
            h(
              'tbody',
              {},
              services.map((s) =>
                h('tr', {}, h('td', { class: 'ltr' }, s.service), h('td', {}, pill(s))),
              ),
            ),
          ),
        ),
      );
    })
    .catch((e) => el.replaceChildren(h('p', { class: 'notice error' }, errorText(e))));
  const s = app.info.state;
  const local = s.config.mode === 'local';
  return [
    h('h2', {}, t('console.status.title')),
    h(
      'p',
      { class: 'lead' },
      t('console.status.lead', {
        version: s.installedVersion,
        date: new Date(s.installedAt).toLocaleDateString(lang),
      }),
    ),
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('console.links')),
      h(
        'dl',
        { class: 'summary' },
        h('dt', {}, t('console.site')),
        h(
          'dd',
          {},
          h('a', { href: siteUrl(), target: '_blank', rel: 'noopener', class: 'ltr' }, siteUrl()),
        ),
        h('dt', {}, 'Grafana'),
        h(
          'dd',
          { class: 'ltr' },
          local ? 'http://127.0.0.1:3001' : t('console.tunnel', { port: 3001 }),
        ),
        local
          ? [
              h('dt', {}, t('console.mailbox')),
              h(
                'dd',
                {},
                h(
                  'a',
                  {
                    href: `https://mail.${s.config.domain}`,
                    target: '_blank',
                    rel: 'noopener',
                    class: 'ltr',
                  },
                  `https://mail.${s.config.domain}`,
                ),
              ),
            ]
          : null,
        h('dt', {}, t('console.superadmin')),
        h('dd', { class: 'ltr' }, s.superAdminEmail || '—'),
      ),
    ),
    el,
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('console.recovery.title')),
      h('p', { class: 'muted' }, t('console.recovery.lead')),
      h(
        'button',
        {
          class: 'btn',
          type: 'button',
          onclick: async () => {
            if (!confirm(t('console.recovery.confirm'))) return;
            try {
              const kit = await api('POST', '/api/recovery-kit');
              download(`ghr-recovery-kit-${kit.domain}.json`, kit);
            } catch (e) {
              app.notice = { type: 'error', text: errorText(e) };
              render();
            }
          },
        },
        t('console.recovery.download'),
      ),
    ),
    local
      ? h(
          'section',
          { class: 'block' },
          h('h3', {}, t('console.localCa.title')),
          h('p', { class: 'muted' }, t('console.localCa.lead')),
          h(
            'p',
            {},
            h('code', { class: 'ltr' }, 'certutil -user -addstore Root ghr-local-root.crt'),
          ),
          h(
            'a',
            { class: 'btn', href: '/api/local-ca', download: 'ghr-local-root.crt' },
            t('console.localCa.download'),
          ),
        )
      : null,
    h('section', { class: 'block' }, h('h3', {}, t('console.history')), historyList(s.history)),
  ];
}

function historyList(history) {
  if (!history?.length) return h('p', { class: 'muted' }, '—');
  return h(
    'ul',
    { class: 'checks' },
    history
      .slice(0, 12)
      .map((e) =>
        h(
          'li',
          { class: e.outcome === 'success' ? 's-ok' : 's-error' },
          h(
            'span',
            { class: 'status-icon', 'aria-hidden': 'true' },
            e.outcome === 'success' ? '✓' : '✕',
          ),
          h(
            'span',
            {},
            `${t(`jobs.${e.action}`)}${e.version ? ` · ${e.version}` : ''}`,
            h(
              'span',
              { class: 'detail' },
              `${new Date(e.at).toLocaleString(lang)}${e.detail ? ` · ${e.detail}` : ''}`,
            ),
          ),
        ),
      ),
  );
}

function tabUpdate() {
  const s = app.info.state;
  const input = h('input', {
    type: 'text',
    id: 'target-version',
    value: app.info.installerVersion,
    dir: 'ltr',
  });
  return [
    h('h2', {}, t('console.update.title')),
    h('p', { class: 'lead' }, t('console.update.lead')),
    h(
      'section',
      { class: 'block' },
      h(
        'dl',
        { class: 'summary' },
        h('dt', {}, t('console.update.current')),
        h('dd', { class: 'ltr' }, s.installedVersion),
        h('dt', {}, t('console.update.offered')),
        h('dd', { class: 'ltr' }, app.info.installerVersion),
      ),
      h(
        'div',
        { class: 'field mt' },
        h('label', { for: 'target-version' }, t('console.update.target')),
        input,
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: running(),
            onclick: () => start('/api/update', { version: input.value.trim() }, 'update'),
          },
          t('console.update.run'),
        ),
      ),
    ),
  ];
}

function tabBackups() {
  const list = h('section', { class: 'block' }, h('p', { class: 'muted' }, t('console.loading')));
  api('GET', '/api/backups')
    .then(({ backups }) => {
      list.replaceChildren(
        h('h3', {}, t('console.backups.available')),
        backups.length
          ? h(
              'div',
              { class: 'table-wrap' },
              h(
                'table',
                { class: 'services' },
                h(
                  'thead',
                  {},
                  h(
                    'tr',
                    {},
                    h('th', {}, t('console.backups.date')),
                    h('th', {}, t('console.backups.size')),
                    h('th', {}, ''),
                  ),
                ),
                h(
                  'tbody',
                  {},
                  backups.map((b) =>
                    h(
                      'tr',
                      {},
                      h('td', {}, new Date(b.date).toLocaleString(lang)),
                      h('td', {}, formatSize(b.size)),
                      h(
                        'td',
                        {},
                        h(
                          'button',
                          {
                            class: 'btn danger',
                            type: 'button',
                            disabled: running(),
                            onclick: () => {
                              const typed = prompt(t('console.backups.confirm', { name: b.name }));
                              if (typed === null) return;
                              start(
                                '/api/restore',
                                { name: b.name, confirm: typed.trim() },
                                'restore',
                              );
                            },
                          },
                          t('console.backups.restore'),
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            )
          : h('p', { class: 'muted' }, t('console.backups.none')),
      );
    })
    .catch((e) => list.replaceChildren(h('p', { class: 'notice error' }, errorText(e))));
  const c = app.info.state.config;
  return [
    h('h2', {}, t('console.backups.title')),
    h(
      'p',
      { class: 'lead' },
      t('console.backups.lead', { h: c.backupIntervalHours, d: c.backupRetentionDays }),
    ),
    h(
      'div',
      { class: 'actions mb' },
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          disabled: running(),
          onclick: () => start('/api/backup', {}, 'backup', () => render()),
        },
        t('console.backups.now'),
      ),
    ),
    list,
  ];
}

function tabAccounts() {
  const email = h('input', { type: 'email', id: 'sa-email', dir: 'ltr' });
  const name = h('input', { type: 'text', id: 'sa-name' });
  const resetEmail = h('input', {
    type: 'email',
    id: 'sa-reset',
    dir: 'ltr',
    value: app.info.state.superAdminEmail || '',
  });
  return [
    h('h2', {}, t('console.accounts.title')),
    h('p', { class: 'lead' }, t('console.accounts.lead')),
    app.result?.temporaryPassword ? superAdminCard(app.result) : null,
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('console.accounts.create')),
      h(
        'div',
        { class: 'row' },
        h('div', { class: 'field' }, h('label', { for: 'sa-email' }, t('fields.saEmail')), email),
        h('div', { class: 'field' }, h('label', { for: 'sa-name' }, t('fields.saName')), name),
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn primary',
            type: 'button',
            disabled: running(),
            onclick: () =>
              start('/api/superadmin', { email: email.value, name: name.value }, 'superadmin'),
          },
          t('console.accounts.createRun'),
        ),
      ),
    ),
    h(
      'section',
      { class: 'block' },
      h('h3', {}, t('console.accounts.reset')),
      h('p', { class: 'muted small' }, t('console.accounts.resetLead')),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'sa-reset' }, t('fields.saEmail')),
        resetEmail,
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn',
            type: 'button',
            disabled: running(),
            onclick: () =>
              start('/api/superadmin', { email: resetEmail.value, reset: true }, 'superadmin'),
          },
          t('console.accounts.resetRun'),
        ),
      ),
    ),
  ];
}

function tabSettings() {
  const c = app.info.state.config;
  const prod = c.mode === 'prod';
  const v = {
    domain: c.domain,
    adminEmail: c.adminEmail,
    backupIntervalHours: String(c.backupIntervalHours),
    backupRetentionDays: String(c.backupRetentionDays),
    smtpHost: c.smtp?.host || '',
    smtpPort: String(c.smtp?.port || 587),
    smtpUser: c.smtp?.user || '',
    smtpFrom: c.smtp?.from || '',
    smtpSecure: !!c.smtp?.secure,
    smtpPassword: '',
  };
  const inp = (k, type = 'text', extra = {}) =>
    type === 'checkbox'
      ? h('input', {
          type,
          id: `set-${k}`,
          checked: v[k],
          onchange: (e) => (v[k] = e.target.checked),
        })
      : h('input', {
          type,
          id: `set-${k}`,
          value: v[k],
          oninput: (e) => (v[k] = e.target.value),
          ...extra,
        });
  const f = (k, label, type, extra) =>
    h('div', { class: 'field' }, h('label', { for: `set-${k}` }, t(label)), inp(k, type, extra));
  return [
    h('h2', {}, t('console.settings.title')),
    h('p', { class: 'lead' }, t('console.settings.lead')),
    h(
      'section',
      { class: 'block' },
      f('domain', 'fields.domain', 'text', { dir: 'ltr' }),
      f('adminEmail', 'fields.adminEmail', 'email', { dir: 'ltr' }),
      h(
        'div',
        { class: 'row' },
        f('backupIntervalHours', 'fields.backupIntervalHours', 'number'),
        f('backupRetentionDays', 'fields.backupRetentionDays', 'number'),
      ),
    ),
    prod
      ? h(
          'section',
          { class: 'block' },
          h('h3', {}, t('wizard.config.mail')),
          h(
            'div',
            { class: 'row' },
            f('smtpHost', 'fields.smtpHost', 'text', { dir: 'ltr' }),
            f('smtpPort', 'fields.smtpPort', 'number'),
          ),
          h(
            'div',
            { class: 'row' },
            f('smtpUser', 'fields.smtpUser', 'text', { dir: 'ltr' }),
            f('smtpPassword', 'fields.smtpPasswordKeep', 'password', {
              autocomplete: 'new-password',
            }),
          ),
          f('smtpFrom', 'fields.smtpFrom', 'email', { dir: 'ltr' }),
          h(
            'label',
            { class: 'check' },
            inp('smtpSecure', 'checkbox'),
            h('span', {}, t('fields.smtpSecure')),
          ),
        )
      : null,
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        {
          class: 'btn primary',
          type: 'button',
          disabled: running(),
          onclick: () =>
            start(
              '/api/reconfigure',
              {
                domain: v.domain.trim(),
                adminEmail: v.adminEmail.trim(),
                backupIntervalHours: Number(v.backupIntervalHours),
                backupRetentionDays: Number(v.backupRetentionDays),
                ...(prod
                  ? {
                      smtp: v.smtpHost
                        ? {
                            host: v.smtpHost.trim(),
                            port: Number(v.smtpPort),
                            user: v.smtpUser.trim(),
                            secure: v.smtpSecure,
                            from: v.smtpFrom.trim(),
                          }
                        : null,
                      smtpPassword: v.smtpPassword || undefined,
                    }
                  : {}),
              },
              'reconfigure',
            ),
        },
        t('console.settings.apply'),
      ),
    ),
  ];
}

function tabDiagnostic() {
  return [
    h('h2', {}, t('console.diagnostic.title')),
    h('p', { class: 'lead' }, t('console.diagnostic.lead')),
    h(
      'div',
      { class: 'actions' },
      h(
        'button',
        { class: 'btn primary', type: 'button', onclick: diagnostic },
        t('actions.diagnostic'),
      ),
    ),
  ];
}

function tabUninstall() {
  const keep = h('input', { type: 'checkbox', id: 'keep', checked: true });
  const confirmInput = h('input', {
    type: 'text',
    id: 'confirm-ghr',
    dir: 'ltr',
    autocomplete: 'off',
  });
  return [
    h('h2', {}, t('console.uninstall.title')),
    h('p', { class: 'lead' }, t('console.uninstall.lead')),
    h(
      'section',
      { class: 'block' },
      h('label', { class: 'check' }, keep, h('span', {}, t('console.uninstall.keep'))),
      h('p', { class: 'notice warn' }, t('console.uninstall.warning')),
      h(
        'div',
        { class: 'field' },
        h('label', { for: 'confirm-ghr' }, t('console.uninstall.confirm')),
        confirmInput,
      ),
      h(
        'div',
        { class: 'actions' },
        h(
          'button',
          {
            class: 'btn danger',
            type: 'button',
            disabled: running(),
            onclick: () =>
              start(
                '/api/uninstall',
                { keepData: keep.checked, confirm: confirmInput.value.trim() },
                'uninstall',
              ),
          },
          t('console.uninstall.run'),
        ),
      ),
    ),
  ];
}

function consoleView() {
  const body = {
    status: tabStatus,
    update: tabUpdate,
    backups: tabBackups,
    accounts: tabAccounts,
    settings: tabSettings,
    diagnostic: tabDiagnostic,
    uninstall: tabUninstall,
  }[app.tab]();
  const showResult = app.result?.temporaryPassword && app.tab !== 'accounts';
  return h(
    'div',
    { class: 'shell' },
    h(
      'nav',
      { 'aria-label': t('console.menu') },
      h(
        'ul',
        { class: 'tabs' },
        TABS.map((id) =>
          h(
            'li',
            {},
            h(
              'button',
              {
                type: 'button',
                class: id === 'uninstall' ? 'danger' : '',
                'aria-current': app.tab === id ? 'page' : false,
                onclick: () => ((app.tab = id), (app.notice = null), render()),
              },
              t(`console.tabs.${id}`),
            ),
          ),
        ),
        h(
          'li',
          { class: 'mt' },
          h('button', { type: 'button', onclick: finish }, t('actions.finish')),
        ),
      ),
    ),
    h('main', {}, notice(), showResult ? superAdminCard(app.result) : null, body, logPanel()),
  );
}

async function finish() {
  if (running()) return;
  if (!confirm(t('actions.finishConfirm'))) return;
  await api('POST', '/api/shutdown').catch(() => undefined);
  root().replaceChildren(
    h(
      'div',
      { class: 'login' },
      h('h2', {}, t('finished.title')),
      h('p', { class: 'lead' }, t('finished.lead')),
    ),
  );
}

// --- Poste de développeur --------------------------------------------------------------------

const devState = { steps: null, localDatabase: false };

async function loadDev() {
  devState.steps = (await api('GET', '/api/dev/status')).steps;
  render();
}

function devView() {
  if (!devState.steps) {
    queueMicrotask(() =>
      loadDev().catch((e) => ((app.notice = { type: 'error', text: errorText(e) }), render())),
    );
    return h(
      'div',
      { class: 'shell single' },
      h('main', {}, notice(), h('p', { class: 'muted' }, t('console.loading'))),
    );
  }
  const steps = devState.steps;
  const tools = steps.find((s) => s.id === 'tools');
  return h(
    'div',
    { class: 'shell' },
    h(
      'nav',
      {},
      h(
        'ol',
        { class: 'rail' },
        steps.map((s, i) =>
          h(
            'li',
            { class: s.done ? 'done' : '' },
            h('span', { class: 'dot', 'aria-hidden': 'true' }, s.done ? '✓' : String(i + 1)),
            h(
              'span',
              { class: 'label' },
              t(`dev.${s.id}.title`),
              h('span', { class: 'hint' }, s.done ? t('dev.done') : t('dev.todo')),
            ),
          ),
        ),
      ),
    ),
    h(
      'main',
      {},
      h('h2', {}, t('dev.title')),
      h('p', { class: 'lead' }, t('dev.lead')),
      notice(),
      h(
        'section',
        { class: 'block' },
        h('h3', {}, t('dev.tools.title')),
        h(
          'dl',
          { class: 'summary' },
          Object.entries(tools.values).map(([k, v]) => [
            h('dt', {}, k),
            h('dd', { class: 'ltr' }, v),
          ]),
        ),
        h(
          'div',
          { class: 'actions' },
          tools.values.git === '—'
            ? h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  disabled: running(),
                  onclick: () => start('/api/dev/tool', { name: 'git' }, 'dev', loadDev),
                },
                t('dev.installGit'),
              )
            : null,
          tools.values.docker === '—'
            ? h(
                'button',
                {
                  class: 'btn',
                  type: 'button',
                  disabled: running(),
                  onclick: () => start('/api/dev/tool', { name: 'docker' }, 'dev', loadDev),
                },
                t('dev.installDocker'),
              )
            : null,
        ),
      ),
      h(
        'section',
        { class: 'block' },
        h(
          'label',
          { class: 'check' },
          h('input', {
            type: 'checkbox',
            checked: devState.localDatabase,
            onchange: (e) => (devState.localDatabase = e.target.checked),
          }),
          h('span', {}, t('dev.localDatabase')),
        ),
        h('p', { class: 'muted small' }, t('dev.localDatabaseHelp')),
      ),
      steps
        .filter((s) => s.id !== 'tools')
        .map((s) =>
          h(
            'section',
            { class: 'block' },
            h('h3', {}, `${t(`dev.${s.id}.title`)}${s.done ? ` — ${t('dev.done')}` : ''}`),
            h('p', { class: 'muted' }, t(`dev.${s.id}.lead`)),
            h(
              'div',
              { class: 'actions' },
              h(
                'button',
                {
                  class: s.done ? 'btn' : 'btn primary',
                  type: 'button',
                  disabled: running(),
                  onclick: () =>
                    start(
                      '/api/dev/step',
                      { id: s.id, localDatabase: devState.localDatabase },
                      'dev',
                      loadDev,
                    ),
                },
                s.done ? t('dev.rerun') : t('dev.run'),
              ),
            ),
          ),
        ),
      logPanel(),
      h(
        'div',
        { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: finish }, t('actions.finish')),
      ),
    ),
  );
}

// --- Rendu -------------------------------------------------------------------------------------

function render() {
  if (!dict.title || !app.info) return;
  const target = document.getElementById('target');
  document.getElementById('subtitle').textContent = t('subtitle', {
    version: app.info.installerVersion,
  });
  target.hidden = false;
  target.textContent = t(`targets.${app.info.mode}`);
  let view;
  if (!app.info.authenticated) view = loginView();
  else if (app.info.mode === 'dev') view = devView();
  else if (
    app.info.state?.installedVersion &&
    !(app.wizard.step === 4 && app.job?.kind === 'install')
  )
    view = consoleView();
  else view = wizardView();
  root().replaceChildren(view);
}

for (const b of document.querySelectorAll('.lang button'))
  b.addEventListener('click', () => setLang(b.dataset.lang));

(async () => {
  const preferred = store.get('ghr-installer-lang') || (navigator.language || 'fr').slice(0, 2);
  try {
    app.info = await api('GET', '/api/state');
    // Opération en cours (page rechargée) : reprise du journal
    if (app.info.job?.status === 'running') {
      if (app.info.job.kind === 'install') app.wizard.step = 4;
      follow(app.info.job.id, app.info.job.kind);
    }
  } catch {
    app.info = { authenticated: false, mode: 'prod', installerVersion: '' };
  }
  await setLang(LANGS.includes(preferred) ? preferred : 'fr');
})();
