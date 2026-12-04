import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import test from 'node:test';

test('production notification callers go through AppNotificationService', async () => {
  const root = new URL('../src/', import.meta.url);
  const files = await readdir(root, {recursive: true});
  const bypasses = [];
  for (const file of files) {
    if (!file.endsWith('.ts') || file.endsWith('.spec.ts') || file.replaceAll('\\', '/') === 'core/services/app-notification.service.ts') continue;
    const source = await readFile(new URL(file.replaceAll('\\', '/'), root), 'utf8');
    if (source.includes('@spartan-ng/brain/sonner')) bypasses.push(file);
  }
  assert.deepEqual(bypasses, [], 'Only AppNotificationService may import the Sonner delivery API');
});
