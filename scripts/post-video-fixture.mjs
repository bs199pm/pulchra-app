import {execFileSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

export function createPostVideo(source) {
  const bundled = process.env.PULCHRA_MEDIA_TOOLS
    ? path.join(process.env.PULCHRA_MEDIA_TOOLS, 'ffmpeg.exe')
    : fileURLToPath(new URL('../../pulchra-host-v2/media-tools/ffmpeg.exe', import.meta.url));
  const ffmpeg = process.platform === 'win32' && existsSync(bundled) ? bundled : 'ffmpeg';
  execFileSync(ffmpeg, [
    '-nostdin','-v','error','-f','lavfi','-i','testsrc2=size=1920x1080:rate=15,noise=alls=10:allf=t',
    '-f','lavfi','-i','sine=frequency=440','-t','210','-c:v','libx264','-preset','ultrafast',
    '-b:v','10M','-maxrate','12M','-bufsize','12M','-c:a','aac',source,
  ], {windowsHide:true});
}
