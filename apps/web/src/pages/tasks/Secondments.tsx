import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get, post } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { usePrefs } from '@/lib/preferences';
import { FileUploader, downloadAttachment } from '@/shared/files/FileUploader';
import {
  Badge,
  Button,
  Card,
  Dialog,
  EmptyState,
  Field,
  FormActions,
  PageHeader,
  QueryError,
  Spinner,
  Table,
  Td,
  Textarea,
} from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { useReports } from '../reports/_data';

/**
 * «تقارير الانتداب» (EP5) [EP §5.3, §14; DECISIONS §40 Q19 (a)]: one door for the EP §5.3 report of each secondment
 * (the upload, the reminders, the direct manager told) and the employee reports of type «انتداب». «مهامي» shows mine;
 * «لوحة تحكم الفريق» shows the team's. The upload is the same `POST /hr/me/secondment-report`; only the screen moved.
 */
export interface SecondmentView {
  current: boolean;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  reportAttachmentId: string | null;
  reportedAt: string | null;
  reportNotes: string;
  reportState: 'reported' | 'due' | 'running';
  remindersSent: number[];
}
interface TeamSecondmentRow {
  employeeId: string;
  fullNameAr: string;
  employeeNumber: string;
  secondments: SecondmentView[];
}
const STATE_TONE = { reported: 'green', due: 'amber', running: 'blue' } as const;

function ReportState({ s }: { s: SecondmentView }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Badge tone={STATE_TONE[s.reportState]}>{t(`secondments.state.${s.reportState}`)}</Badge>
      {s.reportedAt && <span className="text-xs text-slate-500">{formatDate(s.reportedAt)}</span>}
      {s.reportAttachmentId && (
        <button
          type="button"
          className="text-sm text-brand-700 underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
          onClick={() => downloadAttachment(s.reportAttachmentId!)}
        >
          {t('files.download')}
        </button>
      )}
    </span>
  );
}

