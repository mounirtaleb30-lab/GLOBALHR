import { StreamableFile } from '@nestjs/common';
import type { Response } from 'express';

/** Document PDF en pièce jointe : pas de cache, pas d'interprétation, aucun contenu actif */
export function sendPdf(res: Response, pdf: Buffer, filename: string): StreamableFile {
  const safe = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  return new StreamableFile(pdf, { length: pdf.length });
}
