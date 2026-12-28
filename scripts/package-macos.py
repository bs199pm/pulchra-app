"""Build the Apple silicon companion from the same verified desktop resources as Windows."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import uuid

ROOT = Path(__file__).resolve().parents[1]
ELECTRON = 'electron-v44.5.1-darwin-arm64.zip'
ELECTRON_SHA = '1d75703019bb16461ae65f3081d7e6f5c0b11e901d0ccb5c343bcf7bcdd6435c'
APP = 'Pulchra Desktop'
NODE_ARCHIVE = 'node-v24.13.0-darwin-arm64.tar.gz'
NODE_SHA = 'd595961e563fcae057d4a0fb992f175a54d97fcc4a14dc2d474d92ddeea3b9f8'


def digest(file):
    with file.open('rb') as stream:
        sha = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            sha.update(chunk)
        return sha.hexdigest()


def run(*args, **kwargs):
    subprocess.run(args, check=True, stdout=sys.stderr, **kwargs)


def brand_executable(binary, identifier, version):
    # macOS uses LC_UUID when attributing local-network access. Renaming and
    # re-signing upstream Electron leaves that UUID shared with other apps.
    with binary.open('r+b') as stream:
        header = stream.read(32)
        magic, cpu, _, _, commands, size, _, _ = struct.unpack('<8I', header)
        if magic != 0xfeedfacf or cpu != 0x0100000c:
            raise ValueError(f'Expected a thin arm64 Mach-O executable: {binary}')
        end = 32 + size
        for _ in range(commands):
            start = stream.tell()
            command, length = struct.unpack('<II', stream.read(8))
            if length < 8 or start + length > end:
                raise ValueError(f'Invalid Mach-O load command: {binary}')
            if command == 0x1b:  # LC_UUID
                if length != 24:
                    raise ValueError(f'Invalid LC_UUID: {binary}')
                upstream = uuid.UUID(bytes=stream.read(16))
                branded = uuid.uuid5(upstream, f'{identifier}/{version}')
                stream.seek(start + 8)
                stream.write(branded.bytes)
                return
            stream.seek(start + length)
        raise ValueError(f'Missing LC_UUID: {binary}')


def native(version):
    work = Path.cwd()
    cache = Path.home()/'Library/Caches/Pulchra/build-dependencies'
    cache.mkdir(parents=True, exist_ok=True)
    for name,expected,url in [
        (ELECTRON,ELECTRON_SHA,'https://github.com/electron/electron/releases/download/v44.5.1/'+ELECTRON),
        (NODE_ARCHIVE,NODE_SHA,
         'https://nodejs.org/dist/v24.13.0/node-v24.13.0-darwin-arm64.tar.gz')]:
        artifact=cache/name
        if artifact.is_file() and digest(artifact)==expected:
            continue
        if os.environ.get('PULCHRA_OFFLINE')=='1':
            raise RuntimeError('Missing pinned Mac dependency: '+name)
        download=work/name
        run('curl','--fail','--location','--retry','2','-o',download,url)
        if digest(download)!=expected:
            raise ValueError('Unexpected Mac dependency hash: '+name)
        download.replace(artifact)
    electron=cache/ELECTRON
    run('ditto','-x','-k',electron,work/'runtime')
    app = work/(APP+'.app')
    (work/'runtime/Electron.app').rename(app)
    contents = app/'Contents'
    resources = contents/'Resources'
    (resources/'default_app.asar').unlink(missing_ok=True)
    shutil.copytree(work/'resources',resources,dirs_exist_ok=True)
    for license_name in ('LICENSE','LICENSES.chromium.html'):
        shutil.copy2(work/'runtime'/license_name,resources/'licenses'/license_name)
    run('tar','xzf',work/'host.tar.gz','-C',resources/'host','pulchra-host-v2','pulchra-lifecycle','media-tools')
    sdk = json.loads((resources/'node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json').read_bytes())
    for name, expected in sdk['hostFiles']['darwin-arm64'].items():
        if digest(resources/'host'/name) != expected:
            raise ValueError('Unqualified Apple silicon host file: '+name)
    run('xcrun','clang','-Wall','-Werror','-O2','swap-bundles.c','-o',resources/'swap-bundles')
    icons=work/'Pulchra.iconset'
    icons.mkdir()
    for size in (16,32,128,256,512):
        for scale in (1,2):
            pixels=str(size*scale)
            suffix='@2x' if scale==2 else ''
            run('sips','-z',pixels,pixels,work/'mac-dock-icon.png','--out',icons/f'icon_{size}x{size}{suffix}.png')
    run('iconutil','-c','icns',icons,'-o',resources/'electron.icns')
    def brand(bundle, name, identifier, main=False):
        plist = bundle/'Contents/Info.plist'
        info = plistlib.loads(plist.read_bytes())
        binary = bundle/'Contents/MacOS'/info.get('CFBundleExecutable',bundle.stem)
        brand_executable(binary, identifier, version)
        binary.rename(binary.with_name(name))
        info.update(CFBundleName=name, CFBundleDisplayName=name, CFBundleExecutable=name, CFBundleIdentifier=identifier)
        if main:
            info.update(CFBundleShortVersionString=version,CFBundleVersion=version,
                        CFBundleURLTypes=[dict(CFBundleURLName='Pulchra links',CFBundleURLSchemes=['pulchra'])],
                        NSLocalNetworkUsageDescription='Connect to the Pulchra server you select on your local network.',
                        NSMicrophoneUsageDescription='Use your microphone in Pulchra calls.',
                        NSCameraUsageDescription='Use your camera in Pulchra calls.')
        plist.write_bytes(plistlib.dumps(info))
    for framework in (contents/'Frameworks').glob('*.framework'):
        run('codesign','--force','--deep','--sign','-',framework)
    for login_item in (contents/'Library/LoginItems').glob('*.app'):
        run('codesign','--force','--sign','-',login_item)
    for helper in (contents/'Frameworks').glob('Electron Helper*.app'):
        name = helper.stem.replace('Electron',APP,1)
        info = plistlib.loads((helper/'Contents/Info.plist').read_bytes())
        brand(helper,name,info['CFBundleIdentifier'].replace('com.github.Electron','org.pulchra.desktop'))
        renamed = helper.with_name(name+'.app')
        helper.rename(renamed)
        run('codesign','--force','--sign','-',renamed)
    brand(app,APP,'org.pulchra.desktop',True)
    # Sign the outer app after rebranding. Preserve the SDK-qualified host binaries.
    run('codesign','--force','--sign','-',app)
    run('codesign','--verify','--deep','--strict',app)
    run('ditto','-c','-k','--keepParent','--norsrc',app,'output.zip')
    archive = work/'output.zip'
    sys.stdout.buffer.write(digest(archive).encode()+b'\n')
    with archive.open('rb') as stream:
        shutil.copyfileobj(stream,sys.stdout.buffer)


def ssh_host():
    host = os.environ.get('PULCHRA_MAC_SSH_HOST')
    if not host:
        notes = (ROOT.parent/'LAN SSH CONNECTIONS.md').read_text(encoding='utf-8').partition('## Mac mini')[2].split('\n## ',1)[0]
        host = re.search(r'^ssh [^\n]+ ([\w.-]+@[\w.-]+)\s*$',notes,re.M)[1]
    if not re.fullmatch(r'(?:[\w.][\w.-]*@)?[\w.][\w.-]*',host):
        raise ValueError('Invalid Mac builder address')
    return host


def remote(inputs, command, output):
    script = ('set -eu; work=$(mktemp -d "${TMPDIR:-/tmp}/pulchra-desktop.XXXXXXXX"); '
              'trap \'rm -rf "$work"\' EXIT; cd "$work"; mkdir tmp; export TMPDIR="$work/tmp" PYTHONDONTWRITEBYTECODE=1; tar xf -; '+command)
    with inputs.open('rb') as stream:
        subprocess.run(['ssh','-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=10',
                        ssh_host(),script],stdin=stream,stdout=output,check=True)


def build(version, output):
    sys.path.insert(0,str(ROOT.parent/'packaging/macos-desktop'))
    import zip_cache
    resources = output/'win-unpacked/resources'
    sdk = json.loads((resources/'node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json').read_bytes())
    host = next((p for p in (ROOT.parent/'pulchra-host-v2/dist/central').glob('*-macos-arm64.tar.gz')
                 if digest(p) == sdk['macHostArchiveSha256']),None)
    if not host:
        raise ValueError('Missing SDK-pinned Apple silicon host archive')
    with tempfile.TemporaryDirectory(dir=output) as temp:
        temp = Path(temp)
        inputs = temp/'inputs.tar'
        with tarfile.open(inputs,'w') as tar:
            for relative in ('app.asar','licenses','node_modules','host/ui'):
                tar.add(resources/relative,arcname='resources/'+relative)
            tar.add(ROOT/'desktop/mac-dock-icon.png',arcname='mac-dock-icon.png')
            tar.add(host,arcname='host.tar.gz')
            tar.add(ROOT/'installer/swap-bundles.c',arcname='swap-bundles.c')
            tar.add(Path(__file__),arcname='package-macos.py')
        with (temp/'response').open('wb') as response:
            remote(inputs,'PULCHRA_OFFLINE='+('1' if os.environ.get('PULCHRA_OFFLINE')=='1' else '0')+
                   ' python3 package-macos.py --native '+version+zip_cache.REMEMBER,response)
        name = f'Pulchra-Desktop-{version}-macOS-arm64.zip'
        with (temp/'response').open('rb') as response,(temp/name).open('wb') as archive:
            checksum = response.readline(66).strip().decode()
            shutil.copyfileobj(response,archive)
        if digest(temp/name) != checksum:
            raise ValueError('Mac package transfer checksum mismatch')
        (temp/name).replace(output/name)
    subprocess.run([sys.executable,'-B',ROOT.parent/'packaging/macos-desktop/dmg.py',output/name],check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('version')
    parser.add_argument('--native',action='store_true')
    parser.add_argument('--output',type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}',args.version):
        parser.error('Expected a release version')
    if args.native:
        native(args.version)
    else:
        build(args.version,args.output.resolve())

