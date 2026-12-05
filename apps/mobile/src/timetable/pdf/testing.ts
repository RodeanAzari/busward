import { zlibSync } from 'fflate';

// Small hand-made PDFs for unit tests of the reader's syntax and text handling. The timetable
// itself is only ever tested against the real fixture (CLAUDE.md §5.6 spirit: no invented
// layouts); these files exercise one operator or one font feature at a time.

export type TestObject =
  | string
  | { readonly dict: string; readonly stream: string | Uint8Array; readonly deflate?: boolean };

const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

/**
 * A PDF whose objects are numbered 1… in the order given, with a correct xref table and the
 * trailer's /Root at object 1. `extraTrailer` is added inside the trailer dictionary.
 */
export function pdfFile(objects: readonly TestObject[], extraTrailer = ''): Uint8Array {
  const parts: Uint8Array[] = [enc('%PDF-1.4\n')];
  let at = parts[0]?.length ?? 0;
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(at);
    let body: Uint8Array;
    if (typeof o === 'string') {
      body = enc(`${String(i + 1)} 0 obj\n${o}\nendobj\n`);
    } else {
      const raw = typeof o.stream === 'string' ? enc(o.stream) : o.stream;
      const data = o.deflate === true ? zlibSync(raw) : raw;
      const filter = o.deflate === true ? ' /Filter /FlateDecode' : '';
      const head = enc(
        `${String(i + 1)} 0 obj\n<<${o.dict}${filter} /Length ${String(data.length)}>> stream\n`,
      );
      const tail = enc('\nendstream\nendobj\n');
      body = new Uint8Array(head.length + data.length + tail.length);
      body.set(head);
      body.set(data, head.length);
      body.set(tail, head.length + data.length);
    }
    parts.push(body);
    at += body.length;
  });
  const xref =
    `xref\n0 ${String(objects.length + 1)}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<</Size ${String(objects.length + 1)} /Root 1 0 R${extraTrailer}>>\nstartxref\n${String(at)}\n%%EOF\n`;
  parts.push(enc(xref));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let k = 0;
  for (const p of parts) {
    out.set(p, k);
    k += p.length;
  }
  return out;
}

/**
 * A one-page PDF (612 × 792) whose page shows `content` with font /F1 = a Type1 Helvetica
 * without ToUnicode (Latin-1 text, every width 500) unless `font` gives another font object.
 * Objects: 1 catalog, 2 pages, 3 page, 4 content, 5 font, then `extra` from 6 on.
 */
export function onePagePdf(
  content: string | Uint8Array,
  options: { font?: string; resources?: string; extra?: readonly TestObject[] } = {},
): Uint8Array {
  const widths = Array.from({ length: 224 }, () => '500').join(' ');
  return pdfFile([
    '<</Type /Catalog /Pages 2 0 R>>',
    '<</Type /Pages /Kids [3 0 R] /Count 1>>',
    `<</Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources <</Font <</F1 5 0 R>> ${options.resources ?? ''}>>>>`,
    { dict: '', stream: content, deflate: true },
    options.font ??
      `<</Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /Widths [${widths}]>>`,
    ...(options.extra ?? []),
  ]);
}
