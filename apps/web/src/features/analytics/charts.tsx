'use client';

import { useId, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Graphiques du tableau de bord (ADR-077) — SVG sans dépendance. Chaque graphique prend la
 * couleur de son domaine ; la référence (N-1 ou période précédente) reste en gris de retrait ;
 * traits de 2 px, lavis à ~10 %, barres fines arrondies côté valeur, info-bulle au survol,
 * valeurs toujours dans l'encre du texte (jamais dans la couleur de la série).
 */
const REFERENCE = 'var(--color-muted-foreground)';
const GRID = 'var(--color-border)';

/** Courbe d'une tuile : lavis dégradé, trait, point final */
export function Sparkline({
  values,
  label,
  color,
  height = 40,
  className,
}: {
  values: (number | null)[];
  label: string;
  color: string;
  height?: number;
  className?: string;
}) {
  const gradient = useId();
  const points = values.map((v, i) => [i, v] as const).filter(([, v]) => v !== null) as [
    number,
    number,
  ][];
  const flat = points.every(([, v]) => v === points[0]![1]);
  // Moins de deux points, ou aucune variation : aucune tendance à montrer
  if (points.length < 2 || flat) return <div style={{ height }} aria-hidden />;
  const W = 240;
  const H = height;
  const min = Math.min(...points.map(([, v]) => v));
  const max = Math.max(...points.map(([, v]) => v));
  const x = (i: number) => 3 + (i / Math.max(1, values.length - 1)) * (W - 8);
  const y = (v: number) => (max === min ? H / 2 : H - 4 - ((v - min) / (max - min)) * (H - 10));
  const line = points
    .map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join('');
  const [fi] = points[0]!;
  const [li, lv] = points[points.length - 1]!;
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      preserveAspectRatio="none"
      className={cn('block w-full overflow-visible', className)}
      style={{ height }}
      role="img"
      aria-label={label}
    >
      <defs>
        <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.28} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path
        d={`${line}L${x(li).toFixed(1)},${H}L${x(fi).toFixed(1)},${H}Z`}
        fill={`url(#${gradient})`}
      />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth={2}
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
      <circle
        cx={x(li)}
        cy={y(lv)}
        r={3.5}
        fill={color}
        stroke="var(--color-card)"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** Évolution mensuelle : période (couleur du domaine) et référence (gris), info-bulle */
export function TrendChart({
  series,
  format,
  monthLabel,
  labels,
  color,
  integer = false,
}: {
  series: { month: string; value: number | null; previous: number | null }[];
  format: (v: number | null) => string;
  monthLabel: (m: string) => string;
  labels: { current: string; reference: string | null };
  color: string;
  /** Valeurs entières (effectifs, nombres) : graduations entières */
  integer?: boolean;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const clip = useId();
  const wash = useId();
  const W = 640;
  const H = 220;
  const pad = { l: 56, r: 12, t: 12, b: 28 };
  const all = series.flatMap((s) => [s.value, s.previous]).filter((v): v is number => v !== null);
  if (!all.length) return null;
  const scale = niceScale(Math.min(0, ...all), Math.max(...all), integer);
  const { min, max } = scale;
  const n = series.length;
  const x = (i: number) =>
    pad.l + (n === 1 ? (W - pad.l - pad.r) / 2 : (i / (n - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const path = (key: 'value' | 'previous') =>
    series
      .map((s, i) => [i, s[key]] as const)
      .filter(([, v]) => v !== null)
      .map(([i, v], k) => `${k ? 'L' : 'M'}${x(i).toFixed(1)},${y(v!).toFixed(1)}`)
      .join('');
  const ticks = scale.ticks;
  const every = Math.max(1, Math.ceil(n / 8));
  const current = path('value');
  const reference = labels.reference ? path('previous') : '';
  const first = series.findIndex((s) => s.value !== null);
  const last = series.map((s) => s.value !== null).lastIndexOf(true);
  const base = y(Math.max(min, 0));
  const h = hover === null ? null : series[hover];
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-4 text-xs text-muted-foreground" aria-hidden>
        <span className="flex items-center gap-1.5">
          <span className="h-0.5 w-4 rounded-full" style={{ background: color }} />
          {labels.current}
        </span>
        {labels.reference && (
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: REFERENCE }} />
            {labels.reference}
          </span>
        )}
      </div>
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full touch-none select-none"
          role="img"
          aria-label={labels.current}
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const box = e.currentTarget.getBoundingClientRect();
            const px = ((e.clientX - box.left) / box.width) * W;
            const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (n - 1));
            setHover(Math.min(n - 1, Math.max(0, n === 1 ? 0 : i)));
          }}
        >
          <defs>
            <clipPath id={clip}>
              <rect x={pad.l} y={pad.t} width={W - pad.l - pad.r} height={H - pad.t - pad.b} />
            </clipPath>
            <linearGradient id={wash} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.22} />
              <stop offset="100%" stopColor={color} stopOpacity={0.02} />
            </linearGradient>
          </defs>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={GRID} strokeWidth={1} />
              <text
                x={pad.l - 6}
                y={y(t) + 3}
                textAnchor="end"
                className="fill-muted-foreground text-[10px] tabular-nums"
              >
                {format(t)}
              </text>
            </g>
          ))}
          {series.map((s, i) =>
            (i % every === 0 && n - 1 - i >= every) || i === n - 1 ? (
              <text
                key={s.month}
                x={x(i)}
                y={H - 8}
                textAnchor={n > 1 && i === n - 1 ? 'end' : n > 1 && i === 0 ? 'start' : 'middle'}
                className="fill-muted-foreground text-[10px]"
              >
                {monthLabel(s.month)}
              </text>
            ) : null,
          )}
          <g clipPath={`url(#${clip})`}>
            {current && first >= 0 && (
              <path
                d={`${current}L${x(last).toFixed(1)},${base.toFixed(1)}L${x(first).toFixed(1)},${base.toFixed(1)}Z`}
                fill={`url(#${wash})`}
              />
            )}
            {reference && (
              <path
                d={reference}
                fill="none"
                stroke={REFERENCE}
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={0.7}
              />
            )}
            <path
              d={current}
              fill="none"
              stroke={color}
              strokeWidth={2.5}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </g>
          {hover !== null && h && (
            <g>
              <line
                x1={x(hover)}
                x2={x(hover)}
                y1={pad.t}
                y2={H - pad.b}
                stroke={GRID}
                strokeWidth={1}
              />
              {labels.reference && h.previous !== null && (
                <circle
                  cx={x(hover)}
                  cy={y(h.previous)}
                  r={4}
                  fill={REFERENCE}
                  stroke="var(--color-card)"
                  strokeWidth={2}
                />
              )}
              {h.value !== null && (
                <circle
                  cx={x(hover)}
                  cy={y(h.value)}
                  r={5}
                  fill={color}
                  stroke="var(--color-card)"
                  strokeWidth={2}
                />
              )}
            </g>
          )}
        </svg>
        {hover !== null && h && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded-lg border bg-card px-2.5 py-1.5 text-xs shadow-lg"
            style={{
              left: `${(x(hover) / W) * 100}%`,
              transform: hover > n / 2 ? 'translateX(calc(-100% - 10px))' : 'translateX(10px)',
            }}
          >
            <p className="font-medium text-foreground">{monthLabel(h.month)}</p>
            <p className="flex items-center gap-1.5 tabular-nums text-foreground">
              <span className="size-2 rounded-full" style={{ background: color }} aria-hidden />
              {labels.current} : {format(h.value)}
            </p>
            {labels.reference && (
              <p className="flex items-center gap-1.5 tabular-nums text-muted-foreground">
                <span
                  className="size-2 rounded-full"
                  style={{ background: REFERENCE }}
                  aria-hidden
                />
                {labels.reference} : {format(h.previous)}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Répartition : barres horizontales classées, couleur du domaine ; clic = détail du groupe */
export function BarList({
  rows,
  format,
  onSelect,
  selected,
  color,
}: {
  rows: { key: string; label: string; value: number | null; hint?: string }[];
  format: (v: number | null) => string;
  onSelect?: (key: string) => void;
  selected?: string | null;
  color: string;
}) {
  const max = Math.max(0, ...rows.map((r) => Math.abs(r.value ?? 0)));
  return (
    <ul className="space-y-1">
      {rows.map((r) => {
        const width = max ? (Math.abs(r.value ?? 0) / max) * 100 : 0;
        const dimmed = !!selected && selected !== r.key;
        const content = (
          <>
            <span
              className="w-40 shrink-0 truncate text-start text-sm text-foreground"
              title={r.label}
            >
              {r.label}
            </span>
            <span className="relative h-4 flex-1 overflow-hidden rounded-e-md">
              <span
                className="absolute inset-y-0 start-0 rounded-e-md transition-[width,opacity] duration-300"
                style={{
                  width: `${Math.max(width, r.value ? 1 : 0)}%`,
                  background: color,
                  opacity: dimmed ? 0.35 : 1,
                }}
              />
            </span>
            <span className="w-28 shrink-0 text-end text-sm font-medium tabular-nums text-foreground">
              {format(r.value)}
            </span>
          </>
        );
        return (
          <li key={r.key}>
            {onSelect ? (
              <button
                type="button"
                aria-pressed={selected === r.key}
                title={
                  r.hint
                    ? `${r.label} — ${format(r.value)} (${r.hint})`
                    : `${r.label} — ${format(r.value)}`
                }
                onClick={() => onSelect(r.key)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
              >
                {content}
              </button>
            ) : (
              <div className="flex items-center gap-3 px-2 py-1.5">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Jauge d'objectif : position de la valeur, repère de l'objectif (et du seuil d'alerte), couleur
 * de la situation — toujours accompagnée du libellé de la situation.
 */
export function TargetMeter({
  compared,
  target,
  threshold,
  status,
  label,
}: {
  compared: number | null;
  target: number;
  threshold: number | null;
  status: 'OK' | 'WARNING' | 'ALERT' | null;
  label: string;
}) {
  if (compared === null) return null;
  const top = Math.max(Math.abs(compared), Math.abs(target), Math.abs(threshold ?? 0)) * 1.15 || 1;
  const pos = (v: number) => `${Math.min(100, Math.max(0, (v / top) * 100))}%`;
  const fill =
    status === 'OK'
      ? 'var(--color-success)'
      : status === 'WARNING'
        ? 'var(--color-warning)'
        : 'var(--color-destructive)';
  return (
    <div className="space-y-1" title={label}>
      <div className="relative h-1.5 rounded-full bg-muted">
        <span
          className="absolute inset-y-0 start-0 rounded-full"
          style={{ width: pos(compared), background: fill }}
        />
        <span
          className="absolute -top-1 h-3.5 w-0.5 rounded-full bg-foreground"
          style={{ insetInlineStart: pos(target) }}
          aria-hidden
        />
        {threshold !== null && (
          <span
            className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-muted-foreground"
            style={{ insetInlineStart: pos(threshold) }}
            aria-hidden
          />
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}

/** Échelle « ronde » : pas de 1, 2, 2,5 ou 5 × 10^k (entier au moins 1 pour des nombres entiers) */
export function niceScale(lo: number, hi: number, integer = false, count = 4) {
  if (hi === lo) hi = lo + (integer ? 1 : Math.abs(lo) || 1);
  const raw = (hi - lo) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / magnitude;
  let step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * magnitude;
  if (integer) step = Math.max(1, Math.ceil(step));
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = min; v <= max + step / 2; v += step) ticks.push(Math.round(v / step) * step);
  return { min, max, ticks };
}

/** Palette catégorielle validée (ordre fixe), puis « autres » en gris */
export const CATEGORICAL = [
  'var(--viz-people)',
  'var(--viz-absence)',
  'var(--viz-payroll)',
  'var(--viz-time)',
  'var(--viz-training)',
  'var(--viz-recruitment)',
];
const OTHERS = 'var(--color-muted-foreground)';
const tintOf = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${Math.round(percent)}%, var(--color-card))`;

export interface ChartRow {
  key: string;
  label: string;
  value: number | null;
}

/** Parts d'un tout : barre segmentée (écart de 2 px), légende avec valeur et part */
export function ShareChart({
  rows,
  format,
  othersLabel,
  onSelect,
}: {
  rows: ChartRow[];
  format: (v: number | null) => string;
  othersLabel: string;
  onSelect?: (key: string) => void;
}) {
  const positive = rows.filter((r) => (r.value ?? 0) > 0);
  const total = positive.reduce((a, r) => a + (r.value ?? 0), 0);
  if (!total) return null;
  const shown = positive.slice(0, CATEGORICAL.length);
  const rest = positive.slice(CATEGORICAL.length);
  const parts = [
    ...shown.map((r, i) => ({ ...r, color: CATEGORICAL[i]!, selectable: true })),
    ...(rest.length
      ? [
          {
            key: '__others',
            label: othersLabel,
            value: rest.reduce((a, r) => a + (r.value ?? 0), 0),
            color: OTHERS,
            selectable: false,
          },
        ]
      : []),
  ];
  const pct = (v: number | null) => `${Math.round(((v ?? 0) / total) * 100)} %`;
  return (
    <div className="space-y-3">
      <div
        className="flex h-3.5 gap-0.5 overflow-hidden rounded-full"
        role="img"
        aria-label={parts.map((p) => `${p.label} ${pct(p.value)}`).join(', ')}
      >
        {parts.map((p) => (
          <span
            key={p.key}
            className="h-full"
            style={{ width: `${((p.value ?? 0) / total) * 100}%`, background: p.color }}
            title={`${p.label} — ${format(p.value)} (${pct(p.value)})`}
          />
        ))}
      </div>
      <ul className="grid gap-0.5">
        {parts.map((p) => {
          const body = (
            <>
              <span
                className="size-2.5 shrink-0 rounded-sm"
                style={{ background: p.color }}
                aria-hidden
              />
              <span className="min-w-0 flex-1 truncate text-start text-sm text-foreground">
                {p.label}
              </span>
              <span className="text-sm font-medium tabular-nums text-foreground">
                {format(p.value)}
              </span>
              <span className="w-10 text-end text-xs tabular-nums text-muted-foreground">
                {pct(p.value)}
              </span>
            </>
          );
          return (
            <li key={p.key}>
              {onSelect && p.selectable ? (
                <button
                  type="button"
                  onClick={() => onSelect(p.key)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-center gap-2 px-2 py-1">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Pyramide : tranches (lignes, la plus âgée en haut), deux populations de part et d'autre */
export function PyramidChart({
  rows,
  left,
  right,
  onSelect,
}: {
  rows: { key: string; label: string; left: number; right: number }[];
  left: { label: string; color: string };
  right: { label: string; color: string };
  onSelect?: (row: string, side: 'left' | 'right') => void;
}) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.left, r.right]));
  const bar = (value: number, side: 'left' | 'right', row: string, rowLabel: string) => {
    const { color, label } = side === 'left' ? left : right;
    const content = (
      <span className={cn('flex h-6 items-center gap-1.5', side === 'left' && 'flex-row-reverse')}>
        <span
          className={cn(
            'h-full transition-[width] duration-300',
            side === 'left' ? 'rounded-s-md' : 'rounded-e-md',
          )}
          style={{ width: `${(value / max) * 85}%`, background: color, minWidth: value ? 3 : 0 }}
        />
        <span className="text-xs tabular-nums text-foreground">{value || ''}</span>
      </span>
    );
    const title = `${rowLabel}, ${label} : ${value}`;
    return onSelect && value ? (
      <button
        type="button"
        className="w-full rounded hover:bg-muted focus-visible:outline-2 focus-visible:outline-primary"
        title={title}
        onClick={() => onSelect(row, side)}
      >
        {content}
      </button>
    ) : (
      <div title={title}>{content}</div>
    );
  };
  return (
    <div className="space-y-3">
      <div className="flex justify-center gap-5 text-xs text-muted-foreground">
        {[left, right].map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
        ))}
      </div>
      <div className="space-y-1">
        {[...rows].reverse().map((r) => (
          <div key={r.key} className="grid grid-cols-[1fr_7.5rem_1fr] items-center gap-2">
            {bar(r.left, 'left', r.key, r.label)}
            <span className="truncate text-center text-xs text-muted-foreground">{r.label}</span>
            {bar(r.right, 'right', r.key, r.label)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Matrice 9 cases (performance en colonnes, potentiel en lignes) : effectif et part */
export function MatrixChart({
  counts,
  color,
  labels,
  highlight,
  onSelect,
}: {
  counts: Map<string, number>;
  color: string;
  labels: { performance: string; potential: string; box: (n: number) => string };
  highlight: readonly number[];
  onSelect?: (box: string) => void;
}) {
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const max = Math.max(1, ...counts.values());
  return (
    <div className="flex gap-2">
      <div className="flex items-center">
        <span className="rotate-180 text-xs text-muted-foreground [writing-mode:vertical-rl]">
          {labels.potential} →
        </span>
      </div>
      <div className="flex-1 space-y-1.5">
        <div className="grid grid-cols-3 gap-1.5">
          {[3, 2, 1].flatMap((potential) =>
            [1, 2, 3].map((performance) => {
              const box = (potential - 1) * 3 + performance;
              const n = counts.get(String(box)) ?? 0;
              const content = (
                <>
                  <span className="text-[11px] text-muted-foreground">{labels.box(box)}</span>
                  <span className="text-xl font-semibold tabular-nums text-foreground">{n}</span>
                  <span className="text-[11px] tabular-nums text-muted-foreground">
                    {total ? `${Math.round((n / total) * 100)} %` : ''}
                  </span>
                </>
              );
              const style = {
                background: tintOf(color, n ? 8 + (n / max) * 40 : 3),
                outline: highlight.includes(box) ? `2px solid ${color}` : undefined,
                outlineOffset: -2,
              };
              return onSelect && n ? (
                <button
                  key={box}
                  type="button"
                  onClick={() => onSelect(String(box))}
                  className="flex aspect-[4/3] flex-col items-center justify-center rounded-xl hover:brightness-95 focus-visible:outline-2 focus-visible:outline-primary"
                  style={style}
                >
                  {content}
                </button>
              ) : (
                <div
                  key={box}
                  className="flex aspect-[4/3] flex-col items-center justify-center rounded-xl"
                  style={style}
                >
                  {content}
                </div>
              );
            }),
          )}
        </div>
        <p className="text-center text-xs text-muted-foreground">{labels.performance} →</p>
      </div>
    </div>
  );
}

/** Entonnoir : candidatures ayant atteint au moins chaque étape, passage d'une étape à l'autre */
export function FunnelChart({
  rows,
  color,
  passLabel,
}: {
  rows: ChartRow[];
  color: string;
  passLabel: (pct: string) => string;
}) {
  const counts = rows.map((r) => Math.max(0, r.value ?? 0));
  const reached = counts.map((_, i) => counts.slice(i).reduce((a, b) => a + b, 0));
  const top = reached[0] ?? 0;
  if (!top) return null;
  return (
    <ol className="space-y-1.5">
      {rows.map((r, i) => {
        const n = reached[i]!;
        const before = i > 0 ? reached[i - 1]! : 0;
        const pass = i > 0 && before ? Math.round((n / before) * 100) : null;
        return (
          <li key={r.key} className="space-y-0.5">
            {pass !== null && (
              <p className="ps-2 text-[11px] text-muted-foreground">↓ {passLabel(`${pass} %`)}</p>
            )}
            <div className="flex items-center gap-3">
              <span className="w-36 shrink-0 truncate text-sm text-foreground" title={r.label}>
                {r.label}
              </span>
              <span className="flex-1">
                <span
                  className="block h-6 rounded-md"
                  style={{
                    width: `${Math.max((n / top) * 100, n ? 2 : 0)}%`,
                    background: tintOf(color, 35 + (n / top) * 65),
                  }}
                />
              </span>
              <span className="w-12 shrink-0 text-end text-sm font-medium tabular-nums text-foreground">
                {n}
              </span>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** Deux flux par mois (ex. entrées et sorties) : colonnes appariées, légende, info-bulle */
export function FlowsChart({
  months,
  a,
  b,
  monthLabel,
}: {
  months: string[];
  a: { label: string; color: string; values: (number | null)[] };
  b: { label: string; color: string; values: (number | null)[] };
  monthLabel: (m: string) => string;
}) {
  const W = 640;
  const H = 200;
  const pad = { l: 32, r: 8, t: 10, b: 26 };
  const all = [...a.values, ...b.values].map((v) => v ?? 0);
  const scale = niceScale(0, Math.max(1, ...all), true);
  const n = months.length;
  const slot = (W - pad.l - pad.r) / Math.max(1, n);
  const barW = Math.min(18, slot / 2.6);
  const y = (v: number) => pad.t + (1 - v / scale.max) * (H - pad.t - pad.b);
  const every = Math.max(1, Math.ceil(n / 8));
  return (
    <div className="space-y-2">
      <div className="flex gap-4 text-xs text-muted-foreground">
        {[a, b].map((s) => (
          <span key={s.label} className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
        ))}
      </div>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={`${a.label}, ${b.label}`}
      >
        {scale.ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.l}
              x2={W - pad.r}
              y1={y(tick)}
              y2={y(tick)}
              stroke={GRID}
              strokeWidth={1}
            />
            <text
              x={pad.l - 6}
              y={y(tick) + 3}
              textAnchor="end"
              className="fill-muted-foreground text-[10px] tabular-nums"
            >
              {tick}
            </text>
          </g>
        ))}
        {months.map((m, i) => {
          const cx = pad.l + slot * i + slot / 2;
          const va = a.values[i] ?? 0;
          const vb = b.values[i] ?? 0;
          const showLabel = (i % every === 0 && n - 1 - i >= every) || i === n - 1;
          return (
            <g key={m}>
              <title>{`${monthLabel(m)} — ${a.label} : ${va}, ${b.label} : ${vb}`}</title>
              <rect
                x={cx - barW - 1}
                y={y(va)}
                width={barW}
                height={Math.max(0, y(0) - y(va))}
                rx={3}
                fill={a.color}
              />
              <rect
                x={cx + 1}
                y={y(vb)}
                width={barW}
                height={Math.max(0, y(0) - y(vb))}
                rx={3}
                fill={b.color}
              />
              {showLabel && (
                <text
                  x={cx}
                  y={H - 8}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px]"
                >
                  {monthLabel(m)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
