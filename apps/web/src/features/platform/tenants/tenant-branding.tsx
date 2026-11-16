'use client';

import { BrandingEditor } from '@/features/shared/branding-editor';
import { platformKeys, tenantBrandingApi } from '../api';
import { useCanWrite } from '../session';

/** Identité visuelle d'un client, définie ou corrigée par le SuperAdmin (ADR-061) */
export function TenantBranding({ tenantId }: { tenantId: string }) {
  const canWrite = useCanWrite();
  const api = tenantBrandingApi(tenantId);
  return (
    <BrandingEditor
      readOnly={!canWrite}
      access={{ queryKey: platformKeys.tenantBranding(tenantId), ...api }}
    />
  );
}
