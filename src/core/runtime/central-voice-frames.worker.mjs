import {connectCentralHost} from '@pulchra/standard-library/browser';
import {pipeCallFrames} from '@pulchra/standard-library/call-frames';

self.onrtctransform=({transformer})=>{
  const {endpoint,token,callId,frameOptions}=transformer.options;
  const host=connectCentralHost({endpoint,token});
  // Reuse the SDK pipeline; only its execution thread changes.
  pipeCallFrames({createEncodedStreams:()=>transformer},async data=>
    (await host.media.frame(callId,{...frameOptions,data})).data)
    .catch(error=>self.postMessage({error:error.message}))
    .finally(()=>host.disconnect());
};
