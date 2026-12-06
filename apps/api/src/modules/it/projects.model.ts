import { Schema, model, type InferSchemaType } from 'mongoose';
import { IT_DELIVERABLE_STATES, IT_PROJECT_ITEM_KINDS, IT_PROJECT_STATES, IT_TEST_RESULTS } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/** «المعوقات»، «المخاطر»، «المتطلبات»: a row is added, then closed with what was done — never edited or removed. */
const itemSchema = new Schema({
  kind: { type: String, enum: IT_PROJECT_ITEM_KINDS, required: true },
  title: { type: String, required: true },
  details: { type: String, default: '' },
  open: { type: Boolean, default: true },
  byUserId: { type: oid, ref: 'User' },
  byName: String,
  at: { type: Date, default: Date.now },
  closedAt: { type: Date, default: null },
  closedByName: { type: String, default: '' },
  closeNote: { type: String, default: '' },
});

/** «هل تم اختبار النظام قبل إطلاقه؟» — append-only test records. */
const testSchema = new Schema({
  day: { type: String, required: true },
  scope: { type: String, required: true },
  result: { type: String, enum: IT_TEST_RESULTS, required: true },
  notes: { type: String, default: '' },
  attachmentIds: { type: [oid], default: [] },
  byUserId: { type: oid, ref: 'User' },
  byName: String,
  at: { type: Date, default: Date.now },
});

/** «المخرجات» with «الاعتماد / قبول الإدارة للمخرجات» (Q7); every step stays in `history`. */
const deliverableSchema = new Schema({
  title: { type: String, required: true },
  description: { type: String, default: '' },
  dueDate: { type: String, default: null },
  state: { type: String, enum: IT_DELIVERABLE_STATES, default: 'draft' },
  attachmentIds: { type: [oid], default: [] },
  submittedAt: { type: Date, default: null },
  decidedAt: { type: Date, default: null },
  decidedByUserId: { type: oid, ref: 'User', default: null },
  decidedByName: { type: String, default: '' },
  history: {
    type: [{ _id: false, state: String, note: String, byUserId: { type: oid, ref: 'User' }, byName: String, at: Date }],
    default: [],
  },
});

/**
 * «إدارة المشاريع» [IT §7.2; docs/IT_PLAN.md §3.10; DECISIONS §32 Q7–Q10]. `number` is `ITP-YYYY-#####`. The tasks are
 * core tasks whose source is this project; «نسبة الإنجاز» is computed from them, `manualProgress` is the figure typed
 * with its reason (both are shown). `budgetHalalas` is the approved figure as information — spending is read from
 * Finance's requests linked to the project (golden rule 5). The log is IT's own (`itevents`, sourceType `it_project`).
 */
const itProjectSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    nameAr: { type: String, required: true },
    description: { type: String, required: true },
    managerUserId: { type: oid, ref: 'User', required: true, index: true },
    requestingDepartmentId: { type: oid, ref: 'Department', default: null },
    startDate: { type: String, required: true },
    dueDate: { type: String, required: true, index: true },
    budgetHalalas: { type: Number, default: null },
    attachmentIds: { type: [oid], default: [] },
    notes: { type: String, default: '' },
    state: { type: String, enum: IT_PROJECT_STATES, default: 'planned', index: true },
    stateAt: { type: Date, default: Date.now },
    completedAt: { type: Date, default: null },
    manualProgress: { type: { percent: Number, reason: String, byName: String, at: Date }, default: null },
    items: { type: [itemSchema], default: [] },
    tests: { type: [testSchema], default: [] },
    deliverables: { type: [deliverableSchema], default: [] },
    createdByUserId: { type: oid, ref: 'User' },
  },
  { collection: 'itprojects', timestamps: true },
);
export const ItProject = model('ItProject', itProjectSchema);
export type ItProjectDoc = InferSchemaType<typeof itProjectSchema> & { _id: Schema.Types.ObjectId };
