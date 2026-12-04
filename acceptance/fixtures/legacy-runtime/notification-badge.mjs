const randomUUID = () => crypto.randomUUID();

/** The persisted notification inbox owns the badge, not transient toast delivery. */
export function createNotificationBadge({open,onError,now=Date.now}) {
  let account,epoch=0,unread=false,running=false,pending=false,stopped=false,nextRefresh=0;
  const reset=()=>{account=undefined;epoch++;unread=false;pending=false;nextRefresh=0;};
  async function refresh() {
    pending=true;
    if(running || stopped)return;
    running=true;
    try {
      while(pending && account?.authenticated && !stopped) {
        pending=false;
        nextRefresh=now()+5000;
        const version=epoch,current=()=>!stopped && version===epoch && account?.authenticated;
        try {
          const host=await open();
          let cursor=null,found=false;
          const seen=new Set();
          do {
            if(!current())break;
            if(seen.has(cursor))throw new Error('Repeated notification cursor');
            seen.add(cursor);
            const reply=await host.request('social.request',{contract:'pulchra-social/1',operation_id:randomUUID(),
              method:'GET',path:'/users/me/notifications',body:null,query:{limit:'100',...(cursor===null?{}:{cursor})}});
            if(!current())break;
            if(reply.status!==200 || !Array.isArray(reply.body?.items)
                || !reply.body.items.every(row=>typeof row.read==='boolean')
                || reply.body.cursor!==null && typeof reply.body.cursor!=='string')throw new Error('Invalid notification inbox response');
            found=reply.body.items.some(row=>!row.read);
            cursor=reply.body.cursor;
          } while(!found && cursor!==null);
          if(current())unread=found;
        } catch(error) {if(current())onError('notification_badge',error);}
      }
    } finally {running=false;}
  }
  return {
    unread:(generation=account?.generation)=>generation===account?.generation && unread,
    account(page) {
      if(stopped)return;
      if(page.generation!==account?.generation || !page.authenticated)reset();
      account=page;
      // Empty account/status frames do not change the inbox. Keep event-driven
      // updates and the shared feed's periodic reconciliation without queuing
      // another full inbox read behind every sign-in status query.
      if(page.authenticated && (page.resync_required || page.events?.length || now()>=nextRefresh))void refresh();
    },
    reset,
    stop(){stopped=true;reset();},
  };
}
