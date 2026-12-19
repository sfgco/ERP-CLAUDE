import type { SellerProfile } from '@eayni/shared';
import { getSetting } from '../../core/settings/service';
import { badRequest } from '../../core/http/errors';
import type { AuthedRequest } from '../../core/http/context';
import { Attachment } from '../../core/files/model';
import { claimAttachments } from '../../core/files/service';
import { storage } from '../../core/files/storage';
import { BRAND_LOCKUP } from '../../core/templates/brandLogo';

/**
 * «البيانات الرسمية للجمعية» as the documents read them [FIN §7 ب; SAL §7.3; DECISIONS §30 Q10, §39, §42 Q14 — R6].
 * The Finance manager types the profile in «إعدادات المالية»; nothing of it is in the code or the seed. Sales reads it
 * through `sellerForDocuments` (exported from `reads.ts`) and keeps no copy: a document sent to a customer is stored as
 * a file when it is sent, and that file is the record of what the seller's data was that day.
 */

/** The uploaded logo's attachments hang on the profile: owner type and id (one profile, one id). */
export const SELLER_LOGO_OWNER = 'fin_seller_logo';
export const SELLER_PROFILE_OWNER_ID = 'finance.sellerProfile';
/** A logo is an image a document can carry inline (`img-src data:` on every document, `HTML_SECURITY_HEADERS`). */
const LOGO_MIME_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];

/**
 * The lines the quote's head prints beside the name (Q14): the tax number, the national address and the mobile. A
 * missing one is left out — no placeholder, no sample value — and whoever prepares the quote is told which.
 */
export const SELLER_DOCUMENT_FIELDS = ['vatNumber', 'nationalAddress', 'phone'] as const;
export type SellerDocumentField = (typeof SELLER_DOCUMENT_FIELDS)[number];

export interface SellerLogo {
  dataUri: string;
  altAr: string;
  /** True when it is the profile's uploaded logo; false for the committed lockup of §39. */
  uploaded: boolean;
  /** Known for the committed lockup only; an uploaded image keeps its own proportions. */
  width?: number;
  height?: number;
}
export interface SellerForDocuments {
  /** The legal name in Arabic, else the setting «اسم الجهة» (`general.organizationNameAr`). */
  nameAr: string;
  nameEn: string;
  vatNumber: string;
  crNumber: string;
  nationalAddress: string;
  phone: string;
  email: string;
  logo: SellerLogo;
  /** Of `SELLER_DOCUMENT_FIELDS`, those the Finance manager has not entered yet. */
  missing: SellerDocumentField[];
}

const LOCKUP: SellerLogo = {
  dataUri: BRAND_LOCKUP.dataUri,
  altAr: BRAND_LOCKUP.altAr,
  uploaded: false,
  width: BRAND_LOCKUP.width,
  height: BRAND_LOCKUP.height,
};
/** Bytes are read once per uploaded file (a replaced logo is a new file, so a cached one is never stale). */
const cache = new Map<string, string>();

async function profile(): Promise<SellerProfile> {
  return ((await getSetting('finance.sellerProfile')) ?? {}) as SellerProfile;
}

/** The uploaded logo as a `data:` image, or null when it is missing, removed, not an image or unreadable. */
async function uploadedLogo(id: string | undefined): Promise<string | null> {
  if (!id) return null;
  const att = await Attachment.findOne({
    _id: id,
    ownerType: SELLER_LOGO_OWNER,
    status: 'uploaded',
    deletedAt: null,
  })
    .select('key mimeType')
    .lean();
  if (!att || !LOGO_MIME_TYPES.includes(att.mimeType)) return null;
  const hit = cache.get(id);
  if (hit) return hit;
  try {
    const uri = `data:${att.mimeType};base64,${(await storage().getObject(att.key)).toString('base64')}`;
    cache.set(id, uri);
    return uri;
  } catch {
    return null;
  }
}

/** The logo a document prints: the profile's uploaded one when there is one, the committed lockup otherwise (§39). */
export async function sellerLogo(): Promise<SellerLogo> {
  const uri = await uploadedLogo((await profile()).logoAttachmentId);
  return uri ? { dataUri: uri, altAr: BRAND_LOCKUP.altAr, uploaded: true } : LOCKUP;
}

/** The seller's data for a document Sales or Finance prints: read live, never copied by the reader. */
export async function sellerForDocuments(): Promise<SellerForDocuments> {
  const [p, orgName, logo] = await Promise.all([
    profile(),
    getSetting('general.organizationNameAr'),
    sellerLogo(),
  ]);
  const v = (k: keyof SellerProfile) => String(p[k] ?? '').trim();
  return {
    nameAr: v('legalNameAr') || String(orgName ?? ''),
    nameEn: v('legalNameEn'),
    vatNumber: v('vatNumber'),
    crNumber: v('crNumber'),
    nationalAddress: v('nationalAddress'),
    phone: v('phone'),
    email: v('email'),
    logo,
    missing: SELLER_DOCUMENT_FIELDS.filter((k) => !v(k)),
  };
}

/** The settings page shows the uploaded logo beside the profile: its file name and the image itself. */
export async function sellerLogoPreview(): Promise<{
  attachmentId: string;
  fileName: string;
  dataUri: string;
} | null> {
  const id = (await profile()).logoAttachmentId;
  const uri = await uploadedLogo(id);
  if (!id || !uri) return null;
  const att = await Attachment.findById(id).select('originalName').lean();
  return { attachmentId: String(id), fileName: att?.originalName ?? '', dataUri: uri };
}

/**
 * A new logo on the profile (R6): an image the Finance manager uploaded himself, claimed by the profile so its access
 * and its keeping follow the profile. The same id as before is not claimed again; removing the logo needs nothing.
 */
export async function claimSellerLogo(
  req: AuthedRequest,
  before: string | undefined,
  after: string | undefined,
) {
  if (!after || after === before) return;
  const att = await Attachment.findOne({ _id: after, status: 'uploaded', deletedAt: null })
    .select('mimeType')
    .lean();
  if (!att || !LOGO_MIME_TYPES.includes(att.mimeType))
    throw badRequest('الشعار صورة PNG أو JPEG أو WebP مرفوعة', [
      { path: 'value.logoAttachmentId', message: 'ارفع صورة الشعار' },
    ]);
  await claimAttachments([after], SELLER_LOGO_OWNER, SELLER_PROFILE_OWNER_ID, req.auth.user._id);
}
