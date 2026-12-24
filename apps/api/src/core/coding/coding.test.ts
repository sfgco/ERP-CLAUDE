import { describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import { CODING_SEED } from '@eayni/shared';
import { supportsTransactions, withTransaction } from '../../db';
import { makeDepartment, makeUser } from '../../test/helpers';
import { AuditLog } from '../audit/model';
import { Counter } from '../numbering/model';
import type { Actor } from '../http/context';
import { CodingClassification, DocumentCode, DocumentCodeEvent } from './model';
import {
  cancelCode,
  codesOf,
  codesOfMany,
  ensureCodingRegistry,
  eventsOf,
  getCode,
  issueAmendedCode,
  issueCode,
  liveCodeOf,
  registerIncoming,
} from './service';

/**
 * The coding service [POL-ADM-001; DECISIONS §47]: the format, one series per classification and Riyadh year, issue only
 * through `issueCode` (no number from the caller), the cancellation that keeps the number, «إصدار معدّل», the incoming
 * register, two approvals at the same moment, a rolled-back approval, and the model's own refusals. Every name and text
 * is invented (public repo rule).
 */
const AT = new Date('2026-06-01T09:00:00Z');
let n = 0;

async function setup() {
  await Promise.all([
    DocumentCode.init(),
    DocumentCodeEvent.init(),
    CodingClassification.init(),
    Counter.init(),
  ]);
  await ensureCodingRegistry();
  const dept = await makeDepartment('governance', 'الحوكمة والرقابة');
  const user = await makeUser('coder@eayni.local', [{ role: 'employee' }], {
    departmentId: dept._id,
    displayNameAr: 'معتمد تجريبي',
  });
  const actor: Actor = { userId: String(user._id), email: user.email, roleCodes: ['employee'] };
  const doc = (over: Record<string, unknown> = {}) => {
    n += 1;
    return {
      classification: 'CTR-SRV',
      documentType: 'test.contract',
      documentId: `doc-${n}`,
      title: `عقد خدمات تجريبي ${n}`,
      departmentId: String(dept._id),
      link: `/governance/letters/doc-${n}`,
      ...over,
    };
  };
  return { dept, user, actor, doc };
}

describe('NUM1 — the registry [POL-ADM-001 «جدول التصنيفات»; DECISIONS §47 C8]', () => {
  it('seeds the 26 codes of the policy once, as written; a deactivation stays across starts', async () => {
    // The test setup seeds the registry before each test (NUM2): start this one from an empty registry.
    await mongoose.connection.db!.collection('codingclassifications').deleteMany({});
    expect(await ensureCodingRegistry()).toBe(26);
    expect(await CodingClassification.countDocuments()).toBe(26);
    const ntc = await CodingClassification.findOne({ code: 'NTC-REC' }).lean();
    expect(ntc).toMatchObject({
      type: 'NTC',
      classification: 'REC',
      groupAr: 'الإشعارات',
      nameAr: 'استلام',
      nameEn: 'Receipt Notice',
      seeded: true,
      active: true,
    });
    await CodingClassification.updateOne({ code: 'CTR-SRV' }, { $set: { active: false } });
    expect(await ensureCodingRegistry()).toBe(0);
    expect((await CodingClassification.findOne({ code: 'CTR-SRV' }).lean())!.active).toBe(false);
    expect((await CodingClassification.find().lean()).map((c) => c.code).sort()).toEqual(
      CODING_SEED.map((c) => c.code).sort(),
    );
  });
});

describe('NUM1 — issueCode [POL-ADM-001 «الصيغة», «متى يصدر», «التسلسل», controls 1–3]', () => {
  it('issues TYPE-CLASS-YYYY-NNN from one series per classification and Riyadh year, back to 001 with the new year', async () => {
    const { actor, doc } = await setup();
    const first = await issueCode(doc(), actor, null, AT);
    expect(first).toMatchObject({
      code: 'CTR-SRV-2026-001',
      state: 'approved',
      stateAr: 'معتمد',
      typeAr: 'العقود',
      classificationAr: 'خدمات',
      reused: false,
      departmentNameAr: 'الحوكمة والرقابة',
    });
    expect(first.issuedBy.nameAr).toBe('معتمد تجريبي');
    expect((await issueCode(doc(), actor, null, AT)).code).toBe('CTR-SRV-2026-002');
    expect((await issueCode(doc({ classification: 'CTR-OPS' }), actor, null, AT)).code).toBe(
      'CTR-OPS-2026-001',
    );
    // 2026-12-31 21:30 UTC is already 2027-01-01 00:30 in Riyadh: the series starts again at 001.
    expect((await issueCode(doc(), actor, null, new Date('2026-12-31T21:30:00Z'))).code).toBe(
      'CTR-SRV-2027-001',
    );
    expect((await issueCode(doc(), actor, null, new Date('2026-12-31T20:30:00Z'))).code).toBe(
      'CTR-SRV-2026-003',
    );
    expect((await issueCode(doc(), actor, null, new Date('2027-03-01T09:00:00Z'))).code).toBe(
      'CTR-SRV-2027-002',
    );
    // Three digits at least; longer past 999.
    await Counter.updateOne({ key: 'CODE:CTR-SRV:2026' }, { $set: { seq: 998 } });
    expect((await issueCode(doc(), actor, null, AT)).code).toBe('CTR-SRV-2026-999');
    expect((await issueCode(doc(), actor, null, AT)).code).toBe('CTR-SRV-2026-1000');
    const audit = await AuditLog.find({ resource: 'coding.code' }).lean();
    expect(audit).toHaveLength(8);
    expect(audit.every((a) => a.action === 'create' && a.actorUserId === actor.userId)).toBe(true);
    expect((await eventsOf('CTR-SRV-2026-001')).map((e) => e.type)).toEqual(['issued']);
  });

  it('two approvals at the same moment never take the same number — in transactions and outside them, at the first issue of a year', async () => {
    const { actor, doc } = await setup();
    expect(supportsTransactions()).toBe(true);
    const calls = Array.from({ length: 16 }, (_, i) =>
      i % 2 === 0
        ? withTransaction((s) => issueCode(doc(), actor, s, AT))
        : issueCode(doc(), actor, null, AT),
    );
    const codes = (await Promise.all(calls)).map((c) => c.code);
    expect(new Set(codes).size).toBe(16);
    // No gap either: a transaction retried after a conflict gave its number back.
    expect(codes.map((c) => Number(c.split('-').pop())).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 16 }, (_, i) => i + 1),
    );
    expect(await DocumentCode.countDocuments()).toBe(16);
    expect((await Counter.findOne({ key: 'CODE:CTR-SRV:2026' }).lean())!.seq).toBe(16);
  });

  it('an approval that rolls back takes no number: the next one is not skipped, nothing half-written stays', async () => {
    const { actor, doc } = await setup();
    await expect(
      withTransaction(async (s) => {
        await issueCode(doc(), actor, s, AT);
        throw new Error('approval failed after the number');
      }),
    ).rejects.toThrow('approval failed after the number');
    expect(await DocumentCode.countDocuments()).toBe(0);
    expect(await DocumentCodeEvent.countDocuments()).toBe(0);
    expect(await AuditLog.countDocuments({ resource: 'coding.code' })).toBe(0);
    expect((await Counter.findOne({ key: 'CODE:CTR-SRV:2026' }).lean())?.seq ?? 0).toBe(0);
    expect((await issueCode(doc(), actor, null, AT)).code).toBe('CTR-SRV-2026-001');
  });

  it('a second call for the same document returns its number and issues nothing; another classification is refused', async () => {
    const { actor, doc } = await setup();
    const d = doc();
    const first = await issueCode(d, actor, null, AT);
    const again = await issueCode(d, actor, null, AT);
    expect(again).toMatchObject({ code: first.code, reused: true });
    expect(await DocumentCode.countDocuments()).toBe(1);
    expect(await AuditLog.countDocuments({ resource: 'coding.code' })).toBe(1);
    await expect(issueCode({ ...d, classification: 'CTR-OPS' }, actor, null, AT)).rejects.toMatchObject({
      status: 409,
    });
    expect(await liveCodeOf(d.documentType, d.documentId)).toMatchObject({
      code: first.code,
      state: 'approved',
    });
    expect(await liveCodeOf(d.documentType, 'no-such-document')).toBeNull();
  });

  it('refuses an unknown or stopped classification, the incoming series, a missing department, another site, and any number from the caller', async () => {
    const { actor, doc } = await setup();
    const refused = async (input: Record<string, unknown>) =>
      expect(issueCode(input as never, actor, null, AT)).rejects.toMatchObject({ status: 400 });
    await refused(doc({ classification: 'XYZ-ABC' }));
    await refused(doc({ classification: 'ctr-srv' }));
    await CodingClassification.updateOne({ code: 'CTR-MNT' }, { $set: { active: false } });
    await refused(doc({ classification: 'CTR-MNT' }));
    await refused(doc({ classification: 'NTC-REC' }));
    await refused(doc({ departmentId: String(new mongoose.Types.ObjectId()) }));
    await refused(doc({ link: 'https://elsewhere.example/doc' }));
    await refused(doc({ link: '//elsewhere.example/doc' }));
    await refused(doc({ title: '   ' }));
    // Controls 1 and 2: the number is the system's alone — no code, serial, year or number is accepted from a caller.
    for (const extra of [
      { code: 'CTR-SRV-2026-050' },
      { seq: 50 },
      { year: 2025 },
      { number: 'CTR-SRV-2026-050' },
    ])
      await refused({ ...doc(), ...extra });
    expect(await DocumentCode.countDocuments()).toBe(0);
    expect(await Counter.countDocuments({ key: /^CODE:/ })).toBe(0);
  });
});

