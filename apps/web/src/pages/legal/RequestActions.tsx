import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { post } from '@/lib/api';
import { Button, Card } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import type { LegalFull } from './_data';
import { reason } from './_ui';

/** The actions open to the viewer on a request; the API decides (`can`) and enforces each rule. */
export function LegalRequestActions({ r }: { r: LegalFull }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ['legal'] });
    toast(msg);
  };
  const sendAgain = useMutation({
    mutationFn: () => post<{ mail: { deliveryAr: string } }>(`/legal/requests/${r._id}/send-again`),
    onSuccess: (x) => done(t('legal.actions.sentAgain', { mail: x.mail.deliveryAr })),
    onError: (e) => toast(reason(e), 'error'),
  });
  if (!Object.values(r.can).some(Boolean)) return null;
  return (
    <Card title={t('legal.actions.title')}>
      <div className="flex flex-col gap-2">
        {r.can.sendAgain && (
          <Button variant="secondary" loading={sendAgain.isPending} onClick={() => sendAgain.mutate()}>
            {t('legal.actions.sendAgain')}
          </Button>
        )}
      </div>
    </Card>
  );
}
