/**
 * Turns a photo picked on the phone into a small square JPEG (centre crop), as a data URL.
 * Works with big camera photos too: only the resized result is kept.
 */
export async function squareJpeg(file: File, size: number, quality = 0.82): Promise<string> {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|gif|heic|heif|bmp)$/i.test(file.name)) {
    throw new Error('Please choose a photo (JPG, PNG or WebP).');
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('This photo could not be opened. Please try a JPG or PNG photo.'));
      el.src = url;
    });
    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) throw new Error('This photo could not be opened. Please try another one.');
    const sx = (img.naturalWidth - side) / 2;
    const sy = (img.naturalHeight - side) / 2;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Your browser could not prepare the photo.');
    ctx.fillStyle = '#111'; // transparent PNGs get a dark background instead of black artefacts
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Full profile photo + tiny thumbnail for shared places (rooms, friends list) */
export async function makeProfilePhoto(file: File): Promise<{ full: string; thumb: string }> {
  const [full, thumb] = await Promise.all([squareJpeg(file, 256, 0.82), squareJpeg(file, 64, 0.72)]);
  return { full, thumb };
}
