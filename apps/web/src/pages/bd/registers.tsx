import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  BD_IMPROVEMENT_SOURCES,
  BD_IMPROVEMENT_STATES,
  BD_PLAN_STATES,
  BD_RECOMMENDATION_SOURCES,
  BD_RECOMMENDATION_STATES,
  BD_RISK_KINDS,
  BD_RISK_STATES,
  bdImprovementInputSchema,
  bdPlanInputSchema,
  bdRecommendationInputSchema,
  bdRiskInputSchema,
} from '@eayni/shared';
import { post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { Alert, Badge, Button, Card, Table, Td } from '@/shared/ui';
import { useBdMeta } from './_data';
import { reason, useBdRefusal } from './_ui';
import { Day, SpecField, TasksCard, bodyOf, linkTo, pct, sar, text, type FieldSpec, type RegisterConfig } from './RegisterPages';
import { arNum } from './_format';

/**
 * The b4 kinds on the web [BD §1.4, §1.7; DECISIONS §35 Q20–Q25]: «الخطط التشغيلية»، «فرص التطوير»، «المخاطر والتحديات»،
 * «التوصيات». Labels in the `bd.<kind>` locale namespaces; the API decides everything else.
 */
const levels = (meta: { lists?: { riskLevels: { code: string; labelAr: string }[] } } | undefined) => (meta?.lists?.riskLevels ?? []).map((l) => ({ value: l.code, label: l.labelAr }));
const kinds = (meta: { lists?: { improvementKinds: { code: string; labelAr: string }[] } } | undefined) => (meta?.lists?.improvementKinds ?? []).map((l) => ({ value: l.code, label: l.labelAr }));
const coded = (codes: readonly string[], ns: string) => (_m: unknown, t: (k: string) => string) => codes.map((c) => ({ value: c, label: t(`${ns}.${c}`) }));

// ---- «الخطط التشغيلية» ------------------------------------------------------------------------------------------------
type Activity = { seq: number; title: string; departmentNameAr: string; responsibleUserId: string; responsibleName: string; startDate: string; endDate: string; weight: number; state: string; stateAr: string; note: string };
const ACTIVITY_FIELDS: FieldSpec[] = [
  { key: 'title', labelKey: 'bd.plans.activity', kind: 'text', required: true, wide: true },
  { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department', required: true },
  { key: 'responsibleUserId', labelKey: 'bd.plans.responsible', kind: 'person', required: true, departmentKey: 'departmentId' },
  { key: 'startDate', labelKey: 'bd.projects.startDate', kind: 'date', required: true },
  { key: 'endDate', labelKey: 'bd.projects.endDate', kind: 'date', required: true },
  { key: 'weight', labelKey: 'bd.plans.weight', kind: 'number' },
  { key: 'reason', labelKey: 'bd.plans.addReason', kind: 'text', wide: true },
];
function PlanActivities({ rec, refresh }: { rec: Record<string, unknown>; refresh: (r: Record<string, unknown>) => void }) {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const acts = (rec.activities as Activity[]) ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const body = { ...bodyOf(ACTIVITY_FIELDS, values) };
  if (body.weight === null) delete body.weight;
  const { errors, refusal, refused, clear } = useBdRefusal(body, null);
  const add = useMutation({ mutationFn: () => post<Record<string, unknown>>(`/bd/plans/${rec._id}/activities`, body), onSuccess: (r) => { clear(); setValues({}); refresh(r); }, onError: refused });
  const [err, setErr] = useState('');
  const [note, setNote] = useState<Record<number, string>>({});
  const move = useMutation({ mutationFn: (x: { seq: number; state: string }) => post<Record<string, unknown>>(`/bd/plans/${rec._id}/activities/${x.seq}/state`, { state: x.state, note: note[x.seq] ?? '' }), onSuccess: (r) => { setErr(''); refresh(r); }, onError: (e) => setErr(reason(e)) });
  const me = String(useAuth().user?.id ?? '');
  const open = (s: string) => s === 'planned' || s === 'running';
  // The API decides; the buttons show for a BD member and for the activity's responsible employee.
  const canMove = (a: Activity) => (!!meta.data?.member || a.responsibleUserId === me) && (rec.state === 'approved' || rec.state === 'running') && open(a.state);
  return (
    <Card title={t('bd.plans.activities')}>
      <p className="mb-2 text-sm text-slate-600">{t('bd.plans.execution', { value: pct(rec.executionBp, t) })}</p>
      {err && <Alert kind="error">{err}</Alert>}
      {!acts.length ? (
        <p className="text-sm text-slate-500">{t('bd.plans.noActivities')}</p>
      ) : (
        <Table head={[t('bd.plans.activity'), t('bd.door.department'), t('bd.plans.responsible'), t('bd.projects.schedule'), t('bd.plans.weight'), t('bd.common.state'), '']}>
          {acts.map((a) => (
            <tr key={a.seq}>
              <Td className="min-w-48">{a.title}</Td>
              <Td>{a.departmentNameAr}</Td>
              <Td>{a.responsibleName}</Td>
              <Td>
                <Day at={a.startDate} /> — <Day at={a.endDate} />
              </Td>
              <Td>{arNum(a.weight)}</Td>
              <Td>
                <Badge tone={a.state === 'done' ? 'green' : a.state === 'not_done' ? 'red' : 'slate'}>{a.stateAr}</Badge>
                {a.note && <span className="block text-xs text-slate-500">{a.note}</span>}
              </Td>
              <Td className="min-w-64">
                {canMove(a) && (
                  <div className="flex flex-wrap items-center gap-1">
                    <input className="min-h-9 rounded border border-slate-300 px-2 text-sm max-md:min-h-11 max-md:w-full" placeholder={t('bd.common.noteOptional')} value={note[a.seq] ?? ''} onChange={(e) => setNote((s) => ({ ...s, [a.seq]: e.target.value }))} />
                    {(['done', 'not_done', 'cancelled'] as const).map((s) => (
                      <Button key={s} variant="secondary" className="min-h-9 px-2 py-1 max-md:min-h-11 max-md:px-3" onClick={() => move.mutate({ seq: a.seq, state: s })}>
                        {t(`bd.plans.activityStates.${s}`)}
                      </Button>
                    ))}
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {meta.data?.member && rec.state !== 'closed' && (
        <div className="mt-4 border-t border-slate-100 pt-3">
          <h3 className="mb-2 font-semibold">{t('bd.plans.addActivity')}</h3>
          {refusal && <Alert kind="error">{refusal}</Alert>}
          <div className="grid gap-3 sm:grid-cols-2">
            {ACTIVITY_FIELDS.filter((f) => f.key !== 'reason' || rec.state !== 'draft').map((f) => (
              <SpecField key={f.key} spec={f} value={values[f.key] ?? ''} values={values} set={(k, v) => setValues((x) => ({ ...x, [k]: v, ...(k === 'departmentId' ? { responsibleUserId: '' } : {}) }))} error={errors[f.key]} meta={meta.data} />
            ))}
          </div>
          <div className="mt-3">
            <Button loading={add.isPending} onClick={() => add.mutate()}>
              {t('bd.plans.addActivity')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
export const PLANS: RegisterConfig = {
  name: 'plans',
  /** A phone card: every column, the activities too — a details button for one value is not worth a tap (DECISIONS §46 M8). */
  cardColumns: [0, 1, 2, 3, 4, 5],
  ns: 'bd.plans',
  schema: bdPlanInputSchema,
  states: BD_PLAN_STATES,
  fields: [
    { key: 'title', labelKey: 'bd.plans.titleField', kind: 'text', required: true, wide: true },
    { key: 'year', labelKey: 'bd.plans.year', kind: 'year', required: true },
    { key: 'scopeDepartmentId', labelKey: 'bd.plans.scope', kind: 'department' },
    { key: 'summary', labelKey: 'bd.plans.summary', kind: 'textarea', wide: true },
  ],
  columns: [
    { labelKey: 'bd.plans.titleField', cell: (r) => text(r.title) },
    { labelKey: 'bd.plans.year', cell: (r) => text(r.year) },
    { labelKey: 'bd.plans.activities', cell: (r) => text(r.activities) },
    { labelKey: 'bd.plans.executionShort', cell: (r, t) => <bdi>{pct(r.executionBp, t)}</bdi> },
  ],
  facts: [
    { labelKey: 'bd.plans.year', value: (r) => text(r.year) },
    { labelKey: 'bd.plans.scope', value: (r) => text(r.scopeNameAr) },
    { labelKey: 'bd.plans.approvedBy', value: (r) => text(r.approvedByName) },
    { labelKey: 'bd.plans.summary', value: (r) => text(r.summary) },
  ],
  section: (rec, refresh) => <PlanActivities rec={rec} refresh={refresh} />,
};

// ---- «فرص التطوير» ------------------------------------------------------------------------------------------------------
export const IMPROVEMENTS: RegisterConfig = {
  name: 'improvements',
  ns: 'bd.improvements',
  schema: bdImprovementInputSchema,
  states: BD_IMPROVEMENT_STATES,
  fields: [
    { key: 'title', labelKey: 'bd.improvements.titleField', kind: 'text', required: true, wide: true },
    { key: 'kind', labelKey: 'bd.common.kind', kind: 'select', required: true, options: (m) => kinds(m) },
    { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department', required: true },
    { key: 'source', labelKey: 'bd.improvements.source', kind: 'select', required: true, options: coded(BD_IMPROVEMENT_SOURCES, 'bd.improvements.sources') },
    { key: 'durationBeforeDays', labelKey: 'bd.improvements.durationBefore', kind: 'number' },
    { key: 'description', labelKey: 'bd.improvements.description', kind: 'textarea', required: true, wide: true },
    { key: 'expectedBenefit', labelKey: 'bd.improvements.expectedBenefit', kind: 'textarea', wide: true },
  ],
  kindFilter: (m) => kinds(m),
  columns: [
    { labelKey: 'bd.improvements.titleField', cell: (r) => text(r.title) },
    { labelKey: 'bd.door.department', cell: (r) => text(r.departmentNameAr) },
  ],
  facts: [
    { labelKey: 'bd.common.kind', value: (r) => text(r.kindAr) },
    { labelKey: 'bd.improvements.source', value: (r) => text(r.sourceAr) },
    { labelKey: 'bd.improvements.description', value: (r) => text(r.description) },
    { labelKey: 'bd.improvements.expectedBenefit', value: (r) => text(r.expectedBenefit) },
    { labelKey: 'bd.improvements.durationBefore', value: (r) => text(r.durationBeforeDays) },
    { labelKey: 'bd.improvements.durationAfter', value: (r) => text(r.durationAfterDays) },
    { labelKey: 'bd.improvements.reduction', value: (r, t) => pct(r.reductionBp, t) },
    { labelKey: 'bd.improvements.savingEstimate', value: (r, t) => sar(r.savingEstimateHalalas, t) },
    { labelKey: 'bd.improvements.savingState', value: (r, t) => (r.savingConfirmation ? t(`bd.improvements.savingStates.${(r.savingConfirmation as { state: string }).state}`) : '—') },
    { labelKey: 'bd.improvements.project', value: (r) => linkTo('bd_project', r.projectId, r.projectId ? '↗' : '—') },
  ],
  actionFields: {
    start: [{ key: 'projectId', labelKey: 'bd.improvements.projectId', kind: 'text' }],
    implement: [
      { key: 'durationBeforeDays', labelKey: 'bd.improvements.durationBefore', kind: 'number' },
      { key: 'durationAfterDays', labelKey: 'bd.improvements.durationAfter', kind: 'number' },
      { key: 'durationSource', labelKey: 'bd.improvements.durationSource', kind: 'text' },
      { key: 'savingEstimateHalalas', labelKey: 'bd.improvements.savingEstimate', kind: 'money' },
    ],
  },
};

// ---- «المخاطر والتحديات» ------------------------------------------------------------------------------------------------
export const RISKS: RegisterConfig = {
  name: 'risks',
  /** A phone card: every column, the kind too — a details button for one value is not worth a tap (DECISIONS §46 M8). */
  cardColumns: [0, 1, 2, 3, 4, 5],
  ns: 'bd.risks',
  schema: bdRiskInputSchema,
  states: BD_RISK_STATES,
  fields: [
    { key: 'kind', labelKey: 'bd.common.kind', kind: 'select', required: true, options: coded(BD_RISK_KINDS, 'bd.risks.kinds') },
    { key: 'title', labelKey: 'bd.risks.titleField', kind: 'text', required: true },
    { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department', required: true },
    { key: 'ownerUserId', labelKey: 'bd.risks.owner', kind: 'person', required: true, departmentKey: 'departmentId' },
    { key: 'likelihood', labelKey: 'bd.risks.likelihood', kind: 'select', required: true, options: (m) => levels(m) },
    { key: 'impact', labelKey: 'bd.risks.impact', kind: 'select', required: true, options: (m) => levels(m) },
    { key: 'deadline', labelKey: 'bd.risks.deadline', kind: 'date' },
    { key: 'description', labelKey: 'bd.risks.description', kind: 'textarea', required: true, wide: true },
    { key: 'treatment', labelKey: 'bd.risks.treatment', kind: 'textarea', wide: true },
  ],
  kindFilter: coded(BD_RISK_KINDS, 'bd.risks.kinds'),
  columns: [
    { labelKey: 'bd.risks.titleField', cell: (r) => text(r.title) },
    { labelKey: 'bd.common.kind', cell: (r) => text(r.kindAr) },
    { labelKey: 'bd.risks.owner', cell: (r) => text(r.ownerName) },
    { labelKey: 'bd.risks.deadline', cell: (r) => (r.deadline ? <Day at={String(r.deadline)} /> : '—') },
  ],
  facts: [
    { labelKey: 'bd.common.kind', value: (r) => text(r.kindAr) },
    { labelKey: 'bd.risks.owner', value: (r) => text(r.ownerName) },
    { labelKey: 'bd.risks.likelihood', value: (r) => text(r.likelihoodAr) },
    { labelKey: 'bd.risks.impact', value: (r) => text(r.impactAr) },
    { labelKey: 'bd.risks.deadline', value: (r) => (r.deadline ? <Day at={String(r.deadline)} /> : '—') },
    { labelKey: 'bd.risks.description', value: (r) => text(r.description) },
    { labelKey: 'bd.risks.treatment', value: (r) => text(r.treatment) },
  ],
};

// ---- «التوصيات» ---------------------------------------------------------------------------------------------------------
export const RECOMMENDATIONS: RegisterConfig = {
  name: 'recommendations',
  /** A phone card: every column, the department too — a details button for one value is not worth a tap (DECISIONS §46 M8). */
  cardColumns: [0, 1, 2, 3, 4, 5],
  ns: 'bd.recommendations',
  schema: bdRecommendationInputSchema,
  states: BD_RECOMMENDATION_STATES,
  fields: [
    { key: 'text', labelKey: 'bd.recommendations.text', kind: 'textarea', required: true, wide: true },
    { key: 'source', labelKey: 'bd.recommendations.source', kind: 'select', required: true, options: coded(BD_RECOMMENDATION_SOURCES, 'bd.recommendations.sources') },
    { key: 'departmentId', labelKey: 'bd.door.department', kind: 'department', required: true },
    { key: 'responsibleUserId', labelKey: 'bd.recommendations.responsible', kind: 'person', required: true, departmentKey: 'departmentId' },
    { key: 'dueDate', labelKey: 'bd.recommendations.dueDate', kind: 'date', required: true },
  ],
  kindFilter: coded(BD_RECOMMENDATION_SOURCES, 'bd.recommendations.sources'),
  columns: [
    { labelKey: 'bd.recommendations.text', cell: (r) => <span className="line-clamp-2">{text(r.text)}</span> },
    { labelKey: 'bd.door.department', cell: (r) => text(r.departmentNameAr) },
    { labelKey: 'bd.recommendations.responsible', cell: (r) => text(r.responsibleName) },
    { labelKey: 'bd.recommendations.dueDate', cell: (r) => <Day at={String(r.dueDate)} /> },
  ],
  facts: [
    { labelKey: 'bd.recommendations.text', value: (r) => text(r.text) },
    { labelKey: 'bd.recommendations.source', value: (r) => text(r.sourceAr) },
    { labelKey: 'bd.recommendations.responsible', value: (r) => text(r.responsibleName) },
    { labelKey: 'bd.recommendations.dueDate', value: (r) => <Day at={String(r.dueDate)} /> },
    { labelKey: 'bd.recommendations.approvedBy', value: (r) => text(r.approvedByName) },
  ],
  section: (rec) => <RecommendationTasks rec={rec} />,
};
function RecommendationTasks({ rec }: { rec: Record<string, unknown> }) {
  const { t } = useTranslation();
  return <TasksCard title={t('bd.recommendations.tasks')} tasks={(rec.tasks as never) ?? []} />;
}
export { sar };
