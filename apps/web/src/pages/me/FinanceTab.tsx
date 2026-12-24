import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { ApiError, get, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { usePrefs } from '@/lib/preferences';
import { errorMessage } from '@/lib/errors';
import {
  Alert,
  Badge,
  Button,
  Card,
  Dialog,
  Field,
  FormActions,
  Input,
  PageHeader,
  QueryError,
  Spinner,
  Table,
  Td,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { FileUploader } from '@/shared/files/FileUploader';
import { sar } from '../hr/_data';
import { PayslipsPage } from './PayslipsPage';
import { Row, type ChangeReq, type MyProfile } from './ProfilePage';
import { NoEmployeeFile, useHasEmployeeFile } from './employeeFile';

const stateTone: Record<ChangeReq['state'], 'amber' | 'green' | 'red' | 'slate'> = {
  pending: 'amber',
  approved: 'green',
  rejected: 'red',
  cancelled: 'slate',
};

/**
 * «المالية» [EP §8; HR §3.6.9] (DECISIONS §40 Q16): the read-only financial details and the bank account with its
 * change requests (DECISIONS §12), then my payslips. Moved from the data tab; the same endpoints and rules.
 */
export function MyFinanceTab() {
  const { t } = useTranslation();
  const { can } = useAuth();
  const { formatDate } = usePrefs();
  const qc = useQueryClient();
  const toast = useToast();
  // QA HR-5: without an employee file there are no financial details, bank changes or payslips to ask for.
  const hasFile = useHasEmployeeFile();
  const me = useQuery({
    queryKey: ['me', 'profile'],
    queryFn: () => get<MyProfile>('/hr/me'),
    enabled: hasFile,
  });
  const changes = useQuery({
    queryKey: ['me', 'changes'],
    queryFn: () => get<{ items: ChangeReq[] }>('/hr/me/change-requests'),
    enabled: !!me.data,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['me'] });

  const [bankOpen, setBankOpen] = useState(false);
  const [bankError, setBankError] = useState<string>();
  const [proofId, setProofId] = useState<string>();
  const bank = useForm<{ bankName: string; iban: string; notes?: string }>();
  const submitBank = bank.handleSubmit(async (v) => {
    if (!proofId) return setBankError(t('profile.proofRequired'));
    try {
      await post('/hr/me/bank-change', { ...v, proofAttachmentId: proofId });
      refresh();
      toast(t('profile.bankRequested'));
      setBankOpen(false);
      bank.reset();
      setProofId(undefined);
    } catch (e) {
      setBankError(errorMessage(e));
    }
  });
  const cancelChange = useMutation({
    mutationFn: (id: string) => post(`/hr/me/change-requests/${id}/cancel`),
    onSuccess: refresh,
  });

  if (!hasFile) return <NoEmployeeFile title={t('nav.portal.tabs.finance')} />;
  const noFile = me.isError && me.error instanceof ApiError && me.error.status === 404;
  const e = me.data;
  return (
    <>
      <PageHeader title={t('nav.portal.tabs.finance')} subtitle={t('profile.financeHint')} />
      {me.isLoading ? (
        <Spinner />
      ) : me.isError && !noFile ? (
        <QueryError error={me.error} onRetry={() => me.refetch()} />
      ) : e ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card title={t('hr.sections.financial')}>
            <dl>
              <Row label={t('hr.basicSalary')} value={sar(e.basicSalaryHalalas)} />
              <Row
                label={t('hr.allowances')}
                value={
                  e.allowances?.length ? (
                    <ul>
                      {e.allowances.map((a, i) => (
                        <li key={i}>
                          {a.type}: {sar(a.amountHalalas)}
                        </li>
                      ))}
                    </ul>
                  ) : undefined
                }
              />
              <Row label={t('profile.advances')} value={t('profile.noAdvances')} />
            </dl>
            <p className="mt-2 text-xs text-slate-500">{t('profile.financialHint')}</p>
          </Card>
          <Card
            title={t('profile.bank')}
            actions={
              <Button
                variant="secondary"
                disabled={e.pendingChanges.some((p) => p.type === 'bank')}
                onClick={() => {
                  setBankError(undefined);
                  setBankOpen(true);
                }}
              >
                {t('profile.requestBankChange')}
              </Button>
            }
          >
            <dl>
              <Row label={t('hr.bank')} value={e.bank?.bankName} />
              <Row label={t('hr.iban')} value={e.bank?.iban} dir="ltr" />
            </dl>
            {changes.data?.items.length ? (
              <Table head={[t('common.number'), t('hr.bank'), t('common.status'), t('common.date'), '']}>
                {changes.data.items.map((r) => (
                  <tr key={r._id}>
                    <Td className="tabular text-xs">{r.number}</Td>
                    <Td>
                      {r.bankName}{' '}
                      <span className="text-xs text-slate-500" dir="ltr">
                        ••••{r.ibanLast4}
                      </span>
                    </Td>
                    <Td>
                      <Badge tone={stateTone[r.state]}>{t(`profile.changeStates.${r.state}`)}</Badge>
                      {r.decisionReason && <div className="text-xs text-slate-500">{r.decisionReason}</div>}
                    </Td>
                    <Td className="tabular text-xs">{formatDate(r.decidedAt ?? r.createdAt)}</Td>
                    <Td>
                      {r.state === 'pending' && (
                        <Button variant="ghost" onClick={() => cancelChange.mutate(r._id)}>
                          {t('actions.cancel')}
                        </Button>
                      )}
                    </Td>
                  </tr>
                ))}
              </Table>
            ) : null}
            <p className="mt-2 text-xs text-slate-500">{t('profile.bankHint')}</p>
          </Card>
        </div>
      ) : can('hr.payslips', 'view') ? null : (
        <Alert kind="warning">{t('profile.noFile')}</Alert>
      )}
      {can('hr.payslips', 'view') && <PayslipsPage embedded />}

      <Dialog open={bankOpen} onClose={() => setBankOpen(false)} title={t('profile.requestBankChange')}>
        <form onSubmit={submitBank} className="space-y-3" noValidate>
          <Alert kind="info">{t('profile.bankHint')}</Alert>
          {bankError && <Alert kind="error">{bankError}</Alert>}
          <Field label={t('hr.bank')} required>
            <Input {...bank.register('bankName', { required: true })} />
          </Field>
          <Field label={t('hr.iban')} required>
            <Input
              dir="ltr"
              placeholder={t('hr.ibanPlaceholder')}
              {...bank.register('iban', { required: true })}
            />
          </Field>
          <Field label={t('profile.proof')} required>
            <FileUploader sensitive onUploaded={(a) => setProofId(a.attachmentId)} />
          </Field>
          <Field label={t('hr.notes')}>
            <Textarea rows={2} {...bank.register('notes')} />
          </Field>
          <FormActions>
            <Button type="button" variant="secondary" onClick={() => setBankOpen(false)}>
              {t('actions.cancel')}
            </Button>
            <Button type="submit" loading={bank.formState.isSubmitting}>
              {t('actions.send')}
            </Button>
          </FormActions>
        </form>
      </Dialog>
    </>
  );
}
