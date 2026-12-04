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

test('sender resolves a real website once and recipient renders the saved thumbnail without website requests', {timeout:120000}, async t => {
  const root = await testDirectory(t, 'link-preview-browser-');
  let bridge, browser;
  onCleanup(t, async attempt => {
    await attempt(() => browser?.close());
    await attempt(async () => {if (bridge) {await bridge.stop(); bridge.server.closeAllConnections(); await new Promise(resolve => bridge.server.close(resolve));}});
  });
  const compiled = path.join(root, 'compiled');
  const configuration = readConfiguration('tsconfig.app.json', {outDir:compiled,rootDir:process.cwd(),noEmit:false,sourceMap:false,declaration:false});
  const compilation = performCompilation({rootNames:[path.resolve('src/shared/components/link-preview/link-preview.component.ts'),path.resolve('src/shared/components/media-display/media-display.component.ts')],options:configuration.options});
  assert.equal(compilation.diagnostics.filter(item => item.category === 1).length, 0, formatDiagnostics(compilation.diagnostics));
  // Mount the real shared Angular component under the production CSP.
  await build({stdin:{contents:`
    import {createApplication} from '@angular/platform-browser';
    import {createComponent, signal} from '@angular/core';
    import {MediaDisplay} from ${JSON.stringify(path.join(compiled,'src/shared/components/media-display/media-display.component.js').replaceAll('\\','/'))};
    import {MessageBoardService} from ${JSON.stringify(path.join(compiled,'src/core/services/message-board.service.js').replaceAll('\\','/'))};
    import {LinkPreviewCard} from ${JSON.stringify(path.join(compiled,'src/shared/components/link-preview/link-preview.component.js').replaceAll('\\','/'))};
    import {fetchPreviewDraft} from ${JSON.stringify(path.join(compiled,'src/core/utils/link-preview.js').replaceAll('\\','/'))};
    const app = await createApplication({providers:[{provide:MessageBoardService,useValue:{connected:signal(false)}}]});
    const ref = createComponent(LinkPreviewCard,{environmentInjector:app.injector,hostElement:document.querySelector('link-preview-card')});
    window.showSaved = (preview,image) => {
      ref.setInput('preview',preview);ref.setInput('imageUrl',image ?? '');ref.changeDetectorRef.detectChanges();
    };
    window.showAttachment = (preview,image) => {
      const media = createComponent(MediaDisplay,{environmentInjector:app.injector});
      media.setInput('interactive',false);media.changeDetectorRef.detectChanges();
      const ready = {state:'ready',kind:'image',url:image,displayName:'Preview',mediaType:'image/webp',byteLength:0,blob:new Blob()};
      media.instance.view.set(ready);media.instance.readyView.set(ready);media.changeDetectorRef.detectChanges();
      const host = document.createElement('link-preview-card');document.body.append(host);
      const sent = createComponent(LinkPreviewCard,{environmentInjector:app.injector,hostElement:host,projectableNodes:[[media.location.nativeElement]]});
      sent.setInput('preview',preview);sent.changeDetectorRef.detectChanges();
    };
    window.prepareLink = async url => {
      const draft=await fetchPreviewDraft(url,AbortSignal.timeout(15000));
      if (!draft) throw new Error('No preview resolved');
      return {preview:draft.preview,image:draft.imageUrl};
    };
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
  await writeFile(path.join(root,'index.html'), '<!doctype html><html><body><link-preview-card></link-preview-card><script type="module" src="/main.js"></script></body></html>');
  bridge = createBridge({origin:null,frontendRoot:root});
  await new Promise(resolve => bridge.server.listen(0,'127.0.0.1',resolve));
  browser = await chromium.launch({channel:'msedge',headless:true});
  const page = await browser.newPage();
  const errors = []; page.on('console', message => {if (message.type() === 'error') console.error(message.text().slice(0,300));}); page.on('pageerror', error => {errors.push(error.message); console.error(error.message);});
  await page.goto(`http://127.0.0.1:${bridge.server.address().port}/`);
  await page.waitForFunction(() => typeof window.prepareLink === 'function');
  const saved = await page.evaluate(() => window.prepareLink('https://github.com/nodejs/node'));
  assert.ok(saved.preview.title);assert.match(saved.image,/^data:image\/webp;base64,/);
  // Reading the persisted snapshot must never repeat the external metadata lookup.
  const requests=[];
  await page.route('**/*',route=>{requests.push(route.request().url());return route.abort();});
  await page.evaluate(saved=>window.showSaved(saved.preview,saved.image),saved);
  await page.locator('link-preview-card strong').waitFor();
  assert.equal(await page.locator('.domain').textContent(),'github.com');
  assert.equal(await page.locator('strong').textContent(),saved.preview.title);
  await page.waitForFunction(()=>document.querySelector('img')?.naturalWidth>0);
  await page.evaluate(saved=>window.showAttachment(saved.preview,saved.image),saved);
  await page.waitForFunction(()=>document.querySelector('media-display img')?.naturalWidth>0);
  for (const width of [800,360]) {
    await page.setViewportSize({width,height:600});
    const cards = await page.locator('.preview-card').evaluateAll(cards=>cards.map(card=>{
      const img=card.querySelector('img'),image=img.getBoundingClientRect(),box=card.getBoundingClientRect();
      return {imageHeight:image.height,cardHeight:box.height,fit:getComputedStyle(img).objectFit,
        radius:card.querySelector('media-display') ? getComputedStyle(card.querySelector('media-display')).borderRadius : '0px'};
    }));
    for (const card of cards) {
      assert.ok(Math.abs(card.imageHeight-card.cardHeight)<=2,JSON.stringify(card));
      assert.equal(card.fit,'cover');assert.equal(card.radius,'0px');
    }
  }
  assert.deepEqual(requests,[]);assert.deepEqual(errors,[]);
  await mkdir('test-results',{recursive:true});
  await page.screenshot({path:'test-results/link-preview.png',fullPage:true});
});
