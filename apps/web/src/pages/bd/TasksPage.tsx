import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { BD_TASK_VIEWS, bdTaskInputSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { recordLink } from '@/lib/links';
import { labelOf } from '@/lib/labels';
import { Alert, Badge, Button, Card, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Select, Spinner, Table, Td, Textarea } from '@/shared/ui';
import { useBdMeta, type Paged } from './_data';
import { BdNumber, BdReaderOnly, When, useBdRefusal } from './_ui';
import { usePeople } from './ProjectsPages';

/**
 * «إدارة المهام — الإسناد والمتابعة» [BD §1.4, §1.7; plan §8.1; DECISIONS §35 Q17, Q18]: every task BD assigned, in the
 * platform's one store — each opens on the platform's task page, where the assignee submits it and BD reviews it.
 */
interface Row {
  _id: string;
  number: string;
  title: string;
  assigneeName: string;
  assignerName: string;
  departmentNameAr: string;
  status: string;
  statusAr: string;
  priorityAr: string;
  dueAt: string | null;
  late: boolean;
  source: { type: string; id: string; label: string } | null;
}

export function BdTasksPage() {
  const { t } = useTranslation();
  const meta = useBdMeta();
  const qc = useQueryClient();
  const [sp, setSp] = useSearchParams();
  const view = sp.get('view') ?? 'open';
  const qs = sp.toString();
  const list = useQuery({ queryKey: ['bd', 'tasks', qs], queryFn: () => get<Paged<Row> & { counts: Record<string, number> }>(`/bd/tasks?${qs}`), enabled: !!meta.data?.reader });
  const [f, setF] = useState({ title: '', description: '', departmentId: '', assigneeUserId: '', dueDate: '', priority: 'medium' });
  const people = usePeople(f.departmentId);
  const body = { ...f };
  const { errors, refusal, refused, clear } = useBdRefusal(body, bdTaskInputSchema);
  const send = useMutation({
    mutationFn: () => post('/bd/tasks', body),
    onSuccess: () => {
      clear();
      setF({ title: '', description: '', departmentId: '', assigneeUserId: '', dueDate: '', priority: 'medium' });
      void qc.invalidateQueries({ queryKey: ['bd', 'tasks'] });
    },
    onError: refused,
  });
  const up = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v, ...(k === 'departmentId' ? { assigneeUserId: '' } : {}) }));
  return (
    <BdReaderOnly>
      <div className="space-y-4">
        <PageHeader title={t('bd.tasks.pageTitle')} subtitle={t('bd.tasks.subtitle')} />
        <Card>
          <div className="flex flex-wrap gap-2">
            {BD_TASK_VIEWS.map((v) => (
              <Button key={v} variant={v === view ? 'primary' : 'secondary'} aria-pressed={v === view} onClick={() => setSp(v === 'open' ? {} : { view: v }, { replace: true })}>
                {t(`bd.tasks.views.${v}`)}
                {list.data?.counts[v] !== undefined && <span className="ms-1">({list.data.counts[v]})</span>}
              </Button>
            ))}
          </div>
        </Card>
        {list.isLoading ? (
          <Spinner />
        ) : list.error ? (
          <QueryError error={list.error} onRetry={() => list.refetch()} />
        ) : !list.data?.items.length ? (
          <EmptyState title={t('bd.tasks.empty')} />
        ) : (
          <Card>
            {/* On a phone: the number, the title, the assignee, the due date and the state (DECISIONS §46 M8). */}
            <Table primary={[0, 1, 4, 5, 6]} head={[t('bd.tasks.number'), t('bd.tasks.title'), t('bd.tasks.source'), t('bd.door.department'), t('bd.tasks.assignee'), t('bd.tasks.due'), t('bd.tasks.status')]}>
              {list.data.items.map((x) => (
                <tr key={x._id}>
                  <Td>
                    <BdNumber value={x.number} to={`/tasks/${x._id}`} />
                  </Td>
                  <Td className="min-w-48">{x.title}</Td>
                  <Td>{x.source ? <Link className="text-brand-700 hover:underline" to={recordLink(x.source.type, x.source.id) ?? '#'}>{x.source.label || labelOf('tasks.sources', x.source.type)}</Link> : '—'}</Td>
                  <Td>{x.departmentNameAr}</Td>
                  <Td>{x.assigneeName}</Td>
                  <Td>{x.dueAt ? <When at={x.dueAt} /> : '—'}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      <Badge tone={x.status === 'done' ? 'green' : x.status === 'waiting_review' ? 'amber' : 'slate'}>{x.statusAr}</Badge>
                      {x.late && <Badge tone="red">{t('bd.projects.late')}</Badge>}
                    </span>
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}
        {meta.data?.member && (
          <Card title={t('bd.tasks.new')}>
            {refusal && <Alert kind="error">{refusal}</Alert>}
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label={t('bd.tasks.title')} required error={errors.title}>
                <Input value={f.title} onChange={(e) => up('title', e.target.value)} />
              </Field>
              <Field label={t('bd.door.department')} required error={errors.departmentId}>
                <Select value={f.departmentId} onChange={(e) => up('departmentId', e.target.value)}>
                  <option value="">{t('bd.common.choose')}</option>
                  {(meta.data?.departments ?? []).map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('bd.tasks.assignee')} required error={errors.assigneeUserId}>
                <Select value={f.assigneeUserId} onChange={(e) => up('assigneeUserId', e.target.value)}>
                  <option value="">{t('bd.common.choose')}</option>
                  {(people.data?.items ?? []).map((x) => (
                    <option key={x.userId} value={x.userId}>
                      {x.nameAr}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={t('bd.tasks.due')} required error={errors.dueDate}>
                <Input type="date" value={f.dueDate} onChange={(e) => up('dueDate', e.target.value)} />
              </Field>
              <Field label={t('bd.tasks.priority')} error={errors.priority}>
                <Select value={f.priority} onChange={(e) => up('priority', e.target.value)}>
                  {(['low', 'medium', 'high', 'urgent'] as const).map((p) => (
                    <option key={p} value={p}>
                      {t(`bd.tasks.priorities.${p}`)}
                    </option>
                  ))}
                </Select>
              </Field>
              <div className="sm:col-span-3">
                <Field label={t('bd.tasks.description')} error={errors.description}>
                  <Textarea rows={2} value={f.description} onChange={(e) => up('description', e.target.value)} />
                </Field>
              </div>
            </div>
            {/* The page's last form: on a phone its button stays at the bottom (DECISIONS §46 M8). */}
            <FormActions className="mt-3 md:justify-start">
              <Button loading={send.isPending} onClick={() => send.mutate()}>
                {t('bd.tasks.assign')}
              </Button>
            </FormActions>
          </Card>
        )}
      </div>
    </BdReaderOnly>
  );
}
