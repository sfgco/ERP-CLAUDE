import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { CS_PRIORITIES, CS_PRIORITY_AR } from '@eayni/shared';
import { get, put } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { Alert, Badge, Button, Card, FormActions, Field, Input, PageHeader, QueryError, Spinner } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useTransfersMeta } from './_data';
import { TAP_ROW } from './_ui';

/**
 * إعدادات خدمة العملاء: the values the spec leaves to the department — target times per priority, working hours, the
 * list of social platforms [CS §6.4, §6.5, §6.10; DECISIONS §27 Q6, Q7]. A target left empty marks nothing as late.
 */
interface Item {
  key: string;
  labelAr: string;
  descriptionAr: string;
  value: unknown;
  provisional: boolean;
}
type Targets = Record<string, number | null>;
interface Hours {
  days: number[];
  from: string;
  to: string;
}

export function CsSettingsPage() {
  const { t } = useTranslation();
  const q = useQuery({ queryKey: ['cs', 'settings'], queryFn: () => get<{ items: Item[] }>('/cs/settings') });
  return (
    <>
      <PageHeader title={t('cs.settings.title')} subtitle={t('cs.settings.subtitle')} />
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {q.data.items.map((i) => (
            <SettingCard key={`${i.key}:${JSON.stringify(i.value)}`} item={i} />
          ))}
        </div>
      )}
    </>
  );
}

function SettingCard({ item }: { item: Item }) {
  const { t } = useTranslation();
  const toast = useToast();
  const qc = useQueryClient();
  const [value, setValue] = useState<unknown>(item.value);
  const m = useMutation({
    mutationFn: () => put(`/cs/settings/${item.key}`, { value }),
    onSuccess: () => {
      toast(t('cs.settings.saved'));
      void qc.invalidateQueries({ queryKey: ['cs'] });
    },
  });
  const isTargets = item.key.endsWith('TargetMinutes');
  const departments = useTransfersMeta().data?.departments ?? [];
  const split = (text: string) => text.split(t('common.listSeparator').trim()).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
  const body = item.key === 'cs.transferTopics' ? (
    <div className="space-y-2">
      {departments.map((d) => (
        <Field key={d.code} label={d.nameAr} hint={t('cs.settings.listHint')}>
          <Input value={((value as Record<string, string[]>)[d.code] ?? []).join(t('common.listSeparator'))} onChange={(e) => setValue({ ...(value as Record<string, string[]>), [d.code]: split(e.target.value) })} />
        </Field>
      ))}
    </div>
  ) : isTargets ? (
    <div className="grid grid-cols-3 gap-2">
      {CS_PRIORITIES.map((p) => (
        <Field key={p} label={CS_PRIORITY_AR[p]}>
          <Input
            type="number"
            min={1}
            inputMode="numeric"
            placeholder={t('cs.settings.notSet')}
            value={(value as Targets)[p] ?? ''}
            onChange={(e) => setValue({ ...(value as Targets), [p]: e.target.value ? Number(e.target.value) : null })}
          />
        </Field>
      ))}
    </div>
  ) : item.key === 'cs.workingHours' ? (
    <HoursInput value={value as Hours | null} onChange={setValue} />
  ) : item.key === 'cs.platforms' ? (
    <Field label={t('cs.settings.listHint')}>
      <Input value={(value as string[]).join(t('common.listSeparator'))} onChange={(e) => setValue(e.target.value.split(t('common.listSeparator').trim()).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean))} />
    </Field>
  ) : (
    <Field label={t('cs.settings.value')}>
      <Input type="number" min={1} inputMode="numeric" placeholder={t('cs.settings.notSet')} value={(value as number | null) ?? ''} onChange={(e) => setValue(e.target.value ? Number(e.target.value) : null)} />
    </Field>
  );
  return (
    <Card title={item.labelAr} actions={item.provisional ? <Badge tone="amber">{t('cs.settings.provisional')}</Badge> : undefined}>
      <p className="mb-3 text-xs text-slate-500">{item.descriptionAr}</p>
      {body}
      {m.isError && (
        <div className="mt-2">
          <Alert kind="error">{errorMessage(m.error)}</Alert>
        </div>
      )}
      <FormActions className="mt-3">
        <Button loading={m.isPending} onClick={() => m.mutate()}>
          {t('actions.save')}
        </Button>
      </FormActions>
    </Card>
  );
}

const DAYS = [0, 1, 2, 3, 4, 5, 6];
function HoursInput({ value, onChange }: { value: Hours | null; onChange: (v: Hours | null) => void }) {
  const { t } = useTranslation();
  const v = value ?? { days: [0, 1, 2, 3, 4], from: '08:00', to: '16:00' };
  return (
    <div className="space-y-3">
      <label className={`flex items-center gap-2 text-sm ${TAP_ROW}`}>
        <input type="checkbox" checked={!value} onChange={(e) => onChange(e.target.checked ? null : v)} />
        {t('cs.settings.calendarTime')}
      </label>
      {value && (
        <>
          <div className="flex flex-wrap gap-2">
            {DAYS.map((d) => (
              <label key={d} className={`flex items-center gap-1 text-sm ${TAP_ROW}`}>
                <input type="checkbox" checked={v.days.includes(d)} onChange={(e) => onChange({ ...v, days: e.target.checked ? [...v.days, d].sort() : v.days.filter((x) => x !== d) })} />
                {t(`cs.settings.day.${d}`)}
              </label>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Field label={t('cs.settings.from')}>
              <Input type="time" value={v.from} onChange={(e) => onChange({ ...v, from: e.target.value })} />
            </Field>
            <Field label={t('cs.settings.to')}>
              <Input type="time" value={v.to} onChange={(e) => onChange({ ...v, to: e.target.value })} />
            </Field>
          </div>
        </>
      )}
    </div>
  );
}
