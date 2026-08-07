/** Hilfsfunktionen zum Aufbereiten von Bildern für die Speicherung in der Datenbank. */

const MAX_DIM = 2000;
const WEBP_QUALITY = 0.8;

export interface CompressedImage {
  base64: string;
  width: number;
  height: number;
  fileSize: number;
}

/** Erzeugt den Datenbank-Dateinamen aus Rohname, Index und Ordnername. */
export function buildFileName(rawName: string, index: number, folder: string): string {
  const safe = rawName?.trim() || `image_${index + 1}`;
  const dot = safe.lastIndexOf('.');
  const baseName = dot > 0 ? safe.slice(0, dot) : safe;
  return folder ? `${folder}_${baseName}` : baseName;
}

/** Skaliert ein Bild auf max. 2000px Kantenlänge und komprimiert es als WebP (base64). */
export function compressImage(src: string): Promise<CompressedImage> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let w = img.naturalWidth;
      let h = img.naturalHeight;
      if (w > MAX_DIM || h > MAX_DIM) {
        if (w >= h) {
          h = Math.round((h * MAX_DIM) / w);
          w = MAX_DIM;
        } else {
          w = Math.round((w * MAX_DIM) / h);
          h = MAX_DIM;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
      const base64 = canvas.toDataURL('image/webp', WEBP_QUALITY).split(',')[1];
      resolve({ base64, width: w, height: h, fileSize: Math.round(base64.length * 0.75) });
    };
    img.onerror = reject;
    img.src = src;
  });
}
