import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  ImageRun,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import { getSetting } from '../../core/settings/service';
import { Attachment } from '../../core/files/model';
import { storage } from '../../core/files/storage';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';
import { escapeHtml } from '../../core/templates/render';
import type { GovLetterDoc } from './letters.model';
import { LETTER_SEAL_OWNER, letterDates, numberOf } from './letters.service';
import type { Types } from 'mongoose';

/**
 * The letter's two outputs [DECISIONS §34 GOV-r د], laid out like the cooperative's letterhead: the logo at the top
 * (the committed lockup of DECISIONS §39); under it, on the right, «صادر رقم», «التاريخ» (Gregorian with the Hijri),
 * «المرفقات» and «نوع الصادر»; the subject and the body; and the footer with the address and contact numbers read from
 * the settings — empty prints nothing, never a placeholder. The signature and the stamp are placed on an approved
 * letter only, from the files in force when it was approved. A letter not yet approved says so at the top.
 */
type Letter = GovLetterDoc & { _id: Types.ObjectId };

interface Image {
  bytes: Buffer;
  dataUri: string;
  type: 'png' | 'jpg';
  width: number;
  height: number;
}
export interface LetterParts {
  approved: boolean;
  /** A cancelled letter never had a number (DECISIONS §47 NUM2 G2): it prints as cancelled, not as a draft. */
  cancelled: boolean;
  number: string;
  dateAr: string;
  attachmentsNote: string;
  letterType: string;
  subject: string;
  paragraphs: string[];
  address: string;
  contacts: string[];
  logo: Image;
  signature: Image | null;
  stamp: Image | null;
}

/** The pixel size of a PNG or JPEG (to keep an uploaded image's proportions in the Word file). */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47)
    return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
        return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) };
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return null;
}
const fit = (w: number, h: number, maxW: number, maxH: number) => {
  const k = Math.min(maxW / w, maxH / h, 1);
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)) };
};

const LOGO: Image = (() => {
  const bytes = Buffer.from(BRAND_LOCKUP.dataUri.split(',')[1], 'base64');
  return {
    bytes,
    dataUri: BRAND_LOCKUP.dataUri,
    type: 'png',
    width: BRAND_LOCKUP.width,
    height: BRAND_LOCKUP.height,
  };
})();

/** A private image of the settings, read for an approved letter only; null when it is missing or not an image. */
async function sealImage(id: unknown): Promise<Image | null> {
  if (!id) return null;
  const att = await Attachment.findOne({ _id: id, ownerType: LETTER_SEAL_OWNER, status: 'uploaded' })
    .select('key mimeType')
    .lean();
  if (!att || !['image/png', 'image/jpeg'].includes(att.mimeType)) return null;
  try {
    const bytes = await storage().getObject(att.key);
    const size = imageSize(bytes) ?? { width: 300, height: 150 };
    return {
      bytes,
      dataUri: `data:${att.mimeType};base64,${bytes.toString('base64')}`,
      type: att.mimeType === 'image/png' ? 'png' : 'jpg',
      ...size,
    };
  } catch {
    return null;
  }
}

export async function letterParts(l: Letter): Promise<LetterParts> {
  const n = numberOf(l);
  const approved = l.state === 'approved';
  const dates = n.date ? letterDates(new Date(n.date)) : null;
  const [address, contacts] = await Promise.all([
    getSetting('governance.letters.address'),
    getSetting('governance.letters.contactNumbers'),
  ]);
  const [signature, stamp] = approved
    ? await Promise.all([sealImage(l.seal?.signatureAttachmentId), sealImage(l.seal?.stampAttachmentId)])
    : [null, null];
  return {
    approved,
    cancelled: l.state === 'cancelled',
    number: n.label ?? '',
    dateAr: dates ? `${dates.gregorianAr} الموافق ${dates.hijriAr}` : '',
    attachmentsNote: l.attachmentsNote ?? '',
    letterType: l.letterType ?? '',
    subject: l.subject,
    paragraphs: l.body.split(/\r?\n/),
    address: String(address ?? '').trim(),
    contacts: ((contacts ?? []) as string[]).map((c) => c.trim()).filter(Boolean),
    logo: LOGO,
    signature,
    stamp,
  };
}

