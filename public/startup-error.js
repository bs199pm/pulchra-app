/* The native bootstrap supplies only fixed, non-sensitive diagnostic fields. */
'use strict';
const report = window.__PULCHRA_STARTUP__;
const diagnostics = document.getElementById('diagnostics');
if (report) {
  document.getElementById('version').textContent = `v${report.version}`;
  document.getElementById('explanation').textContent = report.explanation;
  diagnostics.textContent = `Pulchra Desktop ${report.version}\n${report.platform} / ${report.architecture}\nStartup code: ${report.code}\nStage: ${report.stage}`;
  if (report.operation) diagnostics.textContent += `\nOperation: ${report.operation}`;
  if (report.reason) diagnostics.textContent += `\nReason: ${report.reason}`;
  if (report.error_code !== undefined) diagnostics.textContent += `\nOS / SQLite error code: ${report.error_code}`;
} else {
  diagnostics.textContent = 'Startup diagnostics unavailable. Check the installer version when reporting this issue.';
}
const invoke = (command) => window.__TAURI_INTERNALS__.invoke(`plugin:window|${command}`);
for (const [id, command] of [['minimize', 'minimize'], ['maximize', 'toggle_maximize'], ['close', 'close']]) {
  document.getElementById(id).addEventListener('click', () => {
    invoke(command).catch(() => { document.getElementById('copy-status').textContent = 'Window action failed. You can close this window with Alt+F4.'; });
  });
}
document.getElementById('copy').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(diagnostics.textContent);
    document.getElementById('copy-status').textContent = 'Diagnostics copied.';
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(diagnostics);
    selection.removeAllRanges();
    selection.addRange(range);
    diagnostics.focus();
    document.getElementById('copy-status').textContent = 'Press Ctrl+C to copy the selected diagnostics.';
  }
});