describe('NUM1 — cancellation and «إصدار معدّل» [POL-ADM-001 controls 5, 6; DECISIONS §47 C5]', () => {
  it('control 5: a cancelled document keeps its number with the reason; the reason is required; the number is never given again', async () => {
    const { actor, doc } = await setup();
    const d = doc();
    const c = await issueCode(d, actor, null, AT);
    const later = new Date('2026-06-02T09:00:00Z');
    await expect(cancelCode(c, '  ', actor, null, later)).rejects.toMatchObject({ status: 400 });
    const after = await cancelCode(c, 'ألغي العقد بطلب الطرف الآخر', actor, null, later);
    expect(after).toMatchObject({
      code: c.code,
      state: 'cancelled',
      stateAr: 'ملغي',
      cancelReason: 'ألغي العقد بطلب الطرف الآخر',
    });
    expect(after.cancelledBy?.nameAr).toBe('معتمد تجريبي');
    await expect(cancelCode(c, 'مرة ثانية', actor, null, later)).rejects.toMatchObject({ status: 409 });
    expect((await issueCode(doc(), actor, null, AT)).code).toBe('CTR-SRV-2026-002');
    // The cancelled document takes no new number.
    await expect(issueCode(d, actor, null, AT)).rejects.toMatchObject({ status: 409 });
    await expect(
      cancelCode({ ...d, code: 'CTR-SRV-2026-777' }, 'سبب تجريبي', actor, null, later),
    ).rejects.toMatchObject({ status: 404 });
    // A number is cancelled only from its own document (C6): another document's number is refused, untouched.
    const other = await issueCode(doc(), actor, null, AT);
    for (const ref of [
      { ...other, documentId: d.documentId },
      { ...other, documentType: 'test.other' },
    ]) {
      await expect(cancelCode(ref, 'سبب تجريبي', actor, null, later)).rejects.toMatchObject({ status: 409 });
      await expect(issueAmendedCode(ref, { reason: 'تعديل' }, actor, null, later)).rejects.toMatchObject({
        status: 409,
      });
    }
    expect(await getCode(other.code)).toMatchObject({ state: 'approved' });
    expect((await eventsOf(c.code)).map((e) => e.type)).toEqual(['issued', 'cancelled']);
    const audit = await AuditLog.find({ resource: 'coding.code', resourceId: c.code })
      .sort({ _id: 1 })
      .lean();
    expect(audit.map((a) => a.action)).toEqual(['create', 'transition']);
    expect(audit[1]!.meta).toMatchObject({
      from: 'approved',
      to: 'cancelled',
      reason: 'ألغي العقد بطلب الطرف الآخر',
    });
  });

  it('control 6: an amendment takes a new number of the same series, linked both ways; the original is superseded', async () => {
    const { actor, doc } = await setup();
    const d = doc();
    const orig = await issueCode(d, actor, null, AT);
    await issueCode(doc(), actor, null, AT); // 002, another document
    const later = new Date('2026-07-01T09:00:00Z');
    await expect(issueAmendedCode(orig, { reason: '' }, actor, null, later)).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      issueAmendedCode(orig, { reason: 'تعديل', code: 'CTR-SRV-2026-050' } as never, actor, null, later),
    ).rejects.toMatchObject({ status: 400 });
    const amended = await issueAmendedCode(
      orig,
      { reason: 'تعديل جوهري في نطاق الخدمة', title: 'عقد خدمات تجريبي — معدّل' },
      actor,
      null,
      later,
    );
    expect(amended).toMatchObject({
      code: 'CTR-SRV-2026-003',
      amendsCode: orig.code,
      amendmentReason: 'تعديل جوهري في نطاق الخدمة',
      state: 'approved',
      documentId: d.documentId,
      title: 'عقد خدمات تجريبي — معدّل',
    });
    expect(await getCode(orig.code)).toMatchObject({
      state: 'superseded',
      stateAr: 'مستبدل بإصدار معدّل',
      amendedBy: 'CTR-SRV-2026-003',
      title: d.title,
    });
    expect(await liveCodeOf(d.documentType, d.documentId)).toMatchObject({ code: 'CTR-SRV-2026-003' });
    expect((await codesOf(d.documentType, d.documentId)).map((c) => c.code)).toEqual([
      'CTR-SRV-2026-003',
      orig.code,
    ]);
    // The superseded number is neither amended nor cancelled again.
    await expect(issueAmendedCode(orig, { reason: 'مرة أخرى' }, actor, null, later)).rejects.toMatchObject({
      status: 409,
    });
    await expect(cancelCode(orig, 'سبب تجريبي', actor, null, later)).rejects.toMatchObject({
      status: 409,
    });
    expect((await eventsOf(orig.code)).map((e) => [e.type, e.relatedCode])).toEqual([
      ['issued', null],
      ['superseded', 'CTR-SRV-2026-003'],
    ]);
    expect((await eventsOf(amended.code)).map((e) => [e.type, e.relatedCode])).toEqual([
      ['amendment', orig.code],
    ]);
    // In a new year the amendment takes that year's series.
    expect(
      (
        await issueAmendedCode(
          amended,
          { reason: 'تعديل في السنة التالية' },
          actor,
          null,
          new Date('2027-02-01T09:00:00Z'),
        )
      ).code,
    ).toBe('CTR-SRV-2027-001');
    // A new record for the amended version: the original document keeps no live number, the new one has it.
    const d2 = doc();
    const o2 = await issueCode(d2, actor, null, later);
    const v2 = await issueAmendedCode(
      o2,
      { reason: 'نسخة جديدة من العقد', documentId: `${d2.documentId}-v2` },
      actor,
      null,
      later,
    );
    expect(await liveCodeOf(d2.documentType, d2.documentId)).toBeNull();
    expect(await liveCodeOf(d2.documentType, `${d2.documentId}-v2`)).toMatchObject({
      code: v2.code,
      amendsCode: o2.code,
    });
    // A cancelled number is never amended.
    const c3 = await issueCode(doc(), actor, null, later);
    await cancelCode(c3, 'ألغي المستند', actor, null, later);
    await expect(issueAmendedCode(c3, { reason: 'تعديل' }, actor, null, later)).rejects.toMatchObject({
      status: 409,
    });
    const transitions = await AuditLog.find({
      resource: 'coding.code',
      resourceId: orig.code,
      action: 'transition',
    }).lean();
    expect(transitions.map((a) => a.meta)).toEqual([
      expect.objectContaining({ from: 'approved', to: 'superseded', amendedBy: 'CTR-SRV-2026-003' }),
    ]);
  });
});