/** The employee reports of type «انتداب» (EP §14), mine or the team's. */
function SecondmentEmployeeReports({ view }: { view: 'mine' | 'team' }) {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useReports({ view, type: 'secondment', limit: 50 });
  return (
    <Card
      title={t('secondments.employeeReports')}
      actions={
        <Link
          to={view === 'mine' ? '/me/reports' : '/reports'}
          className="text-sm text-brand-700 hover:underline max-md:inline-flex max-md:min-h-11 max-md:items-center"
        >
          {t('secondments.allReports')}
        </Link>
      }
    >
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={t('secondments.noEmployeeReports')} />
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {q.data.items.map((r) => (
            <li key={r._id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Link to={`/reports/${r._id}`} className="text-brand-700 hover:underline max-md:py-3">
                <span className="font-mono text-xs" dir="ltr">
                  {r.number}
                </span>{' '}
                — {r.title}
              </Link>
              <span className="text-xs text-slate-500">
                {view === 'team' && r.employee ? `${r.employee.fullNameAr} — ` : ''}
                {formatDate(r.submittedAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** The upload of the EP §5.3 report — a new upload replaces the old one (review H11); the direct manager is told. */
export function SecondmentReportDialog({
  open,
  onClose,
  onSent,
}: {
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const [att, setAtt] = useState<string>();
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!att) return;
    setBusy(true);
    try {
      await post('/hr/me/secondment-report', { attachmentId: att, notes: notes || undefined });
      toast(t('profile.reportSent'));
      onSent();
      onClose();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onClose={onClose} title={t('profile.uploadSecondmentReport')}>
      <div className="space-y-3">
        <Field label={t('files.attachment')} required>
          <FileUploader onUploaded={(a) => setAtt(a.attachmentId)} />
        </Field>
        <Field label={t('hr.notes')}>
          <Textarea rows={3} value={notes} onChange={(ev) => setNotes(ev.target.value)} />
        </Field>
        <FormActions>
          <Button variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button onClick={send} disabled={!att} loading={busy}>
            {t('actions.send')}
          </Button>
        </FormActions>
      </div>
    </Dialog>
  );
}

/** «مهامي» › «تقارير الانتداب». */
export function MySecondmentsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['hr', 'me', 'secondments'],
    queryFn: () => get<{ items: SecondmentView[]; canUpload: boolean }>('/hr/me/secondments'),
  });
  const current = q.data?.items.find((s) => s.current);
  return (
    <>
      <PageHeader
        title={t('secondments.mineTitle')}
        subtitle={t('secondments.mineSubtitle')}
        actions={
          q.data?.canUpload && (
            <Button onClick={() => setOpen(true)}>
              {current?.reportedAt
                ? t('profile.replaceSecondmentReport')
                : t('profile.uploadSecondmentReport')}
            </Button>
          )
        }
      />
      <div className="space-y-4">
        <Card title={t('secondments.list')}>
          {q.isError ? (
            <QueryError error={q.error} onRetry={() => q.refetch()} />
          ) : !q.data ? (
            <Spinner />
          ) : !q.data.items.length ? (
            <EmptyState title={t('secondments.none')} />
          ) : (
            <Table
              head={[
                t('hr.secondmentDestination'),
                t('calendar.start'),
                t('calendar.end'),
                t('profile.secondmentReport'),
              ]}
            >
              {q.data.items.map((s, i) => (
                <tr key={i}>
                  <Td className="font-medium">
                    {s.destination} {s.current && <Badge tone="brand">{t('secondments.current')}</Badge>}
                  </Td>
                  <Td className="tabular">{s.startDate ? formatDate(s.startDate) : '—'}</Td>
                  <Td className="tabular">{s.endDate ? formatDate(s.endDate) : '—'}</Td>
                  <Td>
                    <ReportState s={s} />
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <SecondmentEmployeeReports view="mine" />
      </div>
      <SecondmentReportDialog
        open={open}
        onClose={() => setOpen(false)}
        onSent={() => (
          qc.invalidateQueries({ queryKey: ['hr', 'me'] }),
          qc.invalidateQueries({ queryKey: ['me'] })
        )}
      />
    </>
  );
}

/** «لوحة تحكم الفريق» › «تقارير الانتداب»: the team's secondments with their report state and the reminders sent. */
export function TeamSecondmentsPage() {
  const { t } = useTranslation();
  const { formatDate } = usePrefs();
  const q = useQuery({
    queryKey: ['hr', 'team', 'secondments'],
    queryFn: () => get<{ items: TeamSecondmentRow[] }>('/hr/team/secondments'),
  });
  const rows =
    q.data?.items.flatMap((e) => e.secondments.map((s, i) => ({ e, s, key: `${e.employeeId}-${i}` }))) ?? [];
  return (
    <>
      <PageHeader title={t('secondments.teamTitle')} subtitle={t('secondments.teamSubtitle')} />
      <div className="space-y-4">
        <Card title={t('secondments.list')}>
          {q.isError ? (
            <QueryError error={q.error} onRetry={() => q.refetch()} />
          ) : !q.data ? (
            <Spinner />
          ) : !rows.length ? (
            <EmptyState title={t('secondments.noneTeam')} />
          ) : (
            <Table
              head={[
                t('hr.employee'),
                t('hr.secondmentDestination'),
                t('calendar.start'),
                t('calendar.end'),
                t('profile.secondmentReport'),
                t('secondments.reminders'),
              ]}
            >
              {rows.map(({ e, s, key }) => (
                <tr key={key}>
                  <Td className="font-medium">
                    {e.fullNameAr}{' '}
                    <span className="text-xs text-slate-500" dir="ltr">
                      {e.employeeNumber}
                    </span>
                  </Td>
                  <Td>
                    {s.destination} {s.current && <Badge tone="brand">{t('secondments.current')}</Badge>}
                  </Td>
                  <Td className="tabular">{s.startDate ? formatDate(s.startDate) : '—'}</Td>
                  <Td className="tabular">{s.endDate ? formatDate(s.endDate) : '—'}</Td>
                  <Td>
                    <ReportState s={s} />
                  </Td>
                  <Td className="tabular">{s.current ? s.remindersSent.length : '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
        <SecondmentEmployeeReports view="team" />
      </div>
    </>
  );
}
