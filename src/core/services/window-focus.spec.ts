import {listenWindowFocus} from './window-focus';

it('ignores browser iframe focus, but reports leaving the document and detaches on cleanup', () => {
  const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  const receive = vi.fn();
  const stop = listenWindowFocus(window, null, receive);
  window.dispatchEvent(new Event('blur'));
  expect(receive).not.toHaveBeenCalled();
  focused.mockReturnValue(false);
  window.dispatchEvent(new Event('blur'));
  expect(receive).toHaveBeenLastCalledWith(false);
  window.dispatchEvent(new Event('focus'));
  expect(receive).toHaveBeenLastCalledWith(true);
  stop(); receive.mockClear();
  window.dispatchEvent(new Event('blur'));
  expect(receive).not.toHaveBeenCalled();
});
