import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { type DetectedType, FileRejectedError } from './file-inspection.js';

/** Côté le plus long de la photo stockée (pixels) */
export const PHOTO_MAX_SIDE = 512;
const MAX_INPUT_MEGAPIXELS = 40;

interface Raster {
  width: number;
  height: number;
  /** RGBA, 4 octets par pixel */
  data: Uint8Array;
}

function decode(bytes: Buffer, type: DetectedType): Raster {
  try {
    if (type === 'image/jpeg') {
      const img = jpeg.decode(bytes, {
        useTArray: true,
        formatAsRGBA: true,
        maxResolutionInMP: MAX_INPUT_MEGAPIXELS,
        maxMemoryUsageInMB: 512,
      });
      return { width: img.width, height: img.height, data: img.data };
    }
    if (type === 'image/png') {
      const img = PNG.sync.read(bytes);
      if (img.width * img.height > MAX_INPUT_MEGAPIXELS * 1_000_000) throw new Error('too large');
      return { width: img.width, height: img.height, data: img.data };
    }
  } catch {
    throw new FileRejectedError('The image could not be read.');
  }
  throw new FileRejectedError('The image must be a JPEG or PNG file.');
}

/** Réduction par moyenne de zone + composition sur fond blanc (transparence PNG) */
function downscale(src: Raster, maxSide: number): Raster {
  const ratio = Math.min(1, maxSide / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * ratio));
  const height = Math.max(1, Math.round(src.height * ratio));
  const out = new Uint8Array(width * height * 4);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          const a = src.data[i + 3]! / 255;
          r += src.data[i]! * a + 255 * (1 - a);
          g += src.data[i + 1]! * a + 255 * (1 - a);
          b += src.data[i + 2]! * a + 255 * (1 - a);
          n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = Math.round(r / n);
      out[o + 1] = Math.round(g / n);
      out[o + 2] = Math.round(b / n);
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/**
 * Photo ré-encodée côté serveur (docs/07 §5.2) : décodée puis ré-encodée en JPEG à partir des
 * seuls pixels — métadonnées EXIF (position GPS…), profils et charges cachées disparaissent.
 */
export function reencodePhoto(bytes: Buffer, type: DetectedType): Buffer {
  const raster = downscale(decode(bytes, type), PHOTO_MAX_SIDE);
  return Buffer.from(jpeg.encode(raster, 85).data);
}

/** Réduction par moyenne de zone en conservant la transparence (couleurs prémultipliées) */
function downscaleRgba(src: Raster, maxSide: number): Raster {
  const ratio = Math.min(1, maxSide / Math.max(src.width, src.height));
  const width = Math.max(1, Math.round(src.width * ratio));
  const height = Math.max(1, Math.round(src.height * ratio));
  const out = new Uint8Array(width * height * 4);
  const sx = src.width / width;
  const sy = src.height / height;
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * sy);
    const y1 = Math.max(y0 + 1, Math.floor((y + 1) * sy));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * sx);
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * sx));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * src.width + xx) * 4;
          const alpha = src.data[i + 3]!;
          r += src.data[i]! * alpha;
          g += src.data[i + 1]! * alpha;
          b += src.data[i + 2]! * alpha;
          a += alpha;
          n++;
        }
      }
      const o = (y * width + x) * 4;
      out[o] = a ? Math.round(r / a) : 0;
      out[o + 1] = a ? Math.round(g / a) : 0;
      out[o + 2] = a ? Math.round(b / a) : 0;
      out[o + 3] = Math.round(a / n);
    }
  }
  return { width, height, data: out };
}

/**
 * Logo d'un client (ADR-061) : décodé puis ré-encodé en PNG à partir des seuls pixels, la
 * transparence conservée (fond du menu clair ou sombre) ; métadonnées et charges cachées
 * disparaissent, la taille est bornée.
 */
export function reencodeLogo(bytes: Buffer, type: DetectedType, maxSide: number): Buffer {
  const raster = downscaleRgba(decode(bytes, type), maxSide);
  const png = new PNG({ width: raster.width, height: raster.height });
  png.data = Buffer.from(raster.data);
  return PNG.sync.write(png, { colorType: 6 });
}
