import { describe, expect, it } from 'vitest';
import {
  FileRejectedError,
  detectType,
  inspectDocument,
  pdfActiveContent,
  sanitizeFileName,
} from './file-inspection.js';

const pdf = (body = '') =>
  Buffer.from(`%PDF-1.7\n1 0 obj << /Type /Catalog ${body}>> endobj\n%%EOF`);
const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]);

describe('detectType (signature du contenu)', () => {
  it('reconnaît PDF, PNG et JPEG d’après leurs premiers octets', () => {
    expect(detectType(pdf())).toBe('application/pdf');
    expect(detectType(png)).toBe('image/png');
    expect(detectType(jpg)).toBe('image/jpeg');
  });

  it('refuse tout autre contenu, quel que soit le nom annoncé', () => {
    expect(detectType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBeNull();
    expect(detectType(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(detectType(Buffer.from('PK\u0003\u0004word/document.xml'))).toBeNull();
    expect(detectType(Buffer.from('MZ\u0090\u0000'))).toBeNull();
  });
});

describe('pdfActiveContent', () => {
  it('accepte un PDF sans contenu actif', () => {
    expect(pdfActiveContent(pdf('/OpenAction [3 0 R /Fit] '))).toBeNull();
    expect(pdfActiveContent(pdf('/Filter /JBIG2Decode '))).toBeNull();
  });

  it.each([
    ['script', '/OpenAction << /S /JavaScript /JS (app.alert(1)) >> ', 'JavaScript'],
    ['lancement', '/AA << /O << /S /Launch /F (cmd.exe) >> >> ', 'Launch'],
    ['fichier embarqué', '/Names << /EmbeddedFiles 4 0 R >> ', 'EmbeddedFiles'],
    ['formulaire XFA', '/AcroForm << /XFA 5 0 R >> ', 'XFA'],
    ['nom encodé', '/OpenAction << /S /J#61vaScript >> ', 'JavaScript'],
  ])('refuse un PDF avec %s', (_label, body, found) => {
    expect(pdfActiveContent(pdf(body))).toBe(found);
  });
});

describe('inspectDocument', () => {
  it('rejette un fichier vide, trop volumineux, d’un type interdit ou actif', () => {
    expect(() => inspectDocument(Buffer.alloc(0), 100)).toThrow(FileRejectedError);
    expect(() => inspectDocument(pdf(), 10)).toThrow(/too large/);
    expect(() => inspectDocument(Buffer.from('GIF89a'), 100)).toThrow(FileRejectedError);
    expect(() => inspectDocument(pdf('/S /JavaScript '), 1000)).toThrow(/active content/);
    expect(inspectDocument(pdf(), 1000)).toBe('application/pdf');
  });
});

describe('sanitizeFileName', () => {
  it('retire chemin, caractères de contrôle et caractères interdits ; décode l’URI', () => {
    expect(sanitizeFileName('..%2F..%2Fetc%2Fpasswd', 'x')).toBe('passwd');
    expect(sanitizeFileName('C:\\Users\\a\\contrat sign%C3%A9.pdf', 'x')).toBe('contrat signé.pdf');
    expect(sanitizeFileName('a\u0000b<c>.pdf', 'x')).toBe('abc.pdf');
    expect(sanitizeFileName(undefined, 'document')).toBe('document');
    expect(sanitizeFileName('%E0%A4%A', 'x')).toBe('%E0%A4%A');
    expect(sanitizeFileName(`${'a'.repeat(300)}.pdf`, 'x')).toHaveLength(255);
  });
});
