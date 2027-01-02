import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import path from 'node:path';
import { mkdir, readFile, writeFile, rm, access, rename, mkdtemp } from 'node:fs/promises';
import { randomBytes, X509Certificate } from 'node:crypto';
import { createServer, createConnection } from 'node:net';
import { once } from 'node:events';
const exec = promisify(execFile);
const host = 'pulchra.mors';
const label = name => 'org.pulchra.browser.' + name;
const domain = () => 'gui/' + process.getuid();

async function stopRelay(name) {
    // Only jobs in this user's login session, never system services.
    try {
        await exec('/bin/launchctl', ['bootout', domain() + '/' + label(name)]);
    } catch (error) {
        if (error.code !== 3 && error.code !== 113) throw error;
    }
}

async function startRelay(directory, name, port) {
    const file = path.join(directory, name + '.plist');
    const socket = path.join(directory, name + '.sock');
    const folder = directory.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    // launchd can bind low ports in the user's GUI session. nc passes raw
    // bytes to the private socket, without terminating TLS or handling keys.
    await writeFile(file, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>${label(name)}</string>
<key>WorkingDirectory</key><string>${folder}</string>
<key>ProgramArguments</key><array><string>/usr/bin/nc</string><string>-U</string><string>${name}.sock</string></array>
<key>inetdCompatibility</key><dict><key>Wait</key><false/></dict>
<key>Sockets</key><dict><key>Listener</key><dict>
<key>SockNodeName</key><string>127.0.0.1</string>
<key>SockFamily</key><string>IPv4</string>
<key>SockServiceName</key><string>${port}</string>
</dict></dict></dict></plist>`, {mode: 0o600});
    await rm(socket, {force: true});
    // bootstrap can succeed even if another application owns the port.
    // Verify the route before advertising it, sending nothing to the occupant.
    const nonce = randomBytes(16);
    const probe = createServer(client => {
        client.on('error', () => {});
        client.end(nonce);
    });
    probe.listen(socket);
    await once(probe, 'listening');
    try {
        await exec('/bin/launchctl', ['bootstrap', domain(), file]);
        const connection = createConnection(port, '127.0.0.1');
        try {
            const [reply] = await once(connection, 'data', {signal: AbortSignal.timeout(1500)});
            if (!nonce.equals(reply)) throw Error('Unexpected browser listener.');
        } finally {
            connection.destroy();
        }
    } finally {
        probe.close();
    }
}

export async function macBrowserSockets(directory, useHttps, onUnavailable) {
    if (!directory || !await exists(path.join(directory, 'tls.json')) || await exists(path.join(directory, 'disabled'))) return;
    const sockets = {};
    for (const [name, port] of [['https', 443], ['http', 80]]) {
        try {
            await stopRelay(name);
            if (name === 'https' && !useHttps) continue;
            await startRelay(directory, name, port);
            const key = name === 'https' ? 'PULCHRA_V2_BROWSER_TLS_SOCKET' : 'PULCHRA_V2_BROWSER_HTTP_SOCKET';
            sockets[key] = path.join(directory, name + '.sock');
        } catch (error) {
            await stopRelay(name).catch(() => {});
            onUnavailable(port, error);
        }
    }
    return sockets;
}
export async function installedBrowserAddress(directory) {
    const port = (await readFile(path.join(directory, 'port'), 'utf8')).trim();
    if (!/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535)
        throw Error('Invalid local browser port.');
    return 'https://' + host + (port === '443' ? '' : ':' + port);
}
export async function exists(file) {
    try {
        await access(file);
        return true;
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return false;
        throw error;
    }
}
async function run(tool, args) {
    try {
        return await exec(tool, args);
    }
    catch (error) {
        throw Error(error.code === 'ENOENT' ? 'Browser setup requires ' + path.basename(tool) + '. Install it and try again.' :
            path.basename(tool) + ' could not complete browser setup. ' + (error.stderr?.trim() || 'Check permissions and try again.'), {cause: Object.assign(Error(path.basename(tool)), {code:error.code, syscall:error.syscall})});
    }
}
async function hosts(enable) {
    const lines = (await readFile('/etc/hosts', 'utf8')).split(/\r?\n/);
    const marker = '# Pulchra browser access ' + process.getuid();
    const line = '127.0.0.1 pulchra.mors ' + marker;
    if (enable && lines.some(value => {
        const [address, ...names] = value.split('#')[0].trim().split(/\s+/);
        return names.includes(host) && address !== '127.0.0.1';
    }))
        throw Error('Another hosts entry already assigns pulchra.mors to a different address.');
    if (lines.includes(line) === enable)
        return;
    // The privileged operation accepts only a fixed loopback entry and a numeric UID.
    const command = enable ? `printf '\\n%s\\n' '${line}' >> /etc/hosts` :
        (process.platform === 'darwin' ? "/usr/bin/sed -i ''" : '/usr/bin/sed -i') + ` '/^127\\.0\\.0\\.1 pulchra\\.mors ${marker}$/d' /etc/hosts`;
    if (process.platform === 'darwin')
        await run('/usr/bin/osascript', ['-e', 'do shell script ' + JSON.stringify(command) + ' with administrator privileges']);
    else
        await run('/usr/bin/pkexec', ['/bin/sh', '-c', command]);
}
async function trust(cert, enable) {
    const pem = await readFile(cert);
    const fingerprint = new X509Certificate(pem).fingerprint256.replaceAll(':', '');
    if (process.platform === 'darwin') {
        const keychain = path.join(homedir(), 'Library/Keychains/login.keychain-db');
        if (enable)
            await run('/usr/bin/security', ['add-trusted-cert', '-r', 'trustRoot', '-p', 'ssl', '-s', host, '-k', keychain, cert]);
        else {
            const found = await run('/usr/bin/security', ['find-certificate', '-a', '-Z', keychain]);
            if (found.stdout.includes(fingerprint)) {
                await run('/usr/bin/security', ['remove-trusted-cert', cert]);
                await run('/usr/bin/security', ['delete-certificate', '-Z', fingerprint, keychain]);
            }
        }
    }
    else {
        const tool = path.join(process.resourcesPath, 'pulchra-certutil');
        const legacy = path.join(homedir(), '.pki/nssdb');
        const db = await exists(path.join(legacy, 'cert9.db')) ? legacy : path.join(homedir(), '.local/share/pki/nssdb');
        const database = ['-d', 'sql:' + db], name = 'Pulchra local browser ' + fingerprint;
        if (!await exists(path.join(db, 'cert9.db'))) {
            if (!enable)
                return;
            await mkdir(db, { recursive: true, mode: 0o700 });
            await run(tool, [...database, '-N', '--empty-password']);
        }
        const { stdout } = await run(tool, [...database, '-L']);
        if (enable)
            await run(tool, [...database, '-A', '-n', name, '-t', 'P,,', '-i', cert]);
        else if (stdout.includes(name))
            await run(tool, [...database, '-D', '-n', name]);
    }
}
export async function configureBrowser(directory, enable) {
    const cert = path.join(directory, 'server.pem'), settings = path.join(directory, 'tls.json');
    if (!enable) {
        if (process.platform === 'darwin') await Promise.all(['https', 'http'].map(stopRelay));
        if (!await exists(directory))
            return;
        await writeFile(path.join(directory, 'disabled'), '');
        await hosts(false);
        if (await exists(cert))
            await trust(cert, false);
        await rm(directory, { recursive: true, force: true });
        return;
    }
    await mkdir(directory, { recursive: true, mode: 0o700 });
    if (!await exists(settings)) {
        const tmp = await mkdtemp(path.join(directory, 'prepare-'));
        try {
            const key = path.join(tmp, 'key'), pem = path.join(tmp, 'cert'), config = path.join(tmp, 'openssl.cnf');
            const password = randomBytes(32).toString('hex'), pass = path.join(tmp, 'password');
            await writeFile(pass, password, { mode: 0o600 });
            await writeFile(config, '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=leaf\n[dn]\nCN=pulchra.mors\n[leaf]\nsubjectAltName=DNS:pulchra.mors\nbasicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nkeyUsage=critical,digitalSignature,keyEncipherment\n');
            await run('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '365', '-config', config, '-keyout', key, '-out', pem]);
            await run('/usr/bin/openssl', ['pkcs12', '-export', '-inkey', key, '-in', pem, '-passout', 'file:' + pass, '-out', path.join(tmp, 'server.pfx')]);
            await writeFile(path.join(directory, 'disabled'), '');
            await rename(pem, cert);
            await rename(path.join(tmp, 'server.pfx'), path.join(directory, 'server.pfx'));
            await writeFile(settings, JSON.stringify({ hostname: host, password }), { mode: 0o600 });
        }
        finally {
            await rm(tmp, { recursive: true, force: true });
        }
    }
    await trust(cert, true);
    await hosts(true);
    await rm(path.join(directory, 'disabled'), { force: true });
}
