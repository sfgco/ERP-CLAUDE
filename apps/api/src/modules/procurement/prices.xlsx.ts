import { crc32, inflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';

/**
 * Opening an xlsx without trusting it [DECISIONS §51]. ExcelJS builds in memory whatever a file describes: a name or a
 * filter drawn down to the last row of the sheet, a column range, a row numbered in the billions — a file of 2 KB stops
 * the process. So the file is taken apart first: only the parts a price table needs are unpacked, counting the bytes
 * that really come out, what ExcelJS would expand is taken away, and the rest is packed again and given to it.
 */
const LIMITS = {
  /** What the parts we read unpack to; pictures and the like are never unpacked. */
  bytes: 16 * 1024 * 1024,
  /** Every cell, text and style is a tag: far above a full sheet of a price list, far below what fills the memory. */
  tags: 1_000_000,
  /** The last row an Excel sheet has. */
  row: 1_048_576,
};
export class TooLargeError extends Error {}

const NEEDED =
  /^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|_rels\/workbook\.xml\.rels|worksheets\/[^/]+\.xml)$/;
const FULL = 0xffffffff;
export interface Part {
  name: string;
  data: Buffer;
}

/** The parts we need, unpacked. Sizes come from what is unpacked, never from what the directory says. */
function partsOf(zip: Buffer): Part[] {
  const end = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (end < 0) throw new Error('no zip directory');
  const count = zip.readUInt16LE(end + 10);
  let at = zip.readUInt32LE(end + 16);
  let left = LIMITS.bytes;
  const out: Part[] = [];
  for (let i = 0; i < count; i++) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip directory');
    const [nameLength, extraLength, commentLength] = [28, 30, 32].map((o) => zip.readUInt16LE(at + o)) as [
      number,
      number,
      number,
    ];
    const nameEnd = at + 46 + nameLength;
    const name = zip.toString('utf8', at + 46, nameEnd).replace(/^\//, '');
    if (NEEDED.test(name)) {
      const flags = zip.readUInt16LE(at + 8);
      const method = zip.readUInt16LE(at + 10);
      if (flags & 1 || (method !== 0 && method !== 8)) throw new Error('unreadable part');
      let size = zip.readUInt32LE(at + 20);
      let offset = zip.readUInt32LE(at + 42);
      // Some programs write the sizes in the zip64 field even for a small file: in order, only those marked full.
      for (let e = nameEnd; e + 4 <= nameEnd + extraLength; e += 4 + zip.readUInt16LE(e + 2)) {
        if (zip.readUInt16LE(e) !== 1) continue;
        let f = e + 4;
        const next = () => Number(zip.readBigUInt64LE((f += 8) - 8));
        if (zip.readUInt32LE(at + 24) === FULL) next();
        if (size === FULL) size = next();
        if (offset === FULL) offset = next();
        break;
      }
      const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
      const packed = zip.subarray(start, start + size);
      if (method === 0 && packed.length > left) throw new TooLargeError();
      let data: Buffer;
      try {
        data = method === 0 ? packed : inflateRawSync(packed, { maxOutputLength: Math.max(1, left) });
      } catch (err) {
        if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new TooLargeError();
        throw err;
      }
      left -= data.length;
      out.push({ name, data });
    }
    at = nameEnd + extraLength + commentLength;
  }
  return out;
}
function checkSheet(xml: string) {
  for (const m of xml.matchAll(/<row\b([^>]*)>/g)) {
    const n = /\sr\s*=\s*["']([^"']*)["']/.exec(m[1]!)?.[1];
    if (n !== undefined && !(/^\d{1,7}$/.test(n) && Number(n) <= LIMITS.row))
      throw new Error('bad row number');
  }
}
/** The parts again as a zip, stored as they are. */
export function packZip(parts: Part[]): Buffer {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const p of parts) {
    const name = Buffer.from(p.name);
    const crc = crc32(p.data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(p.data.length, 18);
    head.writeUInt32LE(p.data.length, 22);
    head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(p.data.length, 20);
    entry.writeUInt32LE(p.data.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(offset, 42);
    local.push(head, name, p.data);
    directory.push(entry, name);
    offset += head.length + name.length + p.data.length;
  }
  const tail = Buffer.alloc(22);
  const listed = Buffer.concat(directory);
  tail.writeUInt32LE(0x06054b50, 0);
  tail.writeUInt16LE(parts.length, 8);
  tail.writeUInt16LE(parts.length, 10);
  tail.writeUInt32LE(listed.length, 12);
  tail.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, listed, tail]);
}

/** The workbook's sheets with their values. `TooLargeError`: more than a price list holds; any other: not readable. */
export async function openWorkbook(file: Buffer): Promise<ExcelJS.Workbook> {
  let tags = 0;
  const parts = partsOf(file).map((p) => {
    for (let i = p.data.indexOf(0x3c); i >= 0; i = p.data.indexOf(0x3c, i + 1))
      if (++tags > LIMITS.tags) throw new TooLargeError();
    if (p.name.startsWith('xl/worksheets/')) checkSheet(p.data.toString('utf8'));
    // A defined name (a filter and a print area are names too) is expanded cell by cell; ExcelJS skips a tag it does not know.
    if (p.name !== 'xl/workbook.xml') return p;
    return { ...p, data: Buffer.from(p.data.toString('utf8').replaceAll('definedName', 'skipped')) };
  });
  if (!parts.some((p) => p.name === 'xl/workbook.xml')) throw new Error('no workbook');
  const wb = new ExcelJS.Workbook();
  // Left out: ranges it would expand (merged cells keep the text of their first cell, and a route takes the vehicle
  // written above it), and whatever points at a part that was not unpacked.
  await wb.xlsx.load(packZip(parts) as never, {
    ignoreNodes: [
      'cols',
      'mergeCells',
      'dataValidations',
      'conditionalFormatting',
      'hyperlinks',
      'drawing',
      'picture',
      'tableParts',
      'autoFilter',
      'extLst',
    ],
  });
  return wb;
}
