import { useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { PRC_PLACEMENTS, containerFigures, serviceFigures, type PrcPriceKind } from '@eayni/shared';
import { patch, post } from '@/lib/api';
import { riyadhToday } from '@/lib/dates';
import { errorMessage, fieldErrorsFrom } from '@/lib/errors';
import { Alert, Button, DateInput, Dialog, Field, FormActions, Input, Select, Textarea } from '@/shared/ui';
import { useToast } from '@/shared/ui/Toast';
import { toHalalas } from '../finance/_data';
import { sar } from './_data';
import { PRICES_KEY, type PrcPriceList, type PrcPriceRow } from './_prices';

type Rules = PrcPriceList['rules'];

/** After any write: the list, the notes and the log are read again. */
function useDone(onClose: () => void) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const toast = useToast();
  return (message = t('prc.prices.saved')) => {
    qc.invalidateQueries({ queryKey: PRICES_KEY });
    toast(message);
    onClose();
  };
}

/** What the typed price comes to, by the same function the server uses; nothing here is sent. */
function Figures({ kind, text, rules }: { kind: PrcPriceKind; text: string; rules: Rules }) {
  const { t } = useTranslation();
  const price = toHalalas(text);
  if (!price) return null;
  const f =
    kind === 'container'
      ? containerFigures(price, rules.markupPercent ?? 0)
      : serviceFigures(price, rules.deliveryIncludesVat);
  const rows: [string, number][] = [
    [
      kind === 'container'
        ? t('prc.prices.minPriceMarkup', { markup: rules.markupPercent })
        : t('prc.prices.netPrice'),
      f.netHalalas,
    ],
    [t('prc.prices.vat'), f.vatHalalas],
    [t('prc.prices.total'), f.totalHalalas],
  ];
  return (
    <dl className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-3 text-sm">
      {rows.map(([label, n]) => (
        <div key={label}>
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="tabular font-semibold text-slate-900">{sar(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

function PriceFields({
  kind,
  rules,
  price,
  day,
  onPrice,
  onDay,
  errors,
  required,
}: {
  kind: PrcPriceKind;
  rules: Rules;
  price: string;
  day: string;
  onPrice: (v: string) => void;
  onDay: (v: string) => void;
  errors: Record<string, string>;
  required?: boolean;
}) {
  const { t } = useTranslation();
  const label =
    kind === 'container'
      ? t('prc.prices.cost')
      : t(rules.deliveryIncludesVat ? 'prc.prices.ratePriceWithVat' : 'prc.prices.netPrice');
  return (
    <>
      <div className="grid grid-cols-2 gap-3">
        <Field
          label={`${label} (${t('common.currency')})`}
          required={required}
          error={errors.priceHalalas}
          hint={required ? undefined : t('prc.prices.priceLater')}
        >
          <Input dir="ltr" inputMode="decimal" value={price} onChange={(e) => onPrice(e.target.value)} />
        </Field>
        <Field
          label={t('prc.prices.validFrom')}
          error={errors.validFrom}
          hint={t('prc.prices.validFromHint')}
        >
          <DateInput min={riyadhToday()} value={day} onChange={(e) => onDay(e.target.value)} />
        </Field>
      </div>
      <Figures kind={kind} text={price} rules={rules} />
    </>
  );
}

const FIELDS = {
  container: ['nameAr', 'productCode', 'availabilityNote'],
  delivery: ['vehicleType', 'fromPlace', 'toPlace'],
  crane: ['city'],
} as const;
const REQUIRED = new Set(['nameAr', 'vehicleType', 'fromPlace', 'toPlace', 'city']);

/** A new item (its first price may wait), or an existing item's details — never its price — with «إيقاف الصنف». */
export function ItemDialog({
  kind,
  item,
  rules,
  canStop,
  onClose,
}: {
  kind: PrcPriceKind;
  item: PrcPriceRow | null;
  rules: Rules;
  canStop: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const done = useDone(onClose);
  const fields = FIELDS[kind];
  const [v, setV] = useState<Record<string, string>>(
    Object.fromEntries([
      ...fields.map((f) => [f, (item as unknown as Record<string, string> | null)?.[f] ?? '']),
      ['placement', item?.placement ?? 'outdoor'],
    ]),
  );
  const [price, setPrice] = useState('');
  const [day, setDay] = useState('');
  const [reason, setReason] = useState('');
  const [local, setLocal] = useState<Record<string, string>>({});
  const [opened] = useState(v);
  const names = [...fields, ...(kind === 'container' ? ['placement'] : [])];
  /** An edit sends what the person changed only: a colleague's change to another field meanwhile stays. */
  const values = () =>
    Object.fromEntries(names.filter((f) => !item || v[f] !== opened[f]).map((f) => [f, v[f]]));
  const save = useMutation({
    mutationFn: () =>
      item
        ? patch(`/procurement/prices/items/${item._id}`, values())
        : post('/procurement/prices/items', {
            kind,
            ...values(),
            ...(price.trim() ? { priceHalalas: toHalalas(price) } : {}),
            ...(day ? { validFrom: day } : {}),
          }),
    onSuccess: () => done(),
  });
  const status = useMutation({
    mutationFn: () =>
      post(`/procurement/prices/items/${item!._id}/status`, { active: !item!.active, note: reason }),
    onSuccess: () => done(t(item!.active ? 'prc.prices.stopDone' : 'prc.prices.restoreDone')),
  });
  const errors = { ...fieldErrorsFrom(save.error), ...local };
  const submit = () => {
    // A price that is not a number is said here: it must not save the item as one without a price.
    const bad: Record<string, string> =
      price.trim() && toHalalas(price) === null ? { priceHalalas: t('prc.prices.priceNotNumber') } : {};
    setLocal(bad);
    if (!Object.keys(bad).length) save.mutate();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? `${t('prc.prices.editItem')} — ${item.internalNumber}` : t(`prc.prices.add.${kind}`)}
    >
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), submit())}>
        {save.isError && <Alert kind="error">{errorMessage(save.error)}</Alert>}
        {kind === 'container' && (
          <Field label={t('prc.prices.fields.placement')} error={errors.placement} required>
            <Select value={v.placement} onChange={(e) => setV({ ...v, placement: e.target.value })}>
              {PRC_PLACEMENTS.map((p) => (
                <option key={p} value={p}>
                  {t(`prc.prices.placement.${p}`)}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {fields.map((f) => (
          <Field
            key={f}
            label={t(`prc.prices.fields.${f}`)}
            required={REQUIRED.has(f)}
            error={errors[f]}
            hint={f === 'productCode' ? t('prc.prices.productCodeHint') : undefined}
          >
            <Input
              dir={f === 'productCode' ? 'ltr' : undefined}
              value={v[f]}
              onChange={(e) => setV({ ...v, [f]: e.target.value })}
            />
          </Field>
        ))}
        {!item && (
          <PriceFields
            kind={kind}
            rules={rules}
            price={price}
            day={day}
            onPrice={setPrice}
            onDay={setDay}
            errors={errors}
          />
        )}
        {item && canStop && (
          <div className="space-y-2 rounded-lg border border-slate-200 p-3">
            <p className="text-sm text-slate-600">
              {t(item.active ? 'prc.prices.stopHint' : 'prc.prices.restoreHint')}
            </p>
            <Field label={t('prc.prices.stopReason')}>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
            {status.isError && <Alert kind="error">{errorMessage(status.error)}</Alert>}
            <Button
              type="button"
              variant="secondary"
              loading={status.isPending}
              onClick={() => status.mutate()}
            >
              {t(item.active ? 'prc.prices.stop' : 'prc.prices.restore')}
            </Button>
          </div>
        )}
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={save.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

/** «سعر جديد»: one more entry with its first day; the old one stays in the log. */
export function PriceDialog({
  item,
  rules,
  onClose,
}: {
  item: PrcPriceRow;
  rules: Rules;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const done = useDone(onClose);
  const [price, setPrice] = useState('');
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  const [local, setLocal] = useState<Record<string, string>>({});
  const now = item.kind === 'container' ? item.costHalalas : item.priceHalalas;
  const m = useMutation({
    mutationFn: () =>
      post(`/procurement/prices/items/${item._id}/prices`, {
        priceHalalas: toHalalas(price),
        ...(day ? { validFrom: day } : {}),
        note,
      }),
    onSuccess: () => done(),
  });
  const errors = { ...fieldErrorsFrom(m.error), ...local };
  const submit = () => {
    const bad: Record<string, string> =
      toHalalas(price) === null ? { priceHalalas: t('prc.prices.priceNotNumber') } : {};
    setLocal(bad);
    if (!Object.keys(bad).length) m.mutate();
  };
  return (
    <Dialog open onClose={onClose} title={`${t('prc.prices.newPrice')} — ${item.label}`}>
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), submit())}>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <p className="text-sm text-slate-600">{t('prc.prices.priceNow', { price: sar(now) })}</p>
        <PriceFields
          kind={item.kind}
          rules={rules}
          price={price}
          day={day}
          onPrice={setPrice}
          onDay={setDay}
          errors={errors}
          required
        />
        <Field label={t('prc.prices.note')} error={errors.note}>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <p className="text-xs text-slate-500">{t('prc.prices.appendOnlyHint')}</p>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.save')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

export function HistoryDialog({
  item,
  onClose,
  children,
}: {
  item: PrcPriceRow;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} title={`${t('prc.prices.log.title')} — ${item.label}`}>
      {children}
    </Dialog>
  );
}

/** «ملاحظة مراجعة» from Operations on one rate or on the whole list: Procurement is notified; no price changes. */
export function ReviewDialog({
  kind,
  item,
  onClose,
}: {
  kind: 'delivery' | 'crane';
  item: PrcPriceRow | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const done = useDone(onClose);
  const [note, setNote] = useState('');
  const m = useMutation({
    mutationFn: () =>
      post('/procurement/prices/reviews', { kind, ...(item ? { itemId: item._id } : {}), note }),
    onSuccess: () => done(t('prc.prices.review.sent')),
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${t('prc.prices.review.add')} — ${item ? item.label : t(`prc.prices.tabs.${kind}`)}`}
    >
      <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), m.mutate())}>
        {m.isError && <Alert kind="error">{errorMessage(m.error)}</Alert>}
        <Field
          label={t('prc.prices.review.note')}
          required
          hint={t('prc.prices.review.hint')}
          error={fieldErrorsFrom(m.error).note}
        >
          <Textarea rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormActions>
          <Button type="button" variant="secondary" onClick={onClose}>
            {t('actions.cancel')}
          </Button>
          <Button type="submit" loading={m.isPending}>
            {t('actions.send')}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}
