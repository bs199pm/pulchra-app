import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, writeFile, chmod, rename, rm, copyFile, mkdtemp, lstat, symlink, readlink, unlink } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { exists } from './browser.mjs';
const exec = promisify(execFile);
export function installationFolder(platform, executable, appImage) {
    if (platform === 'win32') return path.win32.dirname(executable);
    if (platform === 'darwin') return path.posix.dirname(path.posix.resolve(executable, '../../..'));
    return path.posix.dirname(appImage || executable);
}
export function installationPaths({ platform = process.platform, home = homedir(), env = process.env, executable = process.execPath, desktop = path.join(home, 'Desktop') } = {}) {
    const mac = platform === 'darwin', data = env.XDG_DATA_HOME || path.join(home, '.local/share');
    const source = mac ? path.resolve(executable, '../../..') : env.APPIMAGE;
    const target = mac ? path.join(home, 'Applications/Pulchra Desktop.app') : path.join(data, 'pulchra-desktop/installer/pulchra-desktop.AppImage');
    return { mac, source, target, menu: path.join(data, 'applications/org.pulchra.desktop.desktop'),
        desktop: path.join(desktop, mac ? 'Pulchra Desktop.app' : 'Pulchra Desktop.desktop'),
        state: path.join(mac ? path.join(home, 'Library/Application Support/Pulchra Setup') : path.join(data, 'pulchra-desktop/installer'), 'setup.json') };
}
export function firstLaunch(paths, argv) {
    if (!paths.source || argv.includes('--portable') || argv.includes('--background-host'))
        return false;
    if (!paths.mac)
        return paths.source !== paths.target;
    // The DMG names the installer explicitly. macOS may translocate either bundle.
    return path.basename(paths.source) === 'Pulchra Setup.app';
}
// Electron starts this after Setup exits. Keep the bundle path and launch
// arguments out of the script, including when the home directory has spaces.
export function relaunchInstalledMac(app, target, args, file = '') {
    const launch = `
        log=$1
        version=$2
        id=$3
        shift 3
        for attempt in 1 2 3 4; do
            error=$(/usr/bin/open "$@" 2>&1) && exit 0
            case "$error " in
                *-47[!0-9]*) [ "$attempt" = 4 ] || /bin/sleep 1 ;;
                *) break ;;
            esac
        done
        detail="Open the installed app at $1"
        case "$error " in
            *-47[!0-9]*) detail="Eject the Pulchra Desktop installer disk. $detail. If the app is still busy, restart your Mac and try again." ;;
            *) detail="$detail. $error" ;;
        esac
        umask 077
        safe_error=$(printf '%s' "$error" | /usr/bin/sed -E 's#(/Users/[^/ ]+|https?://[^ ]+|[[:xdigit:]]{64,})#[redacted]#g; /([Tt]oken|[Pp]assword|[Ss]ecret|[Bb]earer|[Aa]uthorization)/s/.*/[redacted]/')
        if [ -n "$log" ] && printf '%s Pulchra %s macOS %s %s launch failed after %s attempt(s) [%s]: %.4096s\\n' \\
            "$(/bin/date -u +%FT%TZ)" "$version" "$(/usr/bin/sw_vers -productVersion)" "$(/usr/bin/uname -m)" "$attempt" "$id" "$safe_error" >> "$log"; then
            detail="$detail
Log file: $log"
        fi
        /usr/bin/osascript -e 'on run argv' -e 'display alert "Pulchra Desktop is installed but could not open" message (item 1 of argv)' -e 'end run' "$detail"
        exit 1
    `;
    app.relaunch({execPath:'/bin/sh', args:['-c',launch,'pulchra-setup',file,app.getVersion?.() ?? 'unknown',args.find(arg=>arg.startsWith('--setup-attempt='))?.slice(16) ?? 'unknown',target,'--args',...args]});
}
export async function packageManaged(paths) {
    return !paths.mac && paths.source === paths.target && await exists('/usr/lib/pulchra-desktop/version') && await exists(path.join(path.dirname(paths.target), 'seed-version'));
}
async function validateBundle(bundle) {
    const { stdout } = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleIdentifier', path.join(bundle, 'Contents/Info.plist')]);
    if (stdout.trim() !== 'org.pulchra.desktop')
        throw Error('The installation folder already contains another app.');
}
async function digest(file) {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}
export async function installationDetails(paths, installed, previous, version, browser) {
    const details = {mode: installed ? 'existing' : 'fresh'};
    if (paths.mac) {
        try {
            await exec('/usr/bin/xattr', ['-p', 'com.apple.quarantine', paths.source], {timeout: 3000});
            details.quarantined = true;
        } catch (e) { details.quarantineCheck = e.code; }
        if (installed) {
            try {
                const {stdout} = await exec('/usr/libexec/PlistBuddy', ['-c', 'Print CFBundleShortVersionString', path.join(paths.target,'Contents/Info.plist')], {timeout: 3000});
                previous = stdout.trim();
            } catch (e) { details.previousVersionCheck = e.code; }
        }
    }
    if (!paths.mac && browser) {
        const tools = ['/usr/bin/openssl', '/usr/bin/pkexec', path.join(process.resourcesPath, 'pulchra-certutil')];
        details.missingBrowserTools = [];
        for (const tool of tools) {
            try { if (!await exists(tool)) details.missingBrowserTools.push(path.basename(tool)); }
            catch (error) { details.toolCheck = error.code; }
        }
    }
    if (installed && /^\d+\.\d+\.\d+$/.test(previous)) {
        details.previousVersion = previous;
        const diff = version.localeCompare(previous, 'en', {numeric:true});
        details.mode = diff > 0 ? 'upgrade' : diff < 0 ? 'downgrade' : 'reinstall';
    }
    return details;
}
export async function installPayload(paths, step = () => {}) {
    if (paths.source === paths.target)
        return;
    const parent = path.dirname(paths.target);
    await mkdir(parent, { recursive: true });
    const tmp = await mkdtemp(path.join(parent, '.pulchra-install-'));
    let backup;
    try {
        const next = path.join(tmp, path.basename(paths.target));
        if (paths.mac) {
            await exec('/usr/bin/ditto', [paths.source, next]);
            step('Checking macOS application identity');
            await validateBundle(next);
            step('Verifying macOS code signature');
            await exec('/usr/bin/codesign', ['--verify', '--deep', '--strict', next]);
            if (await exists(paths.target)) {
                step('Checking existing application');
                await validateBundle(paths.target);
                // Keep the old app until the verified copy is in place. Never run staged helpers.
                const previous = path.join(tmp, 'Previous.app');
                await rename(paths.target, previous);
                backup = previous;
            }
        }
        else {
            await copyFile(paths.source, next);
            step('Verifying copied Linux application');
            if (await digest(paths.source) !== await digest(next)) throw Error('The copied AppImage differs from the installer.');
            await chmod(next, 0o755);
        }
        step('Moving application into place');
        await rename(next, paths.target);
        backup = undefined;
    }
    finally {
        if (backup) {
            try {
                await rename(backup, paths.target);
            }
            catch {
                // Leave the staging directory intact for manual recovery.
                throw Error('Could not restore Pulchra Desktop. Your previous app is saved at ' + backup);
            }
        }
        // Electron's fs treats app.asar as a directory. Remove the old bundle natively.
        if (paths.mac)
            await exec('/bin/rm', ['-rf', tmp]);
        else
            await rm(tmp, { recursive: true, force: true });
    }
}
const marker = 'X-Pulchra-Setup=true';
async function launcher(file, target, enabled, icon) {
    let previous;
    try {
        previous = await readFile(file, 'utf8');
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
    }
    if (previous !== undefined && !previous.split('\n').includes(marker)) {
        if (enabled)
            throw Error('A different shortcut already exists at ' + file);
        return;
    }
    if (!enabled) {
        if (previous !== undefined)
            await unlink(file);
        return;
    }
    if (/[\r\n]/.test(target))
        throw Error('Unsupported launcher path.');
    const quote = value => '"' + value.replaceAll('%', '%%').replace(/["`$\\]/g, c => '\\' + c).replaceAll('\\', '\\\\') + '"';
    await mkdir(path.dirname(file), { recursive: true });
    const text = '[Desktop Entry]\nType=Application\nName=Pulchra Desktop\nExec=' + quote(target) + ' %U\nIcon=' + icon + '\nTerminal=false\nCategories=Network;\nMimeType=x-scheme-handler/pulchra;\n' + marker + '\n';
    await writeFile(file, text, { mode: 0o755 });
}
export async function shortcuts(paths, desktop, deb) {
    if (!paths.mac) {
        const icon = path.join(path.dirname(paths.target), 'pulchra-desktop.png');
        if (!deb)
            await copyFile(fileURLToPath(new URL('../mac-dock-icon.png', import.meta.url)), icon);
        else
            await rm(icon, { force: true });
        await launcher(paths.menu, paths.target, !deb, icon);
        await launcher(paths.desktop, deb ? '/usr/bin/pulchra-desktop' : paths.target, desktop, deb ? 'pulchra-desktop' : icon);
        return;
    }
    let link;
    try {
        link = await readlink(paths.desktop);
    }
    catch (error) {
        if (error.code !== 'ENOENT' && error.code !== 'EINVAL')
            throw error;
    }
    if (link !== undefined) {
        if (!desktop && link !== paths.target) return;
        const managed = link === paths.target || link === '/Applications/Pulchra Desktop.app'
            || link === path.join(homedir(), 'Applications/Pulchra Desktop.app');
        if (!managed) {
            if (desktop) throw Error('A different shortcut already exists at ' + paths.desktop);
            return;
        }
        await unlink(paths.desktop);
    }
    if (desktop) await symlink(paths.target, paths.desktop, 'junction');
}
export async function removePayload(paths, deb, trash) {
    if (deb)
        await exec('/usr/bin/pkexec', ['/usr/bin/dpkg', '--remove', 'pulchra-desktop']);
    if (paths.mac)
        await validateBundle(paths.target);
    const info = await lstat(paths.target);
    if (info.isSymbolicLink() || !(paths.mac ? info.isDirectory() : info.isFile()))
        throw Error('Unexpected installation path.');
    if (paths.mac)
        await trash(paths.target);
    else
        await unlink(paths.target);
}
