import { MAX_IMAGE_CHARS, MAX_THUMB_CHARS } from './limits.js';

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('bad-image'));
    };
    img.src = url;
  });
}

// Draws the image at most `maxSide` px on its long side and encodes it as JPEG,
// lowering quality (and then size) until it fits in `maxChars` of base64.
function encode(img, maxSide, maxChars, startQuality) {
  let side = maxSide;
  let quality = startQuality;
  for (let i = 0; i < 12; i++) {
    const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= maxChars) return { data, width: w, height: h };
    if (quality > 0.55) quality -= 0.08;
    else side = Math.round(side * 0.85);
  }
  throw new Error('too-big');
}

// Compresses a photo before upload: a full image (~1280px, up to ~330 KB) and a
// small thumbnail for the gallery (~480px, up to ~60 KB).
export async function compressPhoto(file) {
  const { img, url } = await loadImage(file);
  try {
    const full = encode(img, 1280, Math.min(MAX_IMAGE_CHARS, 440000), 0.8);
    const thumb = encode(img, 480, Math.min(MAX_THUMB_CHARS, 60000), 0.72);
    return { image: full.data, thumb: thumb.data, width: full.width, height: full.height };
  } finally {
    URL.revokeObjectURL(url);
  }
}
