export async function bitmapToWebp(image: ImageBitmap, file: File, maxSide: number): Promise<File> {
  try {
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const output = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not prepare the photo.')), 'image/webp', 0.93));
    return new File([output], file.name.replace(/\.[^.]+$/, '') + '.webp', {type: output.type, lastModified: file.lastModified});
  } finally {
    image.close();
  }
}
