// Product pictures are stored in the database and synced through one Google Sheet cell,
// so they are shrunk to a small WebP thumbnail first.
const MAX_SIDE = 192;
const MAX_CHARS = 45_000;

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file is not a picture.'));
    };
    img.src = url;
  });
}

export async function toProductThumbnail(file: File): Promise<string> {
  const img = await loadImage(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.width * scale));
  canvas.height = Math.max(1, Math.round(img.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not process the picture.');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.8, 0.65, 0.5, 0.35]) {
    const dataUrl = canvas.toDataURL('image/webp', quality);
    if (dataUrl.length <= MAX_CHARS) return dataUrl;
  }
  throw new Error('Picture is too detailed. Try a simpler photo.');
}
