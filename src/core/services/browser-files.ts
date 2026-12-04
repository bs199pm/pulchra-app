import {InjectionToken} from '@angular/core';
import {selectBrowserFile} from './standard-library-media';

export const BROWSER_FILE_SELECT = new InjectionToken<(accept: string) => Promise<File | null>>(
  'BROWSER_FILE_SELECT', {providedIn:'root', factory:() => selectBrowserFile});
export const BROWSER_FILE_SAVE = new InjectionToken<(bytes: Uint8Array, name: string, type: string) => void>(
  'BROWSER_FILE_SAVE', {providedIn:'root', factory:() => (bytes, name, type) => {
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], {type}));
    const link = document.createElement('a');
    link.href=url; link.download=name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }});

export async function fileBase64(file: Blob, maximumBytes: number): Promise<string> {
  if (file.size < 1 || file.size > maximumBytes) throw new Error('File exceeds the permitted size.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let offset=0; offset<bytes.length; offset+=65536) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset+65536));
  }
  return btoa(binary);
}