const DRAFT_AR = 'مسودة غير معتمدة — لا يُعتد بها قبل اعتماد الإدارة التنفيذية';
const CANCELLED_AR = 'خطاب ملغى — لم يُعتمد ولا يُعتد به';
/** Before approval the letter has no number (POL-ADM-001, DECISIONS §47 NUM2 G2): «مسودة» in its place. */
const NO_NUMBER_AR = 'مسودة — يصدر الرقم عند الاعتماد';
const CANCELLED_NUMBER_AR = 'ملغى — لم يصدر له رقم';
const META_AR: [keyof Pick<LetterParts, 'number' | 'dateAr' | 'attachmentsNote' | 'letterType'>, string][] = [
  ['number', 'صادر رقم'],
  ['dateAr', 'التاريخ'],
  ['attachmentsNote', 'المرفقات'],
  ['letterType', 'نوع الصادر'],
];
const metaValue = (p: LetterParts, k: (typeof META_AR)[number][0]) =>
  k === 'number' && !p.number ? (p.cancelled ? CANCELLED_NUMBER_AR : NO_NUMBER_AR) : p[k];

// ---- The print page ----------------------------------------------------------------------------------------------
export function letterHtml(p: LetterParts): string {
  const meta = META_AR.map(([k, label]) => `<tr><th>${label}:</th><td>${escapeHtml(metaValue(p, k))}</td></tr>`).join(
    '',
  );
  const body = p.paragraphs
    .map((x) => (x.trim() ? `<p>${escapeHtml(x)}</p>` : '<p class="gap"></p>'))
    .join('');
  const seal = [p.stamp, p.signature]
    .filter((x): x is Image => !!x)
    .map(
      (x, i) => `<img class="seal-img" src="${x.dataUri}" alt="${p.stamp && i === 0 ? 'الختم' : 'التوقيع'}">`,
    )
    .join('');
  const foot = [p.address, ...p.contacts]
    .filter(Boolean)
    .map((x) => `<span>${escapeHtml(x)}</span>`)
    .join('');
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>${escapeHtml(p.number ? `${p.number} — ${p.subject}` : p.subject)}</title>
<style>
@page{size:A4;margin:16mm 16mm 22mm}
*{box-sizing:border-box}
body{font-family:"Noto Naskh Arabic","Traditional Arabic","Tajawal",Arial,sans-serif;color:#111;margin:0;line-height:1.9;font-size:15px}
.page{max-width:180mm;margin:0 auto;padding:8mm 0 26mm}
.head{text-align:center;margin-bottom:8mm}
.logo{max-width:90mm;height:auto}
.draft{border:1px dashed #b45309;color:#92400e;background:#fffbeb;text-align:center;padding:4px 8px;margin-bottom:6mm;font-weight:bold}
.meta{border-collapse:collapse;margin-inline-start:0;margin-bottom:8mm}
.meta th{text-align:start;font-weight:bold;padding:1px 0 1px 10px;white-space:nowrap;vertical-align:top}
.meta td{padding:1px 0}
.subject{font-size:16px;margin:0 0 5mm}
.body p{margin:0 0 3mm;text-align:justify}
.body p.gap{height:3mm}
.seal{display:flex;justify-content:center;gap:12mm;align-items:center;margin-top:10mm}
.seal-img{max-width:55mm;max-height:32mm}
.foot{position:fixed;bottom:6mm;inset-inline:0;text-align:center;font-size:12px;color:#333;border-top:1px solid #999;padding-top:2mm}
.foot span{margin:0 4mm;display:inline-block}
@media screen{.foot{position:static;margin-top:16mm}}
</style></head><body><div class="page">
<header class="head"><img class="logo" src="${p.logo.dataUri}" alt="${escapeHtml(BRAND_LOCKUP.altAr)}"></header>
${p.approved ? '' : `<div class="draft">${p.cancelled ? CANCELLED_AR : DRAFT_AR}</div>`}
<table class="meta">${meta}</table>
<h2 class="subject">الموضوع: ${escapeHtml(p.subject)}</h2>
<div class="body">${body}</div>
${seal ? `<div class="seal">${seal}</div>` : ''}
${foot ? `<footer class="foot">${foot}</footer>` : ''}
</div></body></html>`;
}

// ---- The Word file (editable) ----------------------------------------------------------------------------------
const FONT = { ascii: 'Arial', hAnsi: 'Arial', cs: 'Arial', eastAsia: 'Arial' };
const run = (text: string, o: { bold?: boolean; size?: number; color?: string } = {}) =>
  new TextRun({
    text,
    rightToLeft: true,
    font: FONT,
    size: o.size ?? 26,
    sizeComplexScript: o.size ?? 26,
    bold: o.bold,
    boldComplexScript: o.bold,
    color: o.color,
  });
const line = (
  children: (TextRun | ImageRun)[],
  alignment: (typeof AlignmentType)[keyof typeof AlignmentType] = AlignmentType.RIGHT,
  spacingAfter = 60,
) => new Paragraph({ bidirectional: true, alignment, spacing: { after: spacingAfter }, children });
const picture = (img: Image, maxW: number, maxH: number, name: string) =>
  new ImageRun({
    type: img.type,
    data: img.bytes,
    transformation: fit(img.width, img.height, maxW, maxH),
    altText: { name, title: name, description: name },
  });

export async function letterDocx(p: LetterParts): Promise<Buffer> {
  const body: Paragraph[] = [];
  if (!p.approved)
    body.push(line([run(p.cancelled ? CANCELLED_AR : DRAFT_AR, { bold: true, color: '92400E' })], AlignmentType.CENTER, 200));
  for (const [k, label] of META_AR) body.push(line([run(`${label}: `, { bold: true }), run(metaValue(p, k))]));
  body.push(line([], AlignmentType.RIGHT, 120));
  body.push(
    line(
      [run('الموضوع: ', { bold: true, size: 28 }), run(p.subject, { bold: true, size: 28 })],
      AlignmentType.RIGHT,
      200,
    ),
  );
  for (const x of p.paragraphs) body.push(line(x.trim() ? [run(x)] : [], AlignmentType.JUSTIFIED, 120));
  const seals = [
    p.stamp && picture(p.stamp, 200, 120, 'الختم'),
    p.signature && picture(p.signature, 200, 120, 'التوقيع'),
  ].filter((x): x is ImageRun => !!x);
  if (seals.length) {
    const spaced: (TextRun | ImageRun)[] = [];
    seals.forEach((s, i) => spaced.push(...(i ? [run('      '), s] : [s])));
    body.push(line(spaced, AlignmentType.CENTER, 0));
  }
  const footer = [p.address, ...p.contacts].filter(Boolean);
  const doc = new Document({
    creator: 'ERP',
    title: p.number ? `${p.number} — ${p.subject}` : p.subject,
    styles: {
      default: { document: { run: { font: FONT, size: 26, sizeComplexScript: 26, rightToLeft: true } } },
    },
    sections: [
      {
        properties: {
          page: { margin: { top: 1100, bottom: 1100, left: 1000, right: 1000, header: 400, footer: 400 } },
        },
        headers: {
          default: new Header({
            children: [line([picture(p.logo, 320, 60, BRAND_LOCKUP.altAr)], AlignmentType.CENTER, 120)],
          }),
        },
        // The address and contact numbers as the owner typed them; none typed, no footer at all.
        ...(footer.length
          ? {
              footers: {
                default: new Footer({
                  children: [
                    new Paragraph({
                      bidirectional: true,
                      alignment: AlignmentType.CENTER,
                      border: { top: { style: BorderStyle.SINGLE, size: 6, color: '999999', space: 4 } },
                      children: [run(footer.join('    '), { size: 20 })],
                    }),
                  ],
                }),
              },
            }
          : {}),
        children: body,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

/** The Word file's name: the number when there is one, never a path. */
export const docxFileName = (p: LetterParts) =>
  `${(p.number || 'مسودة').replace(/[\\/]/g, '-')} — ${p.subject.replace(/[\\/:*?"<>|]/g, ' ').slice(0, 80)}.docx`;
