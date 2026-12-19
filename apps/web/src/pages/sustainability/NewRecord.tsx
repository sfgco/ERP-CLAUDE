import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Dialog } from '@/shared/ui';
import { useSusMeta } from './_data';

/**
 * «تسجيل جديد» [SUS §2.2, §6, §9, §12; DECISIONS §43 Q6 (c)]: asks which record, says in one line what each one is, and
 * opens that record's own form — the records stay separate, with their states and routes. From an entity's page the
 * form opens with the entity filled in, and only the records linked to an entity are offered. The existing buttons on
 * each page stay.
 */
const TYPES = [
  { key: 'initiative', to: '/sustainability/initiatives', can: 'createInitiative', ofEntity: true },
  { key: 'destruction', to: '/sustainability/destruction', can: 'createDestruction', ofEntity: true },
  { key: 'partnership', to: '/sustainability/partnerships', can: 'createPartnership', ofEntity: true },
  { key: 'grant', to: '/sustainability/grants', can: 'createGrant', ofEntity: true },
  { key: 'entity', to: '/sustainability/partners', can: 'createEntity', ofEntity: false },
  { key: 'volunteering', to: '/sustainability/volunteering', can: 'createVolunteering', ofEntity: false },
] as const;

export function useNewRecordTypes(entityId?: string) {
  const meta = useSusMeta();
  return TYPES.filter((x) => !!meta.data?.can[x.can] && (!entityId || x.ofEntity));
}

export function NewRecordDialog({ entityId, onClose }: { entityId?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const types = useNewRecordTypes(entityId);
  return (
    <Dialog open onClose={onClose} title={entityId ? t('sus.newRecord.forEntity') : t('sus.newRecord.title')}>
      <p className="mb-3 text-sm text-slate-600">{t('sus.newRecord.ask')}</p>
      <ul className="space-y-2">
        {types.map((x) => (
          <li key={x.key}>
            <Link
              to={`${x.to}?new=1${entityId ? `&entityId=${entityId}` : ''}`}
              onClick={onClose}
              className="block rounded-lg border border-slate-200 p-3 hover:border-brand-300"
            >
              <span className="block font-medium text-slate-900">
                {t(`sus.newRecord.types.${x.key}.label`)}
              </span>
              <span className="block text-xs text-slate-500">{t(`sus.newRecord.types.${x.key}.what`)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

/** One line per record type on the department's home: what each one is (§3.3's table). */
export function RecordTypesGuide() {
  const { t } = useTranslation();
  const keys = [...TYPES.map((x) => x.key), 'agreement', 'leads'] as const;
  return (
    <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
      {keys.map((k) => (
        <div key={k} className="rounded-lg border border-slate-200 p-2">
          <dt className="font-medium text-slate-900">{t(`sus.newRecord.types.${k}.label`)}</dt>
          <dd className="text-xs text-slate-500">{t(`sus.newRecord.types.${k}.what`)}</dd>
        </div>
      ))}
    </dl>
  );
}
