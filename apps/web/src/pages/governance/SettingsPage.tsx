import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, put } from '@/lib/api';
import { Alert, Badge, Button, Card, Field, Input, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { reason } from './_ui';
import { GovLetterSettings } from './LettersPages';

interface Item {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: number | null;
  provisional: boolean;
}

/** «إعدادات الحوكمة والرقابة» [GOV §1.9; DECISIONS §34 Q27]: read by Governance and the executive, edited by its manager. */
export function GovSettingsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['governance', 'settings'], queryFn: () => get<{ canEdit: boolean; items: Item[] }>('/governance/settings') });
  if (q.isLoading) return <Spinner />;
  if (q.error || !q.data) return <QueryError error={q.error} onRetry={() => q.refetch()} />;
  return (
    <div className="space-y-4">
      <PageHeader title={t('gov.settings.title')} subtitle={q.data.canEdit ? t('gov.settings.subtitleEdit') : t('gov.settings.subtitleRead')} />
      {q.data.items.map((i) => (
        <SettingRow key={i.key} item={i} canEdit={q.data.canEdit} />
      ))}
      {/* GOV-r (outgoing letters, DECISIONS §34): the types, the footer and the two private images (no hold since POL-ADM-001 — §47 NUM2 G4). */}
      <GovLetterSettings />
    </div>
  );
}

/** A key ending in `Bp` is stored in basis points and typed as a percent. */
const scaleOf = (key: string) => (key.endsWith('Bp') ? 100 : 1);

function SettingRow({ item, canEdit }: { item: Item; canEdit: boolean }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const scale = scaleOf(item.key);
  const [value, setValue] = useState(item.value === null ? '' : String(item.value / scale));
  const [refusal, setRefusal] = useState('');
  const save = useMutation({
    mutationFn: () => put(`/governance/settings/${item.key}`, { value: value.trim() === '' ? null : Math.round(Number(value) * scale) }),
    onSuccess: () => {
      setRefusal('');
      void qc.invalidateQueries({ queryKey: ['governance', 'settings'] });
    },
    onError: (e) => setRefusal(reason(e)),
  });
  return (
    <Card title={item.labelAr} actions={item.provisional ? <Badge tone="amber">{t('gov.settings.provisional')}</Badge> : null}>
      <p className="mb-3 text-sm text-slate-600">{item.descriptionAr}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <div className="flex flex-wrap items-end gap-2">
        <Field label={t('gov.settings.value')}>
          <Input type="number" inputMode="numeric" disabled={!canEdit} value={value} placeholder={t('gov.settings.empty')} onChange={(e) => {
            setValue(e.target.value);
            setRefusal(''); // the card's one value was refused: the message goes once it is edited (owner's walk 2026-12-09, point 4)
          }} />
        </Field>
        {canEdit && (
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            {t('gov.common.save')}
          </Button>
        )}
      </div>
    </Card>
  );
}
