import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, put } from '@/lib/api';
import { Alert, Badge, Button, Card, EmptyState, Field, Input, PageHeader, QueryError, Spinner, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useLegalMeta } from './_data';
import { reason } from './_ui';

interface SettingRow {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
}

const lines = (s: string) =>
  s
    .split(/[\n,]/)
    .map((x) => x.trim())
    .filter(Boolean);
const asText = (key: string, v: unknown): string => {
  if (Array.isArray(v)) return v.join('\n');
  if (key === 'legal.noReplyAlertDays') return '';
  return v === null || v === undefined ? '' : String(v);
};

function Editor({ row, canEdit }: { row: SettingRow; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const days = (row.value ?? {}) as { normal?: number; urgent?: number };
  const [text, setText] = useState(asText(row.key, row.value));
  const [normal, setNormal] = useState(days.normal ? String(days.normal) : '');
  const [urgent, setUrgent] = useState(days.urgent ? String(days.urgent) : '');
  const [error, setError] = useState('');
  const valueOf = (): unknown => {
    if (row.key === 'legal.representativeEmails' || row.key === 'legal.senderDepartmentCodes') return lines(text);
    if (row.key === 'legal.mailboxAddress') return text.trim();
    if (row.key === 'legal.maxAttachmentMb') return text.trim() ? Number(text) : null;
    return { ...(normal.trim() ? { normal: Number(normal) } : {}), ...(urgent.trim() ? { urgent: Number(urgent) } : {}) };
  };
  const save = useMutation({
    mutationFn: () => put(`/legal/settings/${row.key}`, { value: valueOf() }),
    onSuccess: () => {
      setError('');
      qc.invalidateQueries({ queryKey: ['legal'] });
      toast(t('legal.settings.saved'));
    },
    onError: (e) => setError(reason(e)),
  });
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          {row.labelAr} {row.provisional && <Badge tone="amber">{t('admin.settings.provisionalOwner')}</Badge>}
        </span>
      }
    >
      {row.descriptionAr && <p className="mb-2 text-sm text-slate-600">{row.descriptionAr}</p>}
      {error && <Alert kind="error">{error}</Alert>}
      {row.key === 'legal.noReplyAlertDays' ? (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <Field label={t('legal.settings.daysNormal')}>
            <Input type="number" min={1} value={normal} onChange={(e) => setNormal(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
          </Field>
          <Field label={t('legal.settings.daysUrgent')}>
            <Input type="number" min={1} value={urgent} onChange={(e) => setUrgent(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
          </Field>
        </div>
      ) : row.key === 'legal.representativeEmails' || row.key === 'legal.senderDepartmentCodes' ? (
        <Field label={t('legal.settings.onePerLine')}>
          <Textarea rows={3} dir="ltr" value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
        </Field>
      ) : (
        <Input dir="ltr" type={row.key === 'legal.maxAttachmentMb' ? 'number' : 'text'} value={text} onChange={(e) => setText(e.target.value)} disabled={!canEdit} placeholder={t('legal.settings.empty')} />
      )}
      {canEdit && (
        <div className="mt-2">
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('actions.save')}
          </Button>
        </div>
      )}
    </Card>
  );
}

/** «إعدادات الشؤون القانونية» [DECISIONS §33 Q5, Q14, Q20, Q21]: read by Legal, edited by the legal manager only. */
export function LegalSettingsPage() {
  const { t } = useTranslation();
  const meta = useLegalMeta();
  const q = useQuery({ queryKey: ['legal', 'settings'], queryFn: () => get<{ canEdit: boolean; items: SettingRow[] }>('/legal/settings'), enabled: !!meta.data?.officer });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data!.officer) return <EmptyState title={t('legal.settings.noReach')} />;
  if (q.isError) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  if (q.isLoading || !q.data) return <Spinner />;
  return (
    <>
      <PageHeader title={t('legal.settings.title')} subtitle={q.data.canEdit ? t('legal.settings.subtitleManager') : t('legal.settings.subtitleOfficer')} />
      <div className="space-y-3">
        {q.data.items.map((row) => (
          <Editor key={`${row.key}:${JSON.stringify(row.value)}`} row={row} canEdit={q.data.canEdit} />
        ))}
      </div>
    </>
  );
}
