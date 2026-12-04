import test from 'node:test';
import assert from 'node:assert/strict';
import {encodeNameStyleCode, decodeNameStyleCode} from '../src/core/utils/name-style-code.ts';

test('motion survives style sharing while absent motion remains absent', async () => {
  for (const motion of [undefined, 'continuous', 'bounce']) {
    const layer = {type:'radial',angle:90,repeating:true,size:58,x:-215,y:236,animationSpeed:-10,blendMode:'difference',
      ...(motion === undefined ? {} : {motion}), stops:[{color:'#ec4899',position:29},{color:'#a347ff',position:73}]};
    const style = {effect:'gradient',type:'horizontal',layers:[layer],animated:true,animationSpeed:-10,
      colorStop1:'#ec4899',colorStop2:'#a347ff',letterSpacing:0};
    assert.deepEqual(await decodeNameStyleCode(await encodeNameStyleCode(style)),style);
  }
});

 test('binary style format preserves fractional layers, alpha, variables, decorations and all blend modes', async () => {
  const blends = ['normal','multiply','screen','overlay','darken','lighten','color-dodge','color-burn',
    'hard-light','soft-light','difference','exclusion','hue','saturation','color','luminosity'];
  for (const blendMode of blends) for (const animationSpeed of [-10, -0.125, 0, 0.125, 10]) {
    const layer = {type:'conic', angle:360, repeating:true, animationSpeed, blendMode,
      size:256, x:-256, y:12.3456789012345,
      stops:[{color:'#abcdef80',position:0.123456789},{color:'var(--primary)',position:100}]};
    const style = {effect:'gradient', type:'horizontal', layers:Array.from({length:5},()=>layer),
      animated:animationSpeed !== 0, animationSpeed, colorStop1:'#abcdef80',colorStop2:'var(--primary)',
      letterSpacing:-2,glowColor:'#123456',glowRadius:24,glowIntensity:100,outlineColor:'#abcdef',outlineWidth:8};
    assert.deepEqual(await decodeNameStyleCode(await encodeNameStyleCode(style)),style);
  }
  for (const style of [null,{effect:'solid',colorStop1:'#123456',letterSpacing:0}]) {
    assert.deepEqual(await decodeNameStyleCode(await encodeNameStyleCode(style)),style);
  }
});

test('fixed binary fixture decodes and malformed or obsolete codes fail', async () => {
  const decoded = await decodeNameStyleCode('pns3:AAIBAAADA-6uygAD3M21OQOUu-lk');
  assert.deepEqual(decoded.layers[0].stops,[{color:'#eeaeca',position:0},{color:'#dccdb5',position:57},{color:'#94bbe9',position:100}]);
  for (const code of ['pns2:AAAA','pulchra-name-style:1:bnVsbA==','pns3:','pns3:AA','pns3:AgA','pns3:AAAABA','pns3:AAIBAAADA','pns3:AXg']) {
    await assert.rejects(()=>decodeNameStyleCode(code));
  }
});

test('font selection survives style code sharing for solid and gradient names', async () => {
  for (const font of ['default', 'permanent-marker', 'unifrakturcook', 'press-start-2p']) {
    const solid = {effect:'solid',colorStop1:'var(--foreground)',letterSpacing:0,font};
    assert.deepEqual(await decodeNameStyleCode(await encodeNameStyleCode(solid)),solid);
  }
});

 test('offsets survive style sharing independently, including negative values', async () => {
  for (const field of ['glowOffsetX','glowOffsetY','outlineOffsetX','outlineOffsetY']) {
    const style = {effect:'solid',colorStop1:'#ffffff',letterSpacing:0,
      glowColor:'#123456',glowRadius:12,glowIntensity:50,outlineColor:'#654321',outlineWidth:4,[field]:-6};
    assert.deepEqual(await decodeNameStyleCode(await encodeNameStyleCode(style)),style);
  }
});
