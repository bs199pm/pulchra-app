import {TestBed} from '@angular/core/testing';
import {BotCommandsService, CENTRAL_BOT_API} from './bot-commands.service';

describe('Bot status event observation', () => {
  it('surfaces an unavailable receipt without timed resubscription', async () => {
    const error = Object.assign(new Error('Unavailable'), {status: 503});
    const watchStatus = vi.fn(async function*() {throw error;});
    TestBed.configureTestingModule({providers: [{provide: CENTRAL_BOT_API, useValue: {watchStatus}}]});
    const service = TestBed.inject(BotCommandsService);
    vi.useFakeTimers();
    try {
      const watch = service.watch('ab'.repeat(32), true, undefined, new AbortController().signal);
      const result = watch.next().catch(value => value);
      await vi.advanceTimersByTimeAsync(300_000);
      expect(watchStatus).toHaveBeenCalledTimes(1);
      expect(await result).toBe(error);
    } finally {vi.useRealTimers();}
  });
});
