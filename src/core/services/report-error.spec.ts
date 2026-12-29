import {reportError} from './report-error';
describe('error diagnostics',()=>{
 afterEach(()=>vi.restoreAllMocks());
 it('reports the original stack and cause once without request properties',async()=>{
  const log=vi.spyOn(console,'error').mockImplementation(()=>{});
  const cause=Object.assign(new Error('connection closed'),{code:'ECONNRESET'});
  const error=Object.assign(new Error('operation failed',{cause}),{request:{passphrase:'do-not-log'}});
  reportError(error,'call_start');reportError(error,'fallback');await Promise.resolve();
  expect(log).toHaveBeenCalledExactlyOnceWith('Pulchra UI error','call_start',expect.any(String));
  const body=JSON.parse(log.mock.calls[0]![2]);
  expect(body.stack).toContain('operation failed');expect(body.cause.code).toBe('ECONNRESET');
  expect(body.request).toBeUndefined();
 });
});
