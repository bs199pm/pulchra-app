import {connect} from 'node:net';
const deadline = Date.now()+20000;
let socket;
while (!socket) {
  try {socket=await new Promise((resolve,reject)=>{
    const candidate=connect(58984,'127.0.0.1');
    candidate.once('connect',()=>{candidate.removeListener('error',reject);resolve(candidate);});
    candidate.once('error',reject);
  });} catch(error) {
    if(Date.now()>deadline)throw error;
    await new Promise(resolve=>setTimeout(resolve,100));
  }
}
process.stdin.pipe(socket);socket.pipe(process.stdout);
socket.on('end',()=>process.exit(0));
