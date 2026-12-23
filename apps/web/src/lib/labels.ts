import i18n from '../i18n';

/**
 * The Arabic name of a stored code through its locale dictionary `<prefix>.<code>` (QA-b, common cause 1 of
 * docs/QA_SWEEP_2026-12.md): the screen never shows the raw code, the key or «undefined». An empty value reads «—»; a
 * code the dictionary does not name (or a key that holds a section, not a word) reads «غير معروف».
 */
export function labelOf(prefix: string, code: string | null | undefined): string {
  if (code === null || code === undefined || code === '') return '—';
  const key = `${prefix}.${code}`;
  const v: unknown = i18n.exists(key) ? i18n.t(key, { returnObjects: true }) : undefined;
  return typeof v === 'string' && v ? v : i18n.t('common.unknownValue');
}

/** Who acted, as a log line shows it: the system actor by name, a person by the e-mail the log stores. */
export function actorLabel(email: string | null | undefined): string {
  if (!email) return '';
  return email === 'system' ? i18n.t('common.systemActor') : email;
}