describe('NUM1 — the incoming register [POL-ADM-001 control 8; DECISIONS §47 C7]', () => {
  it('an incoming document takes NTC-REC-YYYY-NNN and keeps the sender’s own number and name', async () => {
    const { actor, dept } = await setup();
    const input = {
      documentType: 'gov.incoming',
      documentId: 'in-1',
      title: 'خطاب وارد تجريبي',
      departmentId: String(dept._id),
      link: '/governance/letters/in-1',
      originalNumber: '45/ب/1447',
      senderName: 'جهة مرسلة تجريبية',
    };
    const inc = await registerIncoming(input, actor, null, AT);
    expect(inc).toMatchObject({
      code: 'NTC-REC-2026-001',
      typeAr: 'الإشعارات',
      classificationAr: 'استلام',
      incoming: { originalNumber: '45/ب/1447', senderName: 'جهة مرسلة تجريبية' },
    });
    expect((await registerIncoming(input, actor, null, AT)).reused).toBe(true);
    await expect(
      registerIncoming({ ...input, documentId: 'in-2', senderName: '' }, actor, null, AT),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      registerIncoming({ ...input, documentId: 'in-3', originalNumber: undefined } as never, actor, null, AT),
    ).rejects.toMatchObject({ status: 400 });
    await expect(issueAmendedCode(inc, { reason: 'تعديل' }, actor, null, AT)).rejects.toMatchObject({
      status: 400,
    });
    expect((await registerIncoming({ ...input, documentId: 'in-4' }, actor, null, AT)).code).toBe(
      'NTC-REC-2026-002',
    );
    expect((await eventsOf(inc.code)).map((e) => e.type)).toEqual(['incoming']);
    expect(
      await AuditLog.countDocuments({ resource: 'coding.code', resourceId: inc.code, 'meta.incoming': true }),
    ).toBe(1);
  });
});

