import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {writeFile, mkdir, readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {readConfiguration, performCompilation, formatDiagnostics} from '@angular/compiler-cli';
import {transformAsync} from '@babel/core';
import linker from '@angular/compiler-cli/linker/babel';
import {chromium} from 'playwright-core';
import {createBridge} from './fixtures/sdk-http-fixture.mjs';
import {testDirectory, onCleanup} from './test-workspace.mjs';

const prefix = 'https://media.giphy.com/media/v1.Y2lkPTc5MGI3NjExeTRkOWNpZGtza3hpeW0xeTkyNDhpeTFvbzh0cWNyeDJ2djgxMGJzayZlcD12MV9naWZzX3RyZW5kaW5nJmN0PWc/';
const links = [prefix+'8ShyWOrt4IHdSRueFW/giphy.gif', prefix+'WRQBXSCnEFJIuxktnw/giphy.gif',
  'https://tenor.com/s7qn9B39FUY.gif', 'https://tenor.com/bGYEt.gif'];

test('shared message renderer decodes real provider GIFs under production CSP', {timeout:120000}, async t => {
  const root = await testDirectory(t, 'gif-links-');
  let bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(async () => {if (bridge) {await bridge.stop(); bridge.server.closeAllConnections(); await new Promise(resolve => bridge.server.close(resolve));}});
  });
  const compiled = path.join(root, 'compiled');
  const configuration = readConfiguration('tsconfig.app.json', {outDir:compiled,rootDir:process.cwd(),noEmit:false,sourceMap:false,declaration:false});
  const compilation = performCompilation({rootNames:[path.resolve('src/shared/components/markdown-renderer/markdown-renderer.ts')],options:configuration.options});
  assert.equal(compilation.diagnostics.filter(item => item.category === 1).length, 0, formatDiagnostics(compilation.diagnostics));
  // Mount the real shared Angular component. No fake GIF responses or relaxed CSP.
  await build({stdin:{contents:`
    import '@angular/compiler';
    import {bootstrapApplication} from '@angular/platform-browser';
    import {MarkdownRendererComponent} from ${JSON.stringify(path.join(compiled,'src/shared/components/markdown-renderer/markdown-renderer.js').replaceAll('\\','/'))};
    import {EmojiShortcodeService} from ${JSON.stringify(path.join(compiled,'src/core/services/emoji-shortcode.service.js').replaceAll('\\','/'))};
    const ref = await bootstrapApplication(MarkdownRendererComponent, {providers:[
      {provide:EmojiShortcodeService,useValue:{known:()=>false}}
    ]});
    window.showMessage = (text, renderLinks = true) => {
      ref.components[0].setInput('renderLinks', renderLinks);
      ref.components[0].setInput('markdown', text);
    };
    window.showMessage(${JSON.stringify(links.join('\n')+'\nhttps://example.org/article\n[Website](https://example.org)')}, false);
  `,resolveDir:process.cwd(),loader:'ts'}, bundle:true,format:'esm',platform:'browser',target:'es2022',
    tsconfigRaw:{compilerOptions:{baseUrl:compiled,paths:{'@core/*':['src/core/*'],'@shared/*':['src/shared/*'],'@pages/*':['src/pages/*'],...Object.fromEntries(Object.entries(configuration.options.paths ?? {}).filter(([key])=>key.startsWith('@spartan')).map(([key,values])=>[key,values.map(value=>value.replace(/\.ts$/,'.js'))]))}}},
    plugins:[{name:'angular-linker',setup(builder) {
      builder.onLoad({filter:/\.m?js$/}, async args => {
        const source = await readFile(args.path,'utf8');
        if (!source.includes('ɵɵngDeclareFactory(') && !source.includes('ɵɵngDeclareComponent(') && !source.includes('ɵɵngDeclareInjectable(') && !source.includes('ɵɵngDeclareDirective(') && !source.includes('ɵɵngDeclareNgModule(')) return undefined;
        const result = await transformAsync(source,{filename:args.path,plugins:[[linker,{linkerJitMode:false}]],configFile:false,babelrc:false});
        return {contents:result.code,loader:'js'};
      });
    }}],outfile:path.join(root,'main.js'),logLevel:'silent'});
  await writeFile(path.join(root,'index.html'), '<!doctype html><html><body><markdown-renderer></markdown-renderer><script type="module" src="/main.js"></script></body></html>');
  bridge = createBridge({origin:null,frontendRoot:root});
  await new Promise(resolve => bridge.server.listen(0,'127.0.0.1',resolve));
  browser = await chromium.launch({channel:'msedge',headless:true});
  const page = await browser.newPage();
  const mediaRequests = [];
  page.on('request', request => {if (/\/api\/gif|giphy\.com|tenor\.com/.test(request.url())) mediaRequests.push(request.url());});
  const errors = []; page.on('pageerror', error => {errors.push(error.message); console.error(error.message);});
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/`);
  await page.waitForFunction(() => typeof window.showMessage === 'function', null, {timeout:5000});
  await page.waitForFunction(() => document.querySelector('markdown-renderer')?.textContent.includes('Website'));
  assert.equal(await page.locator('markdown-renderer a, markdown-renderer img').count(), 0);
  assert.deepEqual(mediaRequests, [], 'Denied links must not fetch GIFs');
  assert.ok((await page.locator('markdown-renderer').textContent()).includes(links[0]));
  await page.evaluate(links => window.showMessage(links.join('\n'), true), links);
  await page.waitForFunction(() => {
    const images = [...document.querySelectorAll('img.markdown-gif')];
    return images.length === 4 && images.every(image => image.complete && image.naturalWidth > 0 && image.closest('a').classList.contains('gif-loaded'));
  }, null, {timeout:45000});
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.locator('a.markdown-gif-frame').evaluateAll(elements => elements.map(e => e.href)), links);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/gif-links.png',fullPage:true});
  await page.evaluate(() => window.showMessage('https://giphy.com/gifs/reaction-WRQBXSCnEFJIuxktnw'));
  await page.waitForFunction(() => {const image=document.querySelector('img.markdown-gif');return image?.complete && image.naturalWidth > 0;});
  await page.evaluate(() => window.showMessage('https://media.giphy.com/media/does-not-exist/giphy.gif'));
  await page.waitForFunction(() => {const image=document.querySelector('img.markdown-gif'); return image?.complete && !image.naturalWidth;});
  await page.locator('.markdown-gif-fallback').waitFor({state:'visible'});
});
