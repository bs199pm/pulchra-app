// Disposable native-network probe for the documented second Windows test device.
// No application account, installed executable, or global firewall policy is changed.
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
import {onCleanup} from './test-workspace.mjs';

const exec = promisify(execFile);
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";

export async function probeCentralNetwork(t, report) {
  const address = process.env.PULCHRA_ACCEPTANCE_SERVER_ADDRESS;
  assert.equal(net.isIP(address ?? ''), 4, 'Set PULCHRA_ACCEPTANCE_SERVER_ADDRESS to this machine\'s LAN IPv4 address');
  const remote = process.env.PULCHRA_ACCEPTANCE_REMOTE ?? '';
  assert.match(remote, /^[a-zA-Z0-9_.-]+@[a-zA-Z0-9.-]+$/);
  const id = `pulchra-central-${randomUUID()}`;
  const ssh = ['-o', 'IdentitiesOnly=yes',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', remote];
  const run = async script => {
    const encoded = Buffer.from("$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; " + script, 'utf16le').toString('base64');
    return (await exec('ssh.exe', [...ssh, 'powershell', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {windowsHide: true, timeout: 30000, maxBuffer: 128 * 1024})).stdout.trim();
  };
  const root = `$root=Join-Path $env:LOCALAPPDATA ${quote(id)}; $program=Join-Path $root 'network-probe.exe';`;
  const servers = [];
  const evidence = report.network = {id, remote, address, status: 'NOT VERIFIED', cleanup: 'pending'};
  onCleanup(t, async attempt => {
    await attempt(async () => {
      await run(`${root}
        Get-NetFirewallRule -Group ${quote(id)} -ErrorAction SilentlyContinue | Remove-NetFirewallRule;
        if (Get-NetFirewallRule -Group ${quote(id)} -ErrorAction SilentlyContinue) { throw 'Firewall cleanup incomplete' }
        $expected=Join-Path $env:LOCALAPPDATA ${quote(id)};
        if (Test-Path -LiteralPath $root) {
          $item=Get-Item -LiteralPath $root;
          if ($item.FullName -ne $expected -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'Unsafe cleanup path' }
          Remove-Item -LiteralPath $root -Recurse -Force;
        }`);
      evidence.cleanup = 'removed scoped rules and disposable executable';
    });
    for (const server of servers) await attempt(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  });
  async function listen() {
    const server = net.createServer(socket => socket.end());
    servers.push(server);
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, address, resolve); });
    return server.address().port;
  }
  const centralPort = await listen();
  const peerPort = await listen();
  evidence.centralPort = centralPort;
  evidence.peerPort = peerPort;
  await run(`${root}
    if (-not ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Remote administrator token required' }
    if (Get-NetFirewallProfile | Where-Object { -not $_.Enabled }) { throw 'All firewall profiles must already be enabled' }
    if (Test-Path -LiteralPath $root) { throw 'Disposable directory collision' }
    New-Item -ItemType Directory -Path $root | Out-Null;
    Copy-Item -LiteralPath (Get-Command node.exe).Source -Destination $program;
    (Get-FileHash -LiteralPath $program -Algorithm SHA256).Hash;`).then(hash => { evidence.probeSha256 = hash; });
  async function probe(port) {
    const code = `const net=require('node:net');const s=net.connect({host:${JSON.stringify(address)},port:${port}});let done=false;function end(v){if(done)return;done=true;s.destroy();console.log(v)};s.setTimeout(2500,()=>end('timeout'));s.on('connect',()=>end('connected'));s.on('error',e=>end(e.code));`;
    const b64 = Buffer.from(code).toString('base64');
    return run(`${root} & $program -e ${quote(`eval(Buffer.from('${b64}','base64').toString())`)}; if ($LASTEXITCODE -ne 0) { throw 'Probe failed to execute' }`);
  }
  evidence.before = {central: await probe(centralPort), peer: await probe(peerPort)};
  assert.deepEqual(evidence.before, {central: 'connected', peer: 'connected'}, 'Positive controls must connect before firewall installation');
  // Deny all destinations except the central IPv4, then all ports/protocols
  // except its TCP port. Rules apply solely to our copied probe executable.
  const octets = address.split('.').map(Number);
  const n = octets.reduce((value, octet) => value * 256 + octet, 0);
  const ip = value => [24, 16, 8, 0].map(bits => Math.floor(value / 2 ** bits) % 256).join('.');
  const denied = ['::/0'];
  if (n > 0) denied.push(`0.0.0.0-${ip(n - 1)}`);
  if (n < 4294967295) denied.push(`${ip(n + 1)}-255.255.255.255`);
  const ports = [];
  if (centralPort > 1) ports.push(`1-${centralPort - 1}`);
  if (centralPort < 65535) ports.push(`${centralPort + 1}-65535`);
  await run(`${root}
    $common=@{Group=${quote(id)}; Program=$program; Action='Block'; Profile='Any'};
    New-NetFirewallRule @common -DisplayName ${quote(id + '-addresses')} -Direction Outbound -RemoteAddress @(${denied.map(quote).join(',')}) | Out-Null;
    New-NetFirewallRule @common -DisplayName ${quote(id + '-tcp')} -Direction Outbound -Protocol TCP -RemotePort @(${ports.map(quote).join(',')}) | Out-Null;
    New-NetFirewallRule @common -DisplayName ${quote(id + '-udp')} -Direction Outbound -Protocol UDP | Out-Null;
    New-NetFirewallRule @common -DisplayName ${quote(id + '-inbound')} -Direction Inbound | Out-Null;`);
  evidence.during = {central: await probe(centralPort), peer: await probe(peerPort)};
  assert.equal(evidence.during.central, 'connected', 'Central TCP must remain reachable');
  assert.ok(['timeout', 'EACCES'].includes(evidence.during.peer), 'Peer TCP must be blocked, not merely refused by a missing listener');
  await run(`Get-NetFirewallRule -Group ${quote(id)} | Remove-NetFirewallRule;`);
  evidence.after = {central: await probe(centralPort), peer: await probe(peerPort)};
  assert.deepEqual(evidence.after, {central: 'connected', peer: 'connected'}, 'Removal must restore both positive controls');
  evidence.status = 'TCP probe verified; UDP/IPv6 rules and actual host isolation not yet qualified';
}
