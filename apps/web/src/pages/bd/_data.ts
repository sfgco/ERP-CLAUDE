import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';

/** Shapes the Business Development API answers with [BD; DECISIONS §35]; the server decides what each person receives. */
export interface BdTile {
  key: string;
  titleAr: string;
  captionAr: string;
  to: string;
  ready: boolean;
}
export interface BdMeta {
  member: boolean;
  manager: boolean;
  executive: boolean;
  reader: boolean;
  door: boolean;
  departmentNameAr: string;
  noPlaceAr: string | null;
  tiles: BdTile[];
  departments: { id: string; nameAr: string; code: string }[];
  lists?: { improvementKinds: { code: string; labelAr: string }[]; riskLevels: { code: string; labelAr: string }[] };
}
export const useBdMeta = () => useQuery({ queryKey: ['bd', 'meta'], queryFn: () => get<BdMeta>('/bd/meta'), staleTime: 60_000 });

export interface Paged<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}
