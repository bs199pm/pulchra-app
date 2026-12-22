/** A zero in the signed list denotes a still image. */
export async function mediaDuration(file: File): Promise<number> {
  if (file.type.startsWith('image/')) return 0;
  if (!file.type.startsWith('video/')) throw Error('View once supports photos and videos.');
  const video = document.createElement('video');
  const url = URL.createObjectURL(file);
  try {
    video.preload = 'metadata';
    return await new Promise<number>((resolve, reject) => {
      const fail = () => reject(Error('Video duration unavailable.'));
      const timeout = setTimeout(fail, 15000);
      video.onerror = () => { clearTimeout(timeout); fail(); };
      video.onloadedmetadata = () => {
        clearTimeout(timeout);
        const ms = Math.ceil(video.duration * 1000);
        if (Number.isSafeInteger(ms) && ms > 0) resolve(ms);
        else fail();
      };
      video.src = url;
    });
  } finally {
    video.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}
