import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { FileRejectedError } from './file-inspection.js';
import { PHOTO_MAX_SIDE, reencodePhoto } from './photo.js';

function solid(width: number, height: number, rgba: [number, number, number, number]) {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { width, height, data };
}

/** JPEG portant un segment EXIF (APP1) avec une position GPS fictive */
function jpegWithExif(): Buffer {
  const plain = Buffer.from(jpeg.encode(solid(40, 30, [200, 30, 30, 255]), 90).data);
  const payload = Buffer.from('Exif\u0000\u0000GPSLatitude=33.5731;GPSLongitude=-7.5898', 'latin1');
  const app1 = Buffer.alloc(4);
  app1.writeUInt16BE(0xffe1, 0);
  app1.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([plain.subarray(0, 2), app1, payload, plain.subarray(2)]);
}

describe('reencodePhoto', () => {
  it('ré-encode en JPEG à partir des pixels : les métadonnées EXIF disparaissent', () => {
    const source = jpegWithExif();
    expect(source.includes(Buffer.from('GPSLatitude'))).toBe(true);
    const out = reencodePhoto(source, 'image/jpeg');
    expect(out.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(out.includes(Buffer.from('GPSLatitude'))).toBe(false);
    expect(out.includes(Buffer.from('Exif'))).toBe(false);
    const decoded = jpeg.decode(out);
    expect([decoded.width, decoded.height]).toEqual([40, 30]);
  });

  it('réduit une grande image et compose la transparence sur fond blanc', () => {
    const png = PNG.sync.write(
      Object.assign(new PNG({ width: 1200, height: 600 }), solid(1200, 600, [0, 0, 0, 0])),
    );
    const decoded = jpeg.decode(reencodePhoto(png, 'image/png'));
    expect(Math.max(decoded.width, decoded.height)).toBe(PHOTO_MAX_SIDE);
    expect(decoded.height).toBe(256);
    // Pixel entièrement transparent → blanc (à la compression JPEG près)
    expect(decoded.data[0]).toBeGreaterThan(245);
  });

  it('refuse une image illisible ou un PDF', () => {
    const broken = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(64, 7)]);
    expect(() => reencodePhoto(broken, 'image/jpeg')).toThrow(FileRejectedError);
    expect(() => reencodePhoto(Buffer.from('%PDF-1.4'), 'application/pdf')).toThrow(
      FileRejectedError,
    );
  });
});
