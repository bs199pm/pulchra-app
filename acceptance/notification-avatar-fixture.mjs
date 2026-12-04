import {crc32, deflateSync} from 'node:zlib';

// A valid animated PNG above the old notification-only 2 MiB limit.
export async function largeNotificationAvatar({size = 256, frames = 16, seed: initialSeed = 123456789} = {}) {
  const chunk = (type, data) => {
    const payload = Buffer.concat([Buffer.from(type), data]);
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
    length.writeUInt32BE(data.length); checksum.writeUInt32BE(crc32(payload));
    return Buffer.concat([length, payload, checksum]);
  };
  const header = Buffer.alloc(13), animation = Buffer.alloc(8);
  header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 6;
  animation.writeUInt32BE(frames);
  const parts = [Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('acTL', animation)];
  let sequence = 0, seed = initialSeed;
  for (let frame = 0; frame < frames; frame++) {
    const control = Buffer.alloc(26);
    control.writeUInt32BE(sequence++); control.writeUInt32BE(size,4); control.writeUInt32BE(size,8);
    control.writeUInt16BE(1,20); control.writeUInt16BE(10,22);
    parts.push(chunk('fcTL',control));
    const pixels = Buffer.alloc(size * (size * 4 + 1));
    for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
      const offset=y*(size*4+1)+1+x*4;
      seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5;
      pixels[offset]=seed & 255; pixels[offset+1]=(seed>>>8)&255; pixels[offset+2]=(seed>>>16)&255; pixels[offset+3]=255;
    }
    const compressed = deflateSync(pixels);
    if (!frame) parts.push(chunk('IDAT',compressed));
    else {const seq=Buffer.alloc(4);seq.writeUInt32BE(sequence++);parts.push(chunk('fdAT',Buffer.concat([seq,compressed])));}
  }
  return Buffer.concat([...parts,chunk('IEND',Buffer.alloc(0))]);
}
