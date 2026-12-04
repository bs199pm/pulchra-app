"""Regenerate checked-in fonts. Requires fonttools[woff] (maintenance only).

Run from frontend: python scripts/bundle-fonts.py
No downloads or Python dependency are required to build/run the application.
"""
import concurrent.futures
import hashlib
import io
import json
import time
import sys
import re
from pathlib import Path
import urllib.parse
import urllib.request

from fontTools.ttLib import TTFont

REVISION = '94301472b4d809299b4775bc6502592b83dd6934'
ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'public/fonts/noto'


def fetch(path):
    url = f'https://raw.githubusercontent.com/google/fonts/{REVISION}/' + urllib.parse.quote(path)
    for attempt in range(4):
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                return response.read()
        except (OSError, TimeoutError):
            if attempt == 3:
                raise
            time.sleep(attempt + 1)


def ranges(points):
    result = []
    for point in sorted(points):
        if result and result[-1][1] + 1 == point:
            result[-1][1] = point
        else:
            result.append([point, point])
    return ','.join(f'U+{a:X}' if a == b else f'U+{a:X}-{b:X}' for a, b in result)


def bundle(source, licenses):
    name = Path(source).name.split('[')[0].split('-')[0]
    target = DEST / (name + '.woff2')
    if not target.exists():
        data = fetch(source)
        font = TTFont(io.BytesIO(data))
        font.flavor = 'woff2'
        font.save(target)
    license_text = licenses.get(name) if licenses else None
    if license_text is None:
        license_text = fetch(str(Path(source).parent).replace('\\', '/') + '/OFL.txt').decode('utf-8-sig')
    font = TTFont(target)
    points = set(font.getBestCmap())
    weight = '400'
    if 'fvar' in font:
        for axis in font['fvar'].axes:
            if axis.axisTag == 'wght':
                weight = f'{int(axis.minValue)} {int(axis.maxValue)}'
    print(name, flush=True)
    return {'family': name, 'file': target.name, 'source': source,
            'sha256': hashlib.sha256(target.read_bytes()).hexdigest(),
            'bytes': target.stat().st_size, 'weight': weight,
            'unicodeRange': ranges(points)}, points, license_text


def main():
    DEST.mkdir(parents=True, exist_ok=True)
    licenses = {}
    if '--offline' in sys.argv:
        manifest = json.loads((DEST / 'manifest.json').read_text(encoding='utf-8'))
        assert manifest['revision'] == REVISION
        paths = [entry['source'] for entry in manifest['fonts']]
        notices, terms = (DEST / 'OFL.txt').read_text(encoding='utf-8').split('=== Shared license ===\n', 1)
        licenses = {name: notice.strip() + '\n\n' + terms for name, notice in
                    re.findall(r'=== (Noto\w+) ===\n(.*?)(?=\n=== |\Z)', notices, re.S)}
        assert all((DEST / entry['file']).exists() and entry['family'] in licenses for entry in manifest['fonts'])
    else:
        with urllib.request.urlopen(f'https://api.github.com/repos/google/fonts/git/trees/{REVISION}?recursive=1') as response:
            tree = json.load(response)
        assert not tree.get('truncated'), 'Incomplete font inventory'
        paths = [item['path'] for item in tree['tree'] if item['path'].startswith('ofl/noto') and item['path'].endswith('.ttf')]
    sans = {p.split('/')[1] for p in paths if p.startswith('ofl/notosans')}
    selected = []
    for p in paths:
        directory, filename = p.split('/')[1:]
        if directory.endswith('_todelist'):
            continue
        if 'Italic' in filename or not ('[' in filename or '-Regular' in filename):
            continue
        if any(directory.endswith(suffix) for suffix in ('ui', 'display', 'unjoined', 'looped', 'eastern', 'western')):
            continue
        if directory.startswith('notoserif'):
            if directory.replace('notoserif', 'notosans', 1) in sans:
                continue
        elif not directory.startswith('notosans') and directory not in (
                'notocoloremoji', 'notomusic', 'nototraditionalnushu', 'notoznamennymusicalnotation'):
            continue
        selected.append(p)
    # Script fonts must precede math/symbol fonts, whose overlapping character
    # maps can otherwise split Arabic words and break contextual shaping.
    priority = {'notosans': 0, 'notocoloremoji': 1, 'notosanssc': 3,
                'notosanshk': 4, 'notosansjp': 4, 'notosanskr': 4, 'notosanstc': 4,
                'notosansmath': 5, 'notosanssymbols': 6, 'notosanssymbols2': 7}
    selected.sort(key=lambda p: (priority.get(p.split('/')[1], 2), p))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(lambda source: bundle(source, licenses), selected))
    entries = [entry for entry, _, _ in results]
    coverage = set().union(*(points for _, points, _ in results))
    notices = []
    shared_terms = None
    for entry, _, license_text in results:
        preamble, marker, terms = license_text.partition('SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007')
        assert marker, f"Unrecognized license for {entry['family']}"
        notice = preamble.partition('This Font Software')[0].strip()
        terms = marker + terms
        # Upstream copies differ only in whitespace and separator-line lengths.
        normalize = lambda text: re.sub(r'\s+', ' ', re.sub(r'^-+\s*$', '', text, flags=re.M)).strip()
        if shared_terms is None:
            shared_terms = terms
        assert normalize(terms) == normalize(shared_terms), f"Different license for {entry['family']}"
        notices.append(f"=== {entry['family']} ===\n{notice.strip()}\n")
    (DEST / 'OFL.txt').write_text('Bundled Noto font copyright notices\n\n' + '\n'.join(notices)
                                + '\n=== Shared license ===\n' + shared_terms, encoding='utf-8')
    example = '༺₱µᥣׁׅ֪₵𝔥𝓇ą 𖠀 ϻð𝓇ཧ༻'
    assert all(ord(c) in coverage for c in example), 'Example username has uncovered characters'
    css = ['// Generated by scripts/bundle-fonts.py; do not edit by hand.']
    for entry in entries:
        css.append(f"@font-face {{\n  font-family: 'Pulchra {entry['family']}';\n  src: url('/fonts/noto/{entry['file']}') format('woff2');\n  font-style: normal;\n  font-weight: {entry['weight']};\n  font-display: swap;\n  unicode-range: {entry['unicodeRange']};\n}}")
    stack = ',\n    '.join("'Pulchra " + entry['family'] + "'" for entry in entries if entry['family'] != 'NotoSansMono')
    css.append(':root {\n  --font-bundled-sans: ' + stack + ";\n  --font-bundled-mono: 'Pulchra NotoSansMono', var(--font-bundled-sans), monospace;\n}")
    (ROOT / 'src/_bundled-fonts.scss').write_text('\n\n'.join(css) + '\n', encoding='utf-8')
    manifest = {'repository': 'https://github.com/google/fonts', 'revision': REVISION,
                'coveredCodepoints': len(coverage), 'fonts': entries}
    (DEST / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n', encoding='utf-8')
    print(f'{len(entries)} fonts; {len(coverage)} codepoints; {sum(e["bytes"] for e in entries)/1048576:.1f} MiB')


if __name__ == '__main__':
    main()