describe('NUM1 — the model refuses a change to a number and any delete [POL-ADM-001 controls 2–4]', () => {
  it('a number and what was recorded with it never change; nothing is deleted; a duplicate is refused', async () => {
    const { actor, doc } = await setup();
    const c = await issueCode(doc(), actor, null, AT);
    await expect(
      DocumentCode.updateOne({ code: c.code }, { $set: { code: 'CTR-SRV-2026-099' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(
      DocumentCode.findOneAndUpdate({ code: c.code }, { $set: { seq: 99 } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(
      DocumentCode.updateOne({ code: c.code }, { $set: { title: 'عنوان آخر' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(DocumentCode.updateOne({ code: c.code }, { $unset: { link: 1 } }).exec()).rejects.toThrow(
      /لا يُعدَّل/,
    );
    await expect(
      DocumentCode.replaceOne({ code: c.code }, { code: 'CTR-SRV-2026-099' }).exec(),
    ).rejects.toThrow();
    await expect(DocumentCode.updateMany({}, { $set: { code: 'CTR-SRV-2026-099' } }).exec()).rejects.toThrow(
      /لا يُعدَّل/,
    );
    const row = await DocumentCode.findOne({ code: c.code });
    row!.code = 'CTR-SRV-2026-099';
    await expect(row!.save()).rejects.toThrow(/لا يُعدَّل/);
    await expect(DocumentCode.deleteOne({ code: c.code }).exec()).rejects.toThrow(/لا يُحذف/);
    await expect(DocumentCode.deleteMany({}).exec()).rejects.toThrow(/لا يُحذف/);
    await expect(DocumentCode.findOneAndDelete({ code: c.code }).exec()).rejects.toThrow(/لا يُحذف/);
    await expect(
      DocumentCodeEvent.updateOne({ code: c.code }, { $set: { reason: 'سبب آخر' } }).exec(),
    ).rejects.toThrow();
    await expect(DocumentCodeEvent.deleteMany({}).exec()).rejects.toThrow();
    await expect(
      CodingClassification.updateOne({ code: 'CTR-SRV' }, { $set: { code: 'CTR-SRX' } }).exec(),
    ).rejects.toThrow(/لا يُعدَّل/);
    await expect(CodingClassification.deleteOne({ code: 'CTR-SRV' }).exec()).rejects.toThrow(/لا يُحذف/);
    // Control 3: the same number twice is refused by the unique index.
    const base = (await DocumentCode.findOne({ code: c.code }).lean())!;
    const { _id: _ignored, ...copy } = base;
    await expect(DocumentCode.create({ ...copy, documentId: 'another-document' })).rejects.toThrow();
    const kept = (await DocumentCode.findOne({ code: c.code }).lean())!;
    expect(kept).toMatchObject({ code: c.code, seq: 1, title: c.title, link: c.link, state: 'approved' });
    expect(await DocumentCode.countDocuments()).toBe(1);
  });
});

describe('NUM1 — codesOfMany, every number of many documents at once [DECISIONS §52 ح]', () => {
  it('reads the numbers of the documents named, by type, newest first, up to the limit; nothing for no document', async () => {
    const { actor, doc } = await setup();
    const a = doc();
    const b = doc({ documentType: 'test.quote', classification: 'QTN-GEN' });
    const other = doc();
    const first = await issueCode(a, actor, null, AT);
    const second = await issueCode(b, actor, null, new Date(AT.getTime() + 60_000));
    await issueCode(other, actor, null, new Date(AT.getTime() + 120_000));
    const amended = await issueAmendedCode(
      first,
      { reason: 'تعديل جوهري تجريبي' },
      actor,
      null,
      new Date(AT.getTime() + 180_000),
    );
    const refs = [
      { documentType: a.documentType, documentIds: [a.documentId] },
      { documentType: b.documentType, documentIds: [b.documentId, other.documentId] },
      { documentType: 'test.none', documentIds: [] },
    ];
    // `other` is a test.contract: named under test.quote it is not read.
    expect((await codesOfMany(refs)).map((c) => [c.code, c.state])).toEqual([
      [amended.code, 'approved'],
      [second.code, 'approved'],
      [first.code, 'superseded'],
    ]);
    expect((await codesOfMany(refs, 2)).map((c) => c.code)).toEqual([amended.code, second.code]);
    expect(await codesOfMany([])).toEqual([]);
    expect(await codesOfMany([{ documentType: a.documentType, documentIds: [] }])).toEqual([]);
  });
});
