import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { legalAttachInboundSchema, legalDiscardInboundSchema, legalInboundMailSchema } from '@eayni/shared';
import { get, post } from '@/lib/api';
import { Alert, Badge, Button, Dialog, EmptyState, Field, FormActions, Input, PageHeader, QueryError, Spinner, Td, Textarea } from '@/shared/ui';
import { TAP_BUTTON } from '../_phone';
import { useToast } from '@/shared/ui/Toast';
import { FilesInput, Row, type Picked } from '../procurement/_ui';
import { useLegalMeta, type LegalFile } from './_data';
import { FileList, LegalNumber, LegalTable, Ltr, When, WithNumbers, useLegalRefusal } from './_ui';

interface InboundRow {
  _id: string;
  from: string;
  subject: string;
  receivedAt: string;
  source: string;
  match: 'matched' | 'unmatched' | 'attached' | 'discarded';
  matchAr: string;
  reason: string | null;
  reasonAr: string;
  requestId: string | null;
  attachmentCount: number;
  decidedByNameAr: string;
  decidedAt: string | null;
  decisionNote: string;
}
interface InboundFull extends InboundRow {
  to: string[];
  bodyText: string;
  attachments: LegalFile[];
  request: { _id: string; number: string; title: string } | null;
}
const MATCH_TONE: Record<InboundRow['match'], 'amber' | 'green' | 'blue' | 'slate'> = { unmatched: 'amber', matched: 'green', attached: 'blue', discarded: 'slate' };

/** Attach to a request by its number, or discard with a reason [DECISIONS §33 c]: Legal decides, never the system. */
function Decide({ m, onDone }: { m: InboundFull; onDone: () => void }) {
  const { t } = useTranslation();
  const toast = useToast();
  const [mode, setMode] = useState<'attach' | 'discard' | null>(null);
  const [requestNumber, setNumber] = useState('');
  const [note, setNote] = useState('');
  const body = mode === 'attach' ? { requestNumber, note: note || undefined } : { reason: note };
  const { errors, refusal, refused, clearBanner, clear } = useLegalRefusal(mode === 'attach' ? legalAttachInboundSchema : mode === 'discard' ? legalDiscardInboundSchema : null, body);
  const act = useMutation({
    mutationFn: () => post(`/legal/inbound/${m._id}/${mode === 'attach' ? 'attach' : 'discard'}`, body),
    onSuccess: () => {
      toast(mode === 'attach' ? t('legal.unmatched.attached') : t('legal.unmatched.discarded'));
      onDone();
    },
    onError: refused,
  });
  const choose = (next: 'attach' | 'discard') => {
    if (next !== mode) clear();
    setMode(next);
  };
  if (m.match !== 'unmatched') return null;
  return (
    <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
      <div className="flex flex-wrap gap-2">
        <Button variant={mode === 'attach' ? 'primary' : 'secondary'} aria-pressed={mode === 'attach'} onClick={() => choose('attach')}>
          {t('legal.unmatched.attach')}
        </Button>
        <Button variant={mode === 'discard' ? 'danger' : 'secondary'} aria-pressed={mode === 'discard'} onClick={() => choose('discard')}>
          {t('legal.unmatched.discard')}
        </Button>
      </div>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      {mode && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            clearBanner();
            act.mutate();
          }}
        >
          {mode === 'attach' && (
            <Field label={t('legal.fields.number')} error={errors.requestNumber} required>
              <Input dir="ltr" value={requestNumber} onChange={(e) => setNumber(e.target.value)} placeholder="LEG-2026-00001" />
            </Field>
          )}
          <Field label={mode === 'attach' ? t('legal.unmatched.note') : t('legal.unmatched.reason')} error={errors.note || errors.reason} required={mode === 'discard'}>
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <FormActions className="md:justify-start">
            <Button type="submit" loading={act.isPending} variant={mode === 'discard' ? 'danger' : 'primary'}>
              {mode === 'attach' ? t('legal.unmatched.confirmAttach') : t('legal.unmatched.confirmDiscard')}
            </Button>
          </FormActions>
        </form>
      )}
    </div>
  );
}

