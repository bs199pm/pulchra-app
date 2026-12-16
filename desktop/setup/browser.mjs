import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import path from 'node:path';
import { mkdir, readFile, writeFile, rm, access, rename, mkdtemp } from 'node:fs/promises';
import { randomBytes, X509Certificate } from 'node:crypto';
const exec = promisify(execFile);
const host = 'pulchra.mors';
export const browserAddress = 'https://pulchra.mors:8443';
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
            path.basename(tool) + ' could not complete browser setup. ' + (error.stderr?.trim() || 'Check permissions and try again.'));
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
