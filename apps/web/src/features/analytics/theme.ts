import type { AnalyticsDomain } from '@ghr/contracts';
import {
  ArrowLeftRight,
  Banknote,
  CalendarX2,
  ClipboardCheck,
  Clock,
  GraduationCap,
  type LucideIcon,
  Sparkles,
  UserSearch,
  Users,
} from 'lucide-react';

/**
 * Identité de chaque domaine (ADR-077) : couleur (jetons `--viz-*`, clair / sombre) et icône
 * reprise du menu. Les domaines apparentés partagent une teinte : effectifs et mouvements
 * (les personnes), entretiens et talents (le développement).
 */
export const DOMAIN_STYLE: Record<AnalyticsDomain, { color: string; icon: LucideIcon }> = {
  WORKFORCE: { color: 'var(--viz-people)', icon: Users },
  MOVEMENTS: { color: 'var(--viz-people)', icon: ArrowLeftRight },
  ABSENCE: { color: 'var(--viz-absence)', icon: CalendarX2 },
  PAYROLL: { color: 'var(--viz-payroll)', icon: Banknote },
  TIME: { color: 'var(--viz-time)', icon: Clock },
  TRAINING: { color: 'var(--viz-training)', icon: GraduationCap },
  RECRUITMENT: { color: 'var(--viz-recruitment)', icon: UserSearch },
  PERFORMANCE: { color: 'var(--viz-growth)', icon: ClipboardCheck },
  TALENT: { color: 'var(--viz-growth)', icon: Sparkles },
};

/** Teinte légère d'une couleur de domaine sur la surface (fonds, survols) */
export const tint = (color: string, percent: number) =>
  `color-mix(in oklab, ${color} ${percent}%, var(--color-card))`;

/** Encre d'une icône posée sur la couleur du domaine (foncée sur l'ambre, blanche sinon) */
export const inkOn = (domain: AnalyticsDomain) => (domain === 'TIME' ? '#0b0b0b' : '#ffffff');
