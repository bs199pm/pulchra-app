import {describe, expect, it} from 'vitest';
import {createPostPoster, postBody, posterBudget, readPostBody} from './post-poster';

describe('Post posters', () => {
  it('keeps a caption editable without losing its bounded cover', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 960;
    const ctx = canvas.getContext('2d')!;
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = (i * 137 >> 6) % 256;
      pixels.data[i + 1] = (i * 97 >> 9) % 256;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const png = await new Promise<Blob>(resolve => canvas.toBlob(blob => resolve(blob!)));
    const caption = 'ðŸ¦Š'.repeat(500);
    const file = new File([png], 'gallery.png', {type: 'image/png'});
    const cover = await createPostPoster(file, posterBudget(caption, 20, 0));
    const other = await createPostPoster(file, posterBudget(caption, 20, 1));
    const posters = [cover, ...Array(19).fill(other)];
    const original = readPostBody(postBody('First caption', posters));
    expect(original.posters).toEqual(posters);
    const edited = postBody(caption, original.posters);
    expect(new TextEncoder().encode(JSON.stringify({text:edited,requestId:'x'.repeat(32),draftId:'y'.repeat(36),followersOnly:false,nsfw:true,spoilered:true})).length).toBeLessThan(8192);
    expect(readPostBody(edited)).toEqual({description: caption, posters});
    expect(readPostBody('Old caption')).toEqual({description: 'Old caption'});
  });

  it('keeps the video aspect ratio in the WebP preview', async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const ctx = canvas.getContext('2d')!;
    const mb = await import('mediabunny');
    const target = new mb.BufferTarget();
    const output = new mb.Output({target, format:new mb.WebMOutputFormat()});
    const source = new mb.CanvasSource(canvas, {codec:'vp8', bitrate:300000});
    output.addVideoTrack(source);
    await output.start();
    ctx.fillStyle = 'orange';
    ctx.fillRect(0, 0, 640, 360);
    await source.add(0, 1);
    await output.finalize();
    const poster = await createPostPoster(new File([target.buffer!], 'clip.webm', {type: 'video/webm'}), posterBudget('', 1, 0));
    const image = new Image();
    image.src = poster;
    await image.decode();
    expect(poster.startsWith('data:image/webp;base64,')).toBe(true);
    expect([image.width, image.height]).toEqual([320, 180]);
    ctx.drawImage(image, 0, 0);
    expect(ctx.getImageData(120, 160, 1, 1).data[0]).toBeGreaterThan(200);
  });
});
