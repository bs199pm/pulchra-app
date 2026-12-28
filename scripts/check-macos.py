"""Run the signed Mac upgrade against the packaged UI on the disposable LAN builder."""
import importlib.util
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT=Path(__file__).resolve().parents[1]


def native(version, gui=False):
    work=Path.cwd()
    app=work/'Pulchra Desktop.app'
    subprocess.run(['ditto','-x','-k','release.zip',work],check=True)
    shutil.copyfile('previous.asar',app/'Contents/Resources/app.asar')
    plist=app/'Contents/Info.plist'
    info=plistlib.loads(plist.read_bytes())
    info.update(CFBundleVersion='0.0.0',CFBundleShortVersionString='0.0.0')
    plist.write_bytes(plistlib.dumps(info))
    subprocess.run(['codesign','--force','--sign','-',app],check=True)
    # Run the verifier embedded in the old app using its exact Electron runtime.
    # No account, login keychain, or user session is required for this operation.
    env=dict(os.environ,ELECTRON_RUN_AS_NODE='1',HOME=str(work/'home'),
             CFFIXED_USER_HOME=str(work/'home'))
    (work/'home').mkdir()
    if gui:
        spec=importlib.util.spec_from_file_location('gui',work/'gui.py')
        gui_test=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(gui_test)
        gui_test.run(work,version)
        return
    # Model a Gatekeeper launch while keeping both bundles inside this test.
    mount=work/'AppTranslocation/11111111-1111-1111-1111-111111111111/d'
    mount.mkdir(parents=True)
    running=mount/app.name
    app.rename(running)
    app=work/'home/Applications'/running.name
    app.parent.mkdir()
    subprocess.run(['ditto',running,app],check=True)
    mount.chmod(0o555)
    try:
        subprocess.run([running/'Contents/MacOS/Pulchra Desktop','check-mac-update.cjs',version],
                       env=env,check=True,timeout=120)
    finally:
        mount.chmod(0o755)
    if plistlib.loads((running/'Contents/Info.plist').read_bytes())['CFBundleShortVersionString']!='0.0.0':
        raise ValueError('Updater replaced the translocated copy')
    executable=app/'Contents/MacOS/Pulchra Desktop'
    plist=app/'Contents/Info.plist'
    subprocess.run(['codesign','--verify','--deep','--strict',app],check=True)
    installed=plistlib.loads(plist.read_bytes())
    if installed['CFBundleShortVersionString']!=version:
        raise ValueError('Installed Mac bundle has the wrong version')
    subprocess.run([executable,'-e',"if(require(process.argv[1]).version!==process.argv[2])process.exit(1)",
                    app/'Contents/Resources/app.asar/package.json',version],env=env,check=True)


def check(version,output,gui=False):
    if not re.fullmatch(r'(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}',version):
        raise ValueError('Expected a release version')
    spec=importlib.util.spec_from_file_location('mac',ROOT/'scripts/package-macos.py')
    mac=importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mac)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        tmp=Path(tmp)
        archive=output/f'Pulchra-Desktop-{version}-macOS-arm64.zip'
        sys.path.insert(0,str(ROOT.parent/'packaging/macos-desktop'))
        import zip_cache
        restore=zip_cache.restore(mac.ssh_host(),archive,'release.zip')
        script="""import {extractAll,createPackage} from '@electron/asar'; import fs from 'node:fs';
const [src,dir,out]=process.argv.slice(1);extractAll(src,dir);
const f=dir+'/package.json',p=JSON.parse(fs.readFileSync(f));p.version='0.0.0';fs.writeFileSync(f,JSON.stringify(p));
await createPackage(dir,out);"""
        subprocess.run(['node','--input-type=module','-e',script,output/'win-unpacked/resources/app.asar',tmp/'old',tmp/'previous.asar'],cwd=ROOT,check=True)
        with tarfile.open(tmp/'check.tar','w') as tar:
            for file,name in [(Path(str(archive)+'.sig'),'release.sig'),
                              (tmp/'previous.asar','previous.asar'),(Path(__file__),'check-macos.py'),
                              (ROOT/'scripts/check-mac-update.cjs','check-mac-update.cjs')]:
                tar.add(file,arcname=name)
            if gui:
                for src,dst in [('acceptance/mac-gui.py','gui.py'),('acceptance/mac-upgrade.mjs','acceptance/mac-upgrade.mjs'),
                                ('acceptance/test-workspace.mjs','acceptance/test-workspace.mjs'),
                                ('node_modules/playwright-core','node_modules/playwright-core')]:
                    tar.add(ROOT/src,arcname=dst)
        mac.remote(tmp/'check.tar',restore+'python3 check-macos.py --native '+version+(' --gui' if gui else ''),None)


if __name__=='__main__':
    if sys.argv[1]=='--native':native(sys.argv[2],'--gui' in sys.argv)
    else:check(sys.argv[1],Path(sys.argv[2]).resolve(),'--gui' in sys.argv)
