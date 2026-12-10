/**
 * A minimal PDF writer for the shared practice (#8): one page per JPEG image,
 * each image filling its page. No dependency (nothing to download, works
 * offline in the PWA, nothing for the CSP to allow): the pages are drawn on
 * canvases (shareRender.ts) and embedded as DCT (JPEG) images, which every PDF
 * reader and printer understands. The text is part of the picture (not
 * selectable) - the price of drawing the diagrams and the text with one
 * renderer.
 */

export interface PdfPage {
  /** A baseline JPEG (canvas.toBlob('image/jpeg')). */
  jpeg: Uint8Array;
  widthPx: number;
  heightPx: number;
}

/** A4 landscape in PDF points (1/72 inch). */
export const A4_LANDSCAPE = { w: 841.89, h: 595.28 } as const;
/**
 * The shared practice's pages (owner 2026-12-10: coaches read them on phones,
 * never print): A4 wide and twice as tall, 1:2 like a phone screen, so a page
 * fills the screen at fit-width (1080 x 2160 px canvases).
 */
export const PHONE_PAGE = { w: 595.28, h: 1190.56 } as const;

/** A PDF text string as UTF-16BE hex (any language in the document title). */
export function pdfTextString(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) hex += text.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

/** Every string written is ASCII (the title is hex): one byte per character. */
const ascii = (s: string): Uint8Array => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0x7f;
  return out;
};

/**
 * The PDF file. Each image is scaled to the page width and centred
 * vertically (A4 pages drawn at the A4 shape fill it exactly).
 */
export function buildPdf(pages: readonly PdfPage[], { title = '', size = A4_LANDSCAPE }: { title?: string; size?: { w: number; h: number } } = {}): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const push = (bytes: Uint8Array) => {
    chunks.push(bytes);
    length += bytes.length;
  };
  const text = (s: string) => push(ascii(s));
  /** Object n starts here. */
  const begin = (n: number) => {
    offsets[n] = length;
    text(`${n} 0 obj\n`);
  };

  // Objects: 1 catalog, 2 page tree, 3 info, then per page: page, content, image.
  const pageObj = (i: number) => 4 + i * 3;
  text('%PDF-1.4\n');
  // A binary comment line tells transfer tools the file is binary.
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  begin(1);
  text('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  begin(2);
  text(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ')}] >>\nendobj\n`);
  begin(3);
  text(`<< /Title ${pdfTextString(title)} /Producer (MatchOps) /Creator (MatchOps) >>\nendobj\n`);

  pages.forEach((p, i) => {
    const n = pageObj(i);
    const scale = size.w / p.widthPx;
    const drawW = size.w;
    const drawH = p.heightPx * scale;
    const y = Math.max(0, (size.h - drawH) / 2);
    const content = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} 0 ${y.toFixed(2)} cm\n/Im0 Do\nQ\n`;
    begin(n);
    text(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${size.w} ${size.h}] /Resources << /XObject << /Im0 ${n + 2} 0 R >> >> /Contents ${n + 1} 0 R >>\nendobj\n`,
    );
    begin(n + 1);
    text(`<< /Length ${ascii(content).length} >>\nstream\n${content}endstream\nendobj\n`);
    begin(n + 2);
    text(
      `<< /Type /XObject /Subtype /Image /Width ${p.widthPx} /Height ${p.heightPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>\nstream\n`,
    );
    push(p.jpeg);
    text('\nendstream\nendobj\n');
  });

  const count = 4 + pages.length * 3;
  const xref = length;
  text(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let n = 1; n < count; n++) text(`${String(offsets[n]).padStart(10, '0')} 00000 n \n`);
  text(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
