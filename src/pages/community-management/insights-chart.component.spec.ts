import {TestBed} from '@angular/core/testing';
import {Chart} from 'chart.js';
import {expect, it, vi} from 'vitest';
import {InsightsChartComponent} from './insights-chart.component';

it.runIf(typeof ResizeObserver !== 'undefined')('dims other lines on hover and toggles series independently', async () => {
  const {userEvent} = await import('vitest/browser');
  const fixture = TestBed.createComponent(InsightsChartComponent);
  const root: HTMLElement = fixture.nativeElement;
  root.style.width = '300px';
  root.style.setProperty('--primary', 'red');
  root.style.setProperty('--info', 'blue');
  fixture.componentRef.setInput('title', 'Daily activity');
  fixture.componentRef.setInput('dates', [0, 86400000, 172800000]);
  const series = [{label:'Active members', values:[5,5,5]}, {label:'Participants', values:[2,2,2]}];
  fixture.componentRef.setInput('series', series);
  await fixture.whenStable();
  const chart = Chart.getChart(root.querySelector('canvas')!)!;
  const [active, participants] = root.querySelectorAll('button');
  const pixel = (index: number) => {
    const {x,y} = chart.getDatasetMeta(index).data[1];
    const ratio = chart.currentDevicePixelRatio;
    return Array.from(chart.ctx.getImageData(x*ratio, y*ratio, 1, 1).data);
  };
  await vi.waitFor(() => expect(pixel(1)).toEqual([0,0,255,255]));
  const original = pixel(0);
  await userEvent.hover(active);
  expect(pixel(0)).toEqual(original);
  expect(pixel(1)).not.toEqual([0,0,255,255]);
  await userEvent.unhover(active);
  expect(pixel(1)).toEqual([0,0,255,255]);

  await userEvent.click(participants);
  await fixture.whenStable();
  expect(participants.getAttribute('aria-pressed')).toBe('false');
  expect(chart.isDatasetVisible(1)).toBe(false);
  expect(chart.isDatasetVisible(0)).toBe(true);
  fixture.componentRef.setInput('series', [...series]);
  await fixture.whenStable();
  expect(chart.isDatasetVisible(1)).toBe(false);
  participants.focus();
  await userEvent.keyboard('{Enter}');
  await fixture.whenStable();
  expect(chart.isDatasetVisible(1)).toBe(true);
  expect(participants.getAttribute('aria-pressed')).toBe('true');
});
