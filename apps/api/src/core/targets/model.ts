import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { TARGET_CLASSIFICATION_KINDS, TARGET_DIRECTIONS, TARGET_EDITOR_ROLES, TARGET_PERIOD_KINDS, TARGET_SOURCES, TARGET_UNITS } from '@eayni/shared';

const oid = Schema.Types.ObjectId;

/**
 * The one target store [GOV §1.4, §1.5; answer a; docs/GOV_PLAN.md §4.4; DECISIONS §34 Q16]. A target is the current
 * state of one cell (`key`); every save adds a `TargetVersion` with the full values, the reason and the editor — never
 * updated or deleted (golden rule 3). The actual, the achievement and the gap are never stored: they are read from the
 * owning module when the target is read.
 */
const targetSchema = new Schema(
  {
    number: { type: String, required: true, unique: true },
    source: { type: String, enum: TARGET_SOURCES, required: true, default: 'governance' },
    year: { type: Number, required: true, index: true },
    periodKind: { type: String, enum: TARGET_PERIOD_KINDS, required: true },
    period: { type: String, required: true, index: true },
    /** «المنطقة»: an operating or collection site (answer c); null = the whole association. */
    siteId: { type: oid, ref: 'Site', default: null },
    /** The responsible department; null only for a module's own target when the org chart has no row for it yet. */
    departmentId: { type: oid, ref: 'Department', default: null, index: true },
    departmentCode: { type: String, required: true },
    classification: {
      kind: { type: String, enum: TARGET_CLASSIFICATION_KINDS },
      ref: { type: String },
      labelAr: { type: String },
    },
    measure: { type: String, required: true },
    unit: { type: String, enum: TARGET_UNITS, required: true },
    direction: { type: String, enum: TARGET_DIRECTIONS, required: true },
    minValue: { type: Number, default: null },
    maxValue: { type: Number, default: null },
    developmentActions: { type: String, default: '' },
    /** Module detail kept for the takeover of a module's own targets (g6). */
    scope: {
      userId: { type: oid, ref: 'User' },
      dimension: { type: String },
      dimensionKey: { type: String },
      projectId: { type: oid },
      campaignId: { type: String },
      platform: { type: String },
    },
    key: { type: String, required: true, unique: true },
    version: { type: Number, required: true, default: 1 },
    withdrawn: { type: Boolean, default: false },
    /** Once per period end, below the minimum (higher-is-better) or above the maximum (lower-is-better) [GOV §1.6]. */
    lowAlertedAt: { type: Date, default: null },
    updatedBy: { type: oid, ref: 'User', required: true },
    updatedByName: { type: String },
  },
  { timestamps: true, versionKey: false },
);
targetSchema.index({ departmentId: 1, year: 1, period: 1 });
export type TargetDoc = InferSchemaType<typeof targetSchema> & { _id: Types.ObjectId; updatedAt?: Date; createdAt?: Date };
export const Target = model('Target', targetSchema);

const targetVersionSchema = new Schema(
  {
    targetId: { type: oid, ref: 'Target', required: true },
    key: { type: String, required: true },
    version: { type: Number, required: true },
    minValue: { type: Number, default: null },
    maxValue: { type: Number, default: null },
    developmentActions: { type: String, default: '' },
    withdrawn: { type: Boolean, default: false },
    previousMin: { type: Number, default: null },
    previousMax: { type: Number, default: null },
    reason: { type: String, default: '' },
    byUserId: { type: oid, ref: 'User', required: true },
    byName: { type: String },
    byRole: { type: String, enum: TARGET_EDITOR_ROLES, required: true },
    at: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);
// A concurrent second save of the same version fails instead of forking the history.
targetVersionSchema.index({ targetId: 1, version: 1 }, { unique: true });
export const TargetVersion = model('TargetVersion', targetVersionSchema);
