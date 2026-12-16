// Load only the bundled faces needed by this name, concurrently. Loading the
// whole fallback stack would fetch hundreds of fonts (many share Latin glyphs).
const ranges = new WeakMap<FontFace, number[][]>();
const catalogs = new WeakMap<FontFaceSet, {size: number; families: Map<string, FontFace[]>}>();

function fontFamilies(fonts: FontFaceSet): Map<string, FontFace[]> {
  const cached = catalogs.get(fonts);
  if (cached?.size === fonts.size) return cached.families;
  const families = new Map<string, FontFace[]>();
  fonts.forEach(face => {
    const family = face.family.replace(/^['"]|['"]$/g, '');
    const list = families.get(family);
    if (list) list.push(face);
    else families.set(family, [face]);
  });
  catalogs.set(fonts, {size: fonts.size, families});
  return families;
}

function covers(face: FontFace, point: number): boolean {
  let parsed = ranges.get(face);
  if (!parsed) {
    parsed = face.unicodeRange.split(',').map(range => {
      const value = range.trim().replace(/^U\+/i, '');
      const [start, end = start] = value.split('-');
      return [parseInt(start.replaceAll('?', '0'), 16), parseInt(end.replaceAll('?', 'F'), 16)];
    });
    ranges.set(face, parsed);
  }
  return parsed.some(([start, end]) => point >= start && point <= end);
}

/** Null means the name can paint synchronously, including on warm renders. */
export function loadNameFonts(element: HTMLElement, text: string, defaultNameFont = false): Promise<unknown> | null {
  const fonts = element.ownerDocument.fonts;
  if (!fonts || !text) return null;
  const faces = fontFamilies(fonts);
  // The default stack starts with Noto Sans, which covers printable ASCII.
  // Once loaded, ordinary names need no computed style or glyph lookup.
  if (defaultNameFont && /^[\x20-\x7e]+$/.test(text) &&
      faces.get('Pulchra NotoSans')?.every(face => face.status === 'loaded')) return null;
  const style = getComputedStyle(element);
  const families = style.fontFamily.split(',').map(family => family.trim().replace(/^['"]|['"]$/g, ''));
  const needed = new Set<string>();
  // Name-style faces have no unicode-range. Load the selected decorative face
  // and resolve fallback coverage independently, without serial font discovery.
  for (const family of families) {
    if (family.startsWith('Pulchra ') && !family.startsWith('Pulchra Noto')) needed.add(family);
  }
  for (const character of new Set(text)) {
    const point = character.codePointAt(0)!;
    const family = families.find(family => family.startsWith('Pulchra Noto')
      && faces.get(family)?.some(face => covers(face, point)));
    if (family) needed.add(family);
  }
  const pending: Promise<FontFace[]>[] = [];
  for (const family of needed) {
    if (faces.get(family)?.every(face => face.status === 'loaded')) continue;
    const descriptor = `${style.fontStyle} ${style.fontWeight} 16px "${family}"`;
    if (!fonts.check(descriptor, text)) pending.push(fonts.load(descriptor, text));
  }
  // A missing/corrupt asset must still allow the browser's system fallback.
  return pending.length ? Promise.allSettled(pending) : null;
}
