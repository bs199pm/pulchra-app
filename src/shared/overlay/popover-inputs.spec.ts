import {mergePopoverInputs, optionalBooleanInput, optionalNumberInput} from './popover-inputs';

describe('shared popover inputs', () => {
  it('retains base options for missing or invalid overrides', () => {
    const anchor = document.createElement('button');
    const base = {width: '20rem', offset: 8, zIndex: 10, closeOnEscape: true, fallbackPlacements: ['left'] as const};
    const config = mergePopoverInputs(anchor, {...base, fallbackPlacements: ['left']}, {
      width: null, offset: ' ', zIndex: Infinity, closeOnEscape: undefined, fallbackPlacements: 'invalid',
    });
    expect(config).toEqual({...base, anchor});
  });
  it('preserves explicit false, zero and empty data, and normalizes placement strings', () => {
    const anchor = document.createElement('button');
    const config = mergePopoverInputs(anchor, {offset: 8, closeOnEscape: true}, {
      offset: '0', closeOnEscape: 'FALSE', closeOnOutsideClick: '', matchAnchorWidth: true,
      fallbackPlacements: ' TOP, invalid, right ', data: '', boxShadow: false,
    });
    expect(config).toMatchObject({anchor, offset: 0, closeOnEscape: false, closeOnOutsideClick: true,
      matchAnchorWidth: true, fallbackPlacements: ['top', 'right'], data: '', boxShadow: false});
    expect(mergePopoverInputs(anchor, {}, {fallbackPlacements: false}).fallbackPlacements).toBe(false);
    expect(mergePopoverInputs(anchor, {}, {fallbackPlacements: []}).fallbackPlacements).toEqual([]);
  });
  it('preserves existing boolean and numeric attribute semantics', () => {
    expect(optionalBooleanInput(null)).toBeUndefined();
    expect(optionalBooleanInput(false)).toBe(false);
    expect(optionalBooleanInput('')).toBe(true);
    expect(optionalBooleanInput('false')).toBe(false);
    expect(optionalNumberInput(' 2.5 ')).toBe(2.5);
    expect(optionalNumberInput('invalid')).toBeUndefined();
    expect(optionalNumberInput(NaN)).toBeUndefined();
  });
});
