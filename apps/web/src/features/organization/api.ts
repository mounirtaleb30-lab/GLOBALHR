import type {
  ChangeOrgUnit,
  CompanyDetail,
  CostCenter,
  CountryRef,
  CreateCompany,
  CreateOrgUnit,
  Establishment,
  OrgTree,
  OrgUnitDetail,
  UnitType,
} from '@ghr/contracts';
import { api, query } from '@/lib/api-client';

const O = '/api/v1/organization';

export const orgKeys = {
  all: ['tenant', 'organization'] as const,
  company: (id: string) => ['tenant', 'organization', 'company', id] as const,
  establishments: (companyId: string) =>
    ['tenant', 'organization', 'establishments', companyId] as const,
  costCenters: (companyId: string) =>
    ['tenant', 'organization', 'cost-centers', companyId] as const,
  unitTypes: ['tenant', 'organization', 'unit-types'] as const,
  tree: (companyId: string, date: string) =>
    ['tenant', 'organization', 'tree', companyId, date] as const,
  unit: (id: string) => ['tenant', 'organization', 'unit', id] as const,
  currencies: ['tenant', 'currencies'] as const,
};

type Body = Record<string, unknown>;

export const orgApi = {
  company: (id: string) => api<CompanyDetail>(`${O}/companies/${id}`),
  createCompany: (body: CreateCompany) =>
    api<CompanyDetail>(`${O}/companies`, { method: 'POST', body }),
  updateCompany: (id: string, body: Body) =>
    api<CompanyDetail>(`${O}/companies/${id}`, { method: 'PATCH', body }),

  establishments: (companyId: string) =>
    api<Establishment[]>(`${O}/companies/${companyId}/establishments`),
  createEstablishment: (body: Body) =>
    api<Establishment>(`${O}/establishments`, { method: 'POST', body }),
  updateEstablishment: (id: string, body: Body) =>
    api<Establishment>(`${O}/establishments/${id}`, { method: 'PATCH', body }),

  costCenters: (companyId: string) => api<CostCenter[]>(`${O}/companies/${companyId}/cost-centers`),
  createCostCenter: (body: Body) => api<CostCenter>(`${O}/cost-centers`, { method: 'POST', body }),
  updateCostCenter: (id: string, body: Body) =>
    api<CostCenter>(`${O}/cost-centers/${id}`, { method: 'PATCH', body }),

  unitTypes: () => api<UnitType[]>(`${O}/unit-types`),
  createUnitType: (body: Body) => api<UnitType>(`${O}/unit-types`, { method: 'POST', body }),
  updateUnitType: (id: string, body: Body) =>
    api<UnitType>(`${O}/unit-types/${id}`, { method: 'PATCH', body }),

  tree: (companyId: string, date: string) =>
    api<OrgTree>(`${O}/units/tree${query({ companyId, date })}`),
  unit: (id: string) => api<OrgUnitDetail>(`${O}/units/${id}`),
  createUnit: (body: CreateOrgUnit) => api<OrgUnitDetail>(`${O}/units`, { method: 'POST', body }),
  changeUnit: (id: string, body: ChangeOrgUnit) =>
    api<OrgUnitDetail>(`${O}/units/${id}/changes`, { method: 'POST', body }),
  closeUnit: (id: string, effectiveDate: string) =>
    api<OrgUnitDetail>(`${O}/units/${id}/close`, { method: 'POST', body: { effectiveDate } }),

  currencies: () => api<CountryRef[]>('/api/v1/reference/currencies'),
};
