import { useQuery } from '@tanstack/react-query';
import { get } from './api';
import { useAuth } from './auth';

export interface ExportResource {
  resource: string;
  labelAr: string;
  scope: string;
  fields: { key: string; labelAr: string; sensitive?: boolean }[];
}

/**
 * The export resources the caller may use, for the report pages' export panels. Asked only when the user holds
 * `exports:view`, which GET /export/resources requires: a page that shows reports to more people than may export them
 * (IT staff on «تقارير التقنية») otherwise gets a 403 in the console (ERP-022). Without the right the panel has nothing
 * to offer, as the page already says.
 */
export function useExportResources<T = ExportResource>(enabled = true) {
  const { can } = useAuth();
  return useQuery({
    queryKey: ['export', 'resources'],
    queryFn: () => get<{ items: T[] }>('/export/resources'),
    enabled: enabled && can('exports', 'view'),
  });
}
