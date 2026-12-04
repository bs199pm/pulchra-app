import {execFileSync} from 'node:child_process';

export function cleanupCredentials(service, run = execFileSync) {
  if (!/^pulchra-account-acceptance-[a-f0-9-]{36}(-peer)?$/.test(service)) {
    throw new Error('Only the disposable acceptance credential namespace can be removed');
  }
  const options = {encoding: 'utf8', windowsHide: true, timeout: 15000};
  const targets = () => run('cmdkey.exe', ['/list'], options).split(/\r?\n/)
    .map(line => /^\s*Target:\s*(.+)$/.exec(line)?.[1].trim())
    .filter(target => target?.endsWith(`.${service}`));
  const errors = [];
  try {
    let remaining = targets();
    // Re-enumerate after each pass: shutdown or the credential store can leave
    // a target visible after the initial deletion. Never broaden the namespace.
    for (let pass = 0; pass < 3 && remaining.length; pass++) {
      for (const target of remaining) {
        try { run('cmdkey.exe', [`/delete:${target}`], options); }
        catch (error) { errors.push(error); }
      }
      remaining = targets();
    }
    if (remaining.length) throw new Error(`Disposable credentials remain after 3 cleanup passes (${remaining.length} targets)`);
    return;
  } catch (error) { errors.push(error); }
  if (errors.length) throw new AggregateError(errors, 'Disposable credential cleanup failed');
}
