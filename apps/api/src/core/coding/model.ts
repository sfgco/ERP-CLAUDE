import { Schema, model, type InferSchemaType } from 'mongoose';
import { CODE_EVENT_TYPES, CODE_STATES } from '@eayni/shared';

/**
 * «الترميز» [POL-ADM-001; DECISIONS §47]. The coding core writes only these three collections. Nothing in them is ever
 * deleted (control 3: a number is never reused); a number and what was recorded with it at issue never change
 * (controls 2, 4) — the hooks below refuse it at the model, whatever the caller (golden rule 1, belt and braces).
 */

/** Refuses every delete of a collection that keeps history (controls 3, 7). Reused by the incoming register (NUM2). */
export function refuseDeletes(schema: Schema, what: string): void {
  const refuse = () => {
    throw new Error(`${what}: لا يُحذف شيء من هذا السجل`);
  };
  schema.pre(['deleteOne', 'deleteMany', 'findOneAndDelete'], { document: false, query: true }, refuse);
  schema.pre('deleteOne', { document: true, query: false }, refuse);
}

/** The update operators' target paths (`$set.a.b` → `a.b`); a replacement (no operator) targets every path. */
function targetedPaths(update: unknown): { paths: string[]; replacement: boolean } {
  if (!update || typeof update !== 'object') return { paths: [], replacement: false };
  if (Array.isArray(update)) return { paths: ['*'], replacement: true }; // an aggregation pipeline update
  const entries = Object.entries(update as Record<string, unknown>);
  const operators = entries.filter(([k]) => k.startsWith('$'));
  if (!operators.length) return { paths: entries.map(([k]) => k), replacement: true };
  const paths: string[] = [];
  for (const [op, body] of operators) {
    if (op === '$setOnInsert' || !body || typeof body !== 'object') continue;
    paths.push(...Object.keys(body as Record<string, unknown>));
    // `$rename: { a: 'b' }` also writes `b`.
    if (op === '$rename') paths.push(...Object.values(body as Record<string, string>).map(String));
  }
  return { paths, replacement: false };
}

/**
 * Refuses a change to any of `fields` once the row exists: on a document's save, and on every update or replacement
 * (`$setOnInsert` stays allowed — it only writes a new row). A path inside a field (`incoming.originalNumber`) counts.
 */
export function freeze(
  schema: Schema,
  fields: readonly string[],
  what: string,
  opts: { noUpdates?: boolean } = {},
): void {
  const hit = (path: string) =>
    fields.some((f) => path === f || path.startsWith(`${f}.`) || f.startsWith(`${path}.`));
  // mongoose 9 hooks have no `next()`: a hook refuses by throwing (DECISIONS §48).
  schema.pre('save', function () {
    if (this.isNew) return;
    if (opts.noUpdates) throw new Error(`${what}: سجل لا يُعدَّل بعد إدراجه`);
    const changed = fields.filter((f) => this.isModified(f));
    if (changed.length) throw new Error(`${what}: لا يُعدَّل ${changed.join('، ')} بعد صدوره`);
  });
  schema.pre(
    ['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace'],
    { document: false, query: true },
    function () {
      const options = this.getOptions() as { overwriteImmutable?: boolean };
      const { paths, replacement } = targetedPaths(this.getUpdate());
      if (opts.noUpdates && (paths.length || replacement))
        throw new Error(`${what}: سجل لا يُعدَّل بعد إدراجه`);
      if (replacement || options.overwriteImmutable)
        throw new Error(`${what}: لا يُستبدل السجل ولا تُتجاوز حمايته`);
      const bad = paths.filter((p) => p === '*' || hit(p));
      if (bad.length) throw new Error(`${what}: لا يُعدَّل ${bad.join('، ')} بعد صدوره`);
    },
  );
  schema.pre('bulkWrite', function () {
    throw new Error(`${what}: لا تُكتب السجلات دفعة واحدة`);
  });
}

