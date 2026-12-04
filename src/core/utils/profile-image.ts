/** SVG is decoded only as an image, never attached as an active document. */
export async function prepareProfileImage(file: File): Promise<File> {
  if (file.type !== 'image/svg+xml') return file;
  if (!file.size || file.size > 100 * 1024 * 1024) throw new Error('Images must be between 1 byte and 100 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => { image.src = ''; reject(new Error('The SVG could not be decoded.')); }, 15_000);
      image.onload = () => { clearTimeout(timeout); resolve(); };
      image.onerror = () => { clearTimeout(timeout); reject(new Error('The SVG could not be decoded.')); };
      image.src = url;
    });
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
      || width * height > 40_000_000) throw new Error('The SVG dimensions exceed the image limit.');
    const scale = Math.min(1, 2560 / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image conversion is unavailable.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const output = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => {
      if (blob?.size) resolve(blob); else reject(new Error('The SVG could not be converted.'));
    }, 'image/png'));
    return new File([output], file.name.replace(/\.svg$/iu, '') + '.png', {type: 'image/png'});
  } finally { URL.revokeObjectURL(url); }
}
