import { app, BrowserWindow, ipcMain, shell, dialog } from 'electron';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, readFile, writeFile, rename, rm } from 'node:fs/promises';
import { installationDetails, installationPaths, firstLaunch, installPayload, packageManaged, relaunchInstalledMac, removePayload, shortcuts } from './install.mjs';
import { configureBrowser, exists } from './browser.mjs';
import {installation} from '../installation.mjs';
let current;
export async function openSetup({ parent, beforeChange = async () => { }, recover = async () => { }, finish = () => app.quit() } = {}) {
    if (current) {
        current.focus();
        return;
    }
    installation.step('Reading setup state');
    const paths = installationPaths({ desktop: app.getPath('desktop') });
    const external = firstLaunch(paths, process.argv);
    if (paths.mac && !external)
        paths.target = paths.source;
    if (paths.mac && external && !await exists(paths.target) && await exists('/Applications/Pulchra Desktop.app'))
        paths.target = '/Applications/Pulchra Desktop.app';
    const deb = await packageManaged(paths);
    const browser = path.join(path.dirname(paths.state), 'browser');
    const configured = await exists(paths.state);
    const previous = configured ? JSON.parse(await readFile(paths.state, 'utf8')) : {};
    if (current) {
        current.focus();
        return;
    }
    const page = new URL('./setup.html', import.meta.url);
    const window = new BrowserWindow({ parent, width: 820, height: 530, minWidth: 620, minHeight: 460, title: 'Pulchra Desktop Setup', autoHideMenuBar: true,
        backgroundColor: '#100b19', webPreferences: { preload: fileURLToPath(new URL('./preload.cjs', import.meta.url)), sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false } });
    current = window;
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', event => event.preventDefault());
    const installed = await exists(paths.target);
    const fresh = !installed || deb && !configured;
    const initial = { installed: !fresh, deb, portable: !parent && !paths.mac && external, version: app.getVersion(), platform: paths.mac ? 'macOS' : 'Linux',
        location: paths.target, desktop: previous.desktop ?? true, browser: fresh || await exists(path.join(browser, 'tls.json')) && !await exists(path.join(browser, 'disabled')) };
    let attempted = false, busy = false, complete = false, removed = false, browserEnabled = false;
    const update = text => {
        installation.step(text);
        window.webContents.send('setup:progress', text);
    };
    window.webContents.on('preload-error', (_event, _path, error) => installation.report('Setup could not load', error));
    window.webContents.on('render-process-gone', (_event, details) => {
        installation.report('Setup closed unexpectedly', Object.assign(Error(details.reason), {exitCode:details.exitCode}));
    });
    ipcMain.handle('setup:action', async (event, action, options) => {
        if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== page.href)
            throw Error('Invalid setup window.');
        if (action === 'interface-error') {
            installation.report('Setup interface failed', Error(String(options).slice(0,1024)));
            return;
        }
        if (action === 'state')
            return initial;
        if (busy)
            return;
        try {
            if (action === 'portable' && initial.portable && !complete) {
                installation.step('Launching portable desktop');
                installation.handoff();
                app.relaunch({ execPath: paths.source, args: ['--portable', '--setup-attempt='+installation.attemptId] });
                finish();
                return;
            }
            if ((action === 'finish' || action === 'open-browser' && browserEnabled) && complete) {
                if (!removed) {
                    installation.step('Launching installed desktop');
                    const args = action === 'open-browser' ? ['--apply-setup', '--open-browser'] : ['--apply-setup'];
                    installation.handoff();
                    args.push('--setup-attempt='+installation.attemptId);
                    if (paths.mac)
                        relaunchInstalledMac(app, paths.target, args, installation.file);
                    else
                        app.relaunch({ execPath: paths.target, args });
                }
                finish();
                return;
            }
            if (complete || !['install', 'remove'].includes(action))
                return;
            busy = true;
            if (action === 'remove') {
                if (!initial.installed)
                    return false;
                const confirm = await dialog.showMessageBox(window, { type: 'warning', buttons: ['Cancel', 'Uninstall Pulchra'], defaultId: 0, cancelId: 0,
                    message: 'Uninstall Pulchra Desktop?', detail: (deb ? 'The Debian package will be removed for all users. ' : '') + 'Your local account data will be kept.' });
                if (confirm.response !== 1)
                    return false;
            }
            else if (typeof options?.desktop !== 'boolean' || typeof options?.browser !== 'boolean')
                throw Error('Invalid installation options.');
            if (attempted) installation.retry();
            attempted = true;
            installation.step(action === 'install' ? 'Preparing installation' : 'Preparing removal', {installed: initial.installed, packageManaged: deb});
            installation.step('Stopping existing services');
            await beforeChange();
            if (action === 'install') {
                installation.step('Installation options', {shortcut: options.desktop, browser: options.browser});
                installation.preflight(path.dirname(paths.target),await installationDetails(paths,initial.installed,previous.version,app.getVersion(),options.browser));
                update('Installing application files');
                await installPayload(paths, installation.step);
                update('Configuring browser access');
                await configureBrowser(browser, options.browser);
                update('Updating shortcuts');
                await shortcuts(paths, options.desktop, deb);
                installation.step('Saving installation settings');
                await mkdir(path.dirname(paths.state), { recursive: true, mode: 0o700 });
                await writeFile(paths.state + '.tmp', JSON.stringify({ desktop: options.desktop, version: app.getVersion() }), { mode: 0o600 });
                await rename(paths.state + '.tmp', paths.state);
                browserEnabled = options.browser;
            }
            else {
                update('Removing browser access and shortcuts');
                await configureBrowser(browser, false);
                await shortcuts(paths, false, true);
                update('Removing Pulchra Desktop');
                await removePayload(paths, deb, file => shell.trashItem(file));
                await rm(paths.state, { force: true });
                removed = true;
            }
            complete = true;
            update(removed ? 'Pulchra was removed. Your account data was kept.' : options.browser ? 'Browser access enabled. Use Open in browser to visit the local address.' : 'Pulchra Desktop is ready.');
            installation.complete(removed ? 'Uninstall complete' : 'Installation complete');
            return true;
        }
        catch (error) {
            installation.report('Pulchra setup failed', error);
            if (busy) {
                try { await recover(); }
                catch (recoveryError) { installation.failure(recoveryError, 'Restoring desktop after setup failure'); }
            }
            throw error;
        }
        finally {
            busy = false;
        }
    });
    window.on('close', event => { if (busy)
        event.preventDefault(); });
    window.on('closed', () => { current = null; ipcMain.removeHandler('setup:action'); if (complete || !parent)
        finish(); });
    installation.step('Loading setup interface');
    await window.loadFile(fileURLToPath(page));
    installation.complete('Setup ready');
}