// ---- The registry of types and classifications -----------------------------------------------------------------------
const codingClassificationSchema = new Schema(
  {
    /** `CTR-SRV`: the type and the classification. Never changed, never deleted (the request: «ما ينحذف ولا ينعدّل»). */
    code: { type: String, required: true, unique: true },
    type: { type: String, required: true, index: true },
    classification: { type: String, required: true },
    /** The policy table's group of the type («العقود»). */
    groupAr: { type: String, required: true },
    nameAr: { type: String, required: true },
    nameEn: { type: String, required: true },
    /** One of the 26 codes of the policy's table (their names are the policy's text — C9). */
    seeded: { type: Boolean, required: true, default: false },
    /** A stopped classification issues no number; its numbers stay (C8). */
    active: { type: Boolean, required: true, default: true, index: true },
    deactivatedAt: { type: Date, default: null },
    deactivatedBy: { type: String, default: null },
    deactivationNote: { type: String, default: '' },
    /** The reference of «إدارة الجودة والتطوير»'s approval of a new classification. */
    approvalRef: { type: String, default: '' },
    createdBy: { type: String, default: null },
    createdByName: { type: String, default: '' },
  },
  { timestamps: true, versionKey: false },
);
freeze(codingClassificationSchema, ['code', 'type', 'classification', 'seeded'], 'سجل التصنيفات');
refuseDeletes(codingClassificationSchema, 'سجل التصنيفات');
export type CodingClassificationDoc = InferSchemaType<typeof codingClassificationSchema>;
export const CodingClassification = model('CodingClassification', codingClassificationSchema);

// ---- «سجل الترميز»: one row per issued number -------------------------------------------------------------------------
const personSchema = new Schema(
  { userId: { type: String, default: null }, nameAr: { type: String, default: '' } },
  { _id: false },
);

const documentCodeSchema = new Schema(
  {
    /** `CTR-SRV-2026-001`: unique, never reused, never changed. */
    code: { type: String, required: true, unique: true },
    classification: { type: String, required: true, index: true },
    type: { type: String, required: true, index: true },
    year: { type: Number, required: true },
    seq: { type: Number, required: true },
    /** The owning module's document: its kind key and id, its title, department and page, as at issue. */
    documentType: { type: String, required: true },
    documentId: { type: String, required: true },
    title: { type: String, required: true },
    departmentId: { type: Schema.Types.ObjectId, ref: 'Department', required: true, index: true },
    link: { type: String, required: true },
    issuedAt: { type: Date, required: true, index: true },
    issuedBy: { type: personSchema, required: true },
    state: { type: String, enum: CODE_STATES, required: true, default: 'approved', index: true },
    /** Control 6: the number this one amends, and (on the original) the number that amended it. */
    amendsCode: { type: String, default: null },
    amendmentReason: { type: String, default: '' },
    amendedBy: { type: String, default: null },
    supersededAt: { type: Date, default: null },
    /** Control 5: the document was cancelled; it keeps its number. */
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: personSchema, default: null },
    cancelReason: { type: String, default: '' },
    /** Control 8: an incoming document — the sender's own number and name. */
    incoming: {
      type: new Schema(
        { originalNumber: { type: String, required: true }, senderName: { type: String, required: true } },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true, versionKey: false },
);
// One live number per document, whoever calls at the same moment (DECISIONS §47 C4).
documentCodeSchema.index(
  { documentType: 1, documentId: 1 },
  { unique: true, partialFilterExpression: { state: 'approved' }, name: 'one_live_code_per_document' },
);
documentCodeSchema.index({ documentType: 1, documentId: 1, issuedAt: -1 });
documentCodeSchema.index({ classification: 1, year: 1, seq: 1 }, { unique: true });
/** What is recorded at issue never changes; only the state and its marks (cancel, superseded) are written later. */
export const DOCUMENT_CODE_FROZEN = [
  'code',
  'classification',
  'type',
  'year',
  'seq',
  'documentType',
  'documentId',
  'title',
  'departmentId',
  'link',
  'issuedAt',
  'issuedBy',
  'amendsCode',
  'amendmentReason',
  'incoming',
] as const;
freeze(documentCodeSchema, DOCUMENT_CODE_FROZEN, 'سجل الترميز');
refuseDeletes(documentCodeSchema, 'سجل الترميز');
export type DocumentCodeDoc = InferSchemaType<typeof documentCodeSchema>;
export const DocumentCode = model('DocumentCode', documentCodeSchema);

// ---- The history of a number: inserted, never changed ------------------------------------------------------------------
const documentCodeEventSchema = new Schema(
  {
    code: { type: String, required: true, index: true },
    type: { type: String, enum: CODE_EVENT_TYPES, required: true },
    at: { type: Date, required: true },
    by: { type: personSchema, required: true },
    reason: { type: String, default: '' },
    /** The other number of an amendment (the original on the new one, the new one on the original). */
    relatedCode: { type: String, default: null },
  },
  { versionKey: false },
);
freeze(documentCodeEventSchema, [], 'سجل أحداث الترميز', { noUpdates: true });
refuseDeletes(documentCodeEventSchema, 'سجل أحداث الترميز');
export const DocumentCodeEvent = model('DocumentCodeEvent', documentCodeEventSchema);
