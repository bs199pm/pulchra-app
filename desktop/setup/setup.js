window.addEventListener('error', event => {
    if (event.message) void setup.interfaceError(event.message + ' at setup.js line ' + event.lineno);
});
const el = id => document.getElementById(id);
const pages = ['welcome', 'options', 'progress'];
function show(id) {
    for (const [index, page] of pages.entries()) {
        el(page).hidden = page !== id;
        document.querySelectorAll('li')[index].toggleAttribute('aria-current', page === id);
    }
}
async function start() {
    const state = await setup.state();
    document.querySelector('h1').textContent = state.installed ? 'Manage Pulchra' : 'Welcome to Pulchra';
    el('intro').textContent = state.installed ? 'Change your installation options or uninstall Pulchra Desktop.' : 'Set up Pulchra Desktop on this computer.';
    el('version').textContent = state.platform + ' / ' + state.version;
    el('location').textContent = state.location;
    el('shortcut').checked = state.desktop;
    el('browser').checked = state.browser;
    const address = state.platform === 'macOS' ? 'https://pulchra.mors' : 'https://pulchra.mors:8443';
    el('browser-help').textContent = `The usual address is ${address}. Use Open in browser to find the current address. Your computer may ask for permission to configure the local address and certificate.`;
    el('remove').hidden = !state.installed;
    el('portable').hidden = !state.portable;
    if (state.installed)
        el('install').textContent = 'Apply changes';
    el('next').onclick = () => show('options');
    el('back').onclick = () => show('welcome');
    el('portable').onclick = () => setup.portable();
    el('finish').onclick = () => setup.finish();
    el('retry').onclick = () => show('welcome');
    el('open-browser').onclick = () => setup.openBrowser();
    setup.progress(text => el('status').textContent = text);
    async function apply(remove) {
        show('progress');
        el('retry').hidden = true;
        document.querySelector('progress').hidden = false;
        el('heading').textContent = remove ? 'Uninstalling Pulchra' : 'Installing Pulchra';
        el('status').textContent = '';
        try {
            const done = remove ? await setup.remove() : await setup.install({ desktop: el('shortcut').checked, browser: el('browser').checked });
            if (!done) {
                show('welcome');
                return;
            }
            el('heading').textContent = remove ? 'Uninstall complete' : 'Setup complete';
            el('open-browser').hidden = remove || !el('browser').checked;
            el('finish').textContent = remove ? 'Finish' : 'Open Pulchra';
            el('finish').hidden = false;
        }
        catch (error) {
            el('heading').textContent = 'Setup needs your attention';
            el('status').textContent = error.message;
            el('retry').hidden = false;
        }
        finally {
            document.querySelector('progress').hidden = true;
        }
    }
    el('install').onclick = () => apply(false);
    el('remove').onclick = () => apply(true);
    show('welcome');
}
start().catch(error => { void setup.interfaceError(error.message); show('progress'); el('heading').textContent = 'Could not open setup'; el('status').textContent = error.message; });
