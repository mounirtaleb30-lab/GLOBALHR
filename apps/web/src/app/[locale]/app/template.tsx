import type { ReactNode } from 'react';
import { BlurFade } from '@/components/effects';

/** Transition entre les rubriques : chaque page apparaît en fondu (ADR-073) */
export default function Template({ children }: { children: ReactNode }) {
  return (
    <BlurFade y={6} className="space-y-6">
      {children}
    </BlurFade>
  );
}
