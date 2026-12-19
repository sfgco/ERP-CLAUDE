import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { get } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { Badge, Button, Card } from '@/shared/ui';
import { downloadAttachment } from '@/shared/files/FileUploader';
import { kg, type RequestKind } from './_data';

/**
 * «صور الزيارة ومستنداتها» [SUS §6.2, §9; DECISIONS §43 Q21, Q23]: the visits Operations made for this request, each with
 * its photos before and after, the inspection and weight photos, the report and the proof — read from Operations'
 * `GET /ops/sources/:type/:id/visits`, never copied. Read and download only; the API answers 404 to anyone the request
 * does not open to, and then the block is not drawn.
 */
interface VisitFile {
  attachmentId: string;
  name: string;
}
interface SourceVisit {
  _id: string;
  number: string;
  typeAr: string;
  scheduledStart: string;
  finishedAt: string | null;
  stateAr: string;
  result: string;
  reason: string;
  totalKg: number;
  files: { key: string; labelAr: string; files: VisitFile[] }[];
}
const SOURCE_TYPE: Record<RequestKind, string> = {
  initiative: 'sus_initiative',
  destruction: 'sus_destruction',
};

export function VisitFiles({ kind, id }: { kind: RequestKind; id: string }) {
  const { t } = useTranslation();
  const { formatDateTime } = usePrefs();
  const q = useQuery({
    queryKey: ['sustainability', 'visits', kind, id],
    queryFn: () => get<{ items: SourceVisit[] }>(`/ops/sources/${SOURCE_TYPE[kind]}/${id}/visits`),
    retry: false,
  });
  if (!q.data) return null;
  return (
    <Card title={t('sus.visitFiles.title')}>
      {!q.data.items.length ? (
        <p className="text-xs text-slate-500">{t('sus.visitFiles.none')}</p>
      ) : (
        <div className="space-y-3">
          {q.data.items.map((v) => {
            const groups = v.files.filter((g) => g.files.length);
            return (
              <section key={v._id} className="rounded-lg border border-slate-100 p-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">
                    <span className="tabular">{v.number}</span> — {v.typeAr}
                  </span>
                  <Badge tone="blue">{v.stateAr}</Badge>
                </div>
                <p className="mt-1 text-xs text-slate-500 tabular">
                  {formatDateTime(v.finishedAt ?? v.scheduledStart)}
                </p>
                {(v.result || v.reason) && (
                  <p className="mt-1 text-xs text-slate-600">{v.result || v.reason}</p>
                )}
                {v.totalKg > 0 && (
                  <p className="mt-1 text-xs text-slate-600">
                    {t('sus.visitFiles.weight')}: <span className="tabular">{kg(v.totalKg)}</span>
                  </p>
                )}
                {!groups.length ? (
                  <p className="mt-2 text-xs text-slate-500">{t('sus.visitFiles.noFiles')}</p>
                ) : (
                  groups.map((g) => (
                    <div key={g.key} className="mt-2">
                      <div className="mb-1 text-xs text-slate-500">{g.labelAr}</div>
                      <div className="flex flex-wrap gap-2">
                        {g.files.map((f) => (
                          <Button
                            key={f.attachmentId}
                            variant="secondary"
                            onClick={() => downloadAttachment(f.attachmentId)}
                          >
                            <span className="max-w-[14rem] truncate">{f.name}</span>
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
}
