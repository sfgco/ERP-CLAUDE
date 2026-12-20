import type { ReactNode } from 'react';
import { Navigate } from 'react-router';
import { Spinner } from '@/shared/ui';
import { useOpsMeta } from './_data';

/**
 * OR7 [OPS §2.1; DECISIONS §44 Q2 (a)]: one table for every source in Operations. For a member of the Operations desk,
 * the two older pages («الطلبات الواردة من المبيعات», «الوارد من خدمة العملاء») open «الطلبات الواردة» on that source;
 * everyone else — Procurement, Finance and the other receiving departments — keeps the page as it is.
 */
export function OpsDeskToIntake({
  source,
  children,
}: {
  source: 'sales_request' | 'cs_transfer';
  children: ReactNode;
}) {
  const meta = useOpsMeta();
  if (meta.isLoading) return <Spinner />;
  if (meta.data?.desk) return <Navigate to={`/ops/requests?source=${source}`} replace />;
  return <>{children}</>;
}
