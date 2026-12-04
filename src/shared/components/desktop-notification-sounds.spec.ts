import {TestBed} from '@angular/core/testing';
import {DesktopNotificationWindowComponent, type DesktopNotificationApi} from './desktop-notification-window.component';

describe('desktop notification sounds', () => {
  afterEach(() => {vi.restoreAllMocks();TestBed.resetTestingModule();delete window.pulchraNotification;});
  it('sounds only for a new visible popup, not artwork refreshes or dismissal', () => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    let receive!: Parameters<DesktopNotificationApi['onChange']>[0];
    window.pulchraNotification = {onChange: callback=>{receive=callback;return ()=>{};},
      ready:vi.fn(),resize:vi.fn(),action:vi.fn(),hover:vi.fn(),hold:vi.fn(),mute:vi.fn()};
    TestBed.createComponent(DesktopNotificationWindowComponent);
    const item={id:'message',closing:false,data:{displayName:'Alice',preview:'Hello',channelName:'General',direct:false,anonymous:false}};
    receive([item]);
    receive([{...item,data:{...item.data,preview:'Updated artwork'}}]);
    receive([{...item,closing:true}]);receive([]);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledOnce();
    receive([{...item,id:'next'}]);
    expect(HTMLMediaElement.prototype.play).toHaveBeenCalledTimes(2);
  });
});