/** «ردود غير مطابقة» [DECISIONS §33 c; Q15]: every mail the port could not match, with its reason; and the full register. */
export function LegalUnmatchedPage() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const meta = useLegalMeta();
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['legal', 'inbound', all], queryFn: () => get<{ waiting: number; items: InboundRow[] }>(`/legal/inbound?match=${all ? 'all' : 'unmatched'}`), enabled: !!meta.data?.officer });
  const one = useQuery({ queryKey: ['legal', 'inbound', 'one', open], queryFn: () => get<InboundFull>(`/legal/inbound/${open}`), enabled: !!open });
  if (meta.isLoading) return <Spinner />;
  if (meta.isError) return <QueryError error={meta.error} onRetry={() => meta.refetch()} />;
  if (!meta.data!.officer) return <EmptyState title={meta.data!.noPlaceAr ?? t('legal.unmatched.noReach')} />;
  return (
    <>
      <PageHeader title={t('legal.unmatched.title')} subtitle={t('legal.unmatched.subtitle')} />
      <label className="mb-3 inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm">
        <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
        {t('legal.unmatched.showAll')}
      </label>
      {q.isError ? (
        <QueryError error={q.error} onRetry={() => q.refetch()} />
      ) : q.isLoading || !q.data ? (
        <Spinner />
      ) : !q.data.items.length ? (
        <EmptyState title={all ? t('legal.unmatched.emptyAll') : t('legal.unmatched.empty')} />
      ) : (
        <LegalTable head={[t('legal.outbox.from'), t('legal.outbox.subject'), t('legal.unmatched.state'), t('legal.unmatched.receivedAt'), '']}>
          {q.data.items.map((m) => (
            <tr key={m._id} className="hover:bg-slate-50">
              <Td>
                <Ltr className="text-xs">{m.from}</Ltr>
              </Td>
              <Td className="break-words">
                <WithNumbers text={m.subject} />
              </Td>
              <Td>
                <span className="flex flex-col gap-1">
                  <Badge tone={MATCH_TONE[m.match]}>{m.matchAr}</Badge>
                  {m.reasonAr && <span className="text-xs text-slate-600">{m.reasonAr}</span>}
                </span>
              </Td>
              <Td>
                <When at={m.receivedAt} />
              </Td>
              <Td>
                <Button variant="ghost" className={`min-h-9 px-3 py-1 ${TAP_BUTTON}`} onClick={() => setOpen(m._id)}>
                  {t('legal.outbox.view')}
                </Button>
              </Td>
            </tr>
          ))}
        </LegalTable>
      )}
      <Dialog open={!!open} onClose={() => setOpen(null)} title={t('legal.unmatched.message')}>
        {one.isLoading || !one.data ? (
          <Spinner />
        ) : (
          <div className="space-y-2">
            <Row label={t('legal.outbox.from')}>
              <Ltr>{one.data.from}</Ltr>
            </Row>
            <Row label={t('legal.unmatched.receivedAt')}>
              <When at={one.data.receivedAt} />
            </Row>
            <Row label={t('legal.outbox.subject')}>
              <WithNumbers text={one.data.subject} />
            </Row>
            <Row label={t('legal.unmatched.state')}>
              {one.data.matchAr}
              {one.data.reasonAr ? ` — ${one.data.reasonAr}` : ''}
            </Row>
            {one.data.request && (
              <Row label={t('legal.unmatched.request')}>
                <LegalNumber value={one.data.request.number} to={`/legal/requests/${one.data.request._id}`} />
              </Row>
            )}
            {one.data.decidedByNameAr && (
              <Row label={t('legal.unmatched.decision')}>
                <bdi>{one.data.decidedByNameAr}</bdi> — <When at={one.data.decidedAt} />
                {one.data.decisionNote && (
                  <>
                    {' — '}
                    <bdi>{one.data.decisionNote}</bdi>
                  </>
                )}
              </Row>
            )}
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-50 p-3 text-sm text-slate-800">
              <WithNumbers text={one.data.bodyText} />
            </pre>
            <FileList files={one.data.attachments} />
            <Decide
              m={one.data}
              onDone={() => {
                qc.invalidateQueries({ queryKey: ['legal'] });
                setOpen(null);
              }}
            />
          </div>
        )}
      </Dialog>
    </>
  );
}

/**
 * «محاكاة رد من الممثل القانوني» [DECISIONS §33 c, Q26]: outside production only, the officer types the mail the
 * representative would send; it goes through the same port as a real one (matching, «ردود غير مطابقة»).
 */
export function SimulateReplyDialog({ open, onClose, from, subject }: { open: boolean; onClose: () => void; from: string; subject: string }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const [form, setForm] = useState({ from, subject, body: '' });
  const [files, setFiles] = useState<Picked[]>([]);
  const body = { ...form, attachmentIds: files.map((f) => f.attachmentId) };
  const { errors, refusal, refused, clearBanner } = useLegalRefusal(legalInboundMailSchema, body);
  const send = useMutation({
    mutationFn: () => post<InboundRow>('/legal/inbound/simulate', body),
    onSuccess: (m) => {
      qc.invalidateQueries({ queryKey: ['legal'] });
      toast(m.match === 'matched' ? t('legal.simulate.matched') : t('legal.simulate.unmatched', { reason: m.reasonAr }), m.match === 'matched' ? 'success' : 'error');
      onClose();
    },
    onError: refused,
  });
  return (
    <Dialog open={open} onClose={onClose} title={t('legal.simulate.title')}>
      <p className="mb-2 text-sm text-slate-600">{t('legal.simulate.hint')}</p>
      {refusal && <Alert kind="error">{refusal}</Alert>}
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          clearBanner();
          send.mutate();
        }}
      >
        <Field label={t('legal.outbox.from')} error={errors.from} required>
          <Input dir="ltr" value={form.from} onChange={(e) => setForm({ ...form, from: e.target.value })} />
        </Field>
        <Field label={t('legal.outbox.subject')} error={errors.subject} required>
          <Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
        </Field>
        <Field label={t('legal.simulate.body')} error={errors.body} required>
          <Textarea rows={5} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} />
        </Field>
        <Field label={t('legal.fields.attachments')} error={errors.attachmentIds}>
          <FilesInput files={files} onChange={setFiles} />
        </Field>
        <FormActions className="md:justify-start">
          <Button type="submit" loading={send.isPending}>
            {t('legal.simulate.send')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
