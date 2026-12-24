import type {ServerEntry} from '@core/interfaces/desktop';

export const SERVER_CONFIGURATION_PREFIX = 'https://pulchra.mors/servers/#';

export function serverConfigurationLink(entry: ServerEntry): string {
  // Only share origins, never URL credentials, paths, queries or fragments.
  const routes = [entry.url, ...(entry.mirrors ?? [])].map(route => new URL(route).origin);
  const json = JSON.stringify({version: 1, name: entry.nickname, routes});
  const bytes = new TextEncoder().encode(json);
  return SERVER_CONFIGURATION_PREFIX + btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export function readServerConfiguration(text: string): ServerEntry | null {
  const link = text.trim();
  if (!link.startsWith(SERVER_CONFIGURATION_PREFIX) || link.length > 16384) return null;
  const encoded = link.slice(SERVER_CONFIGURATION_PREFIX.length);
  if (!/^[A-Za-z0-9_-]+$/.test(encoded)) return null;
  try {
    const binary = atob(encoded.replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const {version, name, routes} = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes));
    if (version !== 1 || typeof name !== 'string' || !name.trim() || name.length > 80
      || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(name)
      || !Array.isArray(routes) || !routes.length || new Set(routes).size !== routes.length) return null;
    for (const route of routes) {
      if (typeof route !== 'string' || !route.startsWith('https://') || new URL(route).origin !== route) return null;
    }
    return {nickname: name, url: routes[0], mirrors: routes.slice(1)};
  } catch {
    return null;
  }
}
