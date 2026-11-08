import { ErrorCode } from '@ghr/contracts';
import { DomainError } from '../errors/domain-error.js';

/** Types RÉELS acceptés (docs/07 §5.2) : la signature du contenu fait foi, jamais l'extension */
export type DetectedType = 'application/pdf' | 'image/jpeg' | 'image/png';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export class FileRejectedError extends DomainError {
  constructor(detail: string) {
    super(ErrorCode.FILE_REJECTED, 422, detail);
  }
}

/** Type réel d'après les premiers octets (magic bytes) ; null : type non autorisé */
export function detectType(bytes: Buffer): DetectedType | null {
  if (bytes.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (bytes.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/**
 * Contenu ACTIF d'un PDF (script, lancement de programme, fichier embarqué, formulaire XFA,
 * multimédia) : refusé. Les noms PDF encodés (`/J#61vaScript`) sont décodés avant recherche.
 * Contrôle heuristique, en complément de l'antivirus : un flux compressé peut masquer un nom.
 */
export function pdfActiveContent(bytes: Buffer): string | null {
  const text = bytes
    .toString('latin1')
    .replace(/\/[^\s/<>[\]()]+/g, (name) =>
      name.replace(/#([0-9A-Fa-f]{2})/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      ),
    );
  const match = /\/(JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)(?![A-Za-z0-9])/.exec(text);
  return match ? match[1]! : null;
}

/** Nom affiché : sans chemin ni caractères de contrôle, 255 caractères au plus */
export function sanitizeFileName(raw: string | undefined, fallback: string): string {
  let name = raw ?? '';
  try {
    name = decodeURIComponent(name);
  } catch {
    // En-tête mal encodé : la valeur brute est nettoyée ci-dessous
  }
  name = (name.split(/[\\/]/).pop() ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '')
    .trim();
  return (name || fallback).slice(0, 255);
}

/** Contrôles synchrones d'un document : taille, type réel, contenu actif d'un PDF */
export function inspectDocument(bytes: Buffer, maxBytes: number): DetectedType {
  if (bytes.length === 0) throw new FileRejectedError('The file is empty.');
  if (bytes.length > maxBytes) {
    throw new DomainError(ErrorCode.PAYLOAD_TOO_LARGE, 413, 'The file is too large.');
  }
  const type = detectType(bytes);
  if (!type) throw new FileRejectedError('Only PDF, JPEG and PNG files are accepted.');
  if (type === 'application/pdf') {
    const active = pdfActiveContent(bytes);
    if (active) throw new FileRejectedError(`PDF with active content (${active}) is not accepted.`);
  }
  return type;
}
