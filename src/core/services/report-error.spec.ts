import {reportError} from './report-error';
describe('error diagnostics',()=>{
 afterEach(()=>vi.unstubAllGlobals());
 it('reports the original stack and cause once without request properties',async()=>{
  const fetcher=vi.fn(async(_url:string,_options:RequestInit)=>new Response('{}'));vi.stubGlobal('fetch',fetcher);
  const cause=Object.assign(new Error('connection closed'),{code:'ECONNRESET'});
  const error=Object.assign(new Error('operation failed',{cause}),{request:{passphrase:'do-not-log'}});
  reportError(error,'call_start');reportError(error,'fallback');await Promise.resolve();
  expect(fetcher).toHaveBeenCalledOnce();
  const body=JSON.parse(fetcher.mock.calls[0]![1].body as string);
  expect(body.error.stack).toContain('operation failed');expect(body.error.cause.code).toBe('ECONNRESET');
  expect(body.error.request).toBeUndefined();
 });
});
