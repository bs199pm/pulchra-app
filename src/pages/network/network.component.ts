import {ChangeDetectionStrategy, Component, DestroyRef, inject, signal} from '@angular/core';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmCardImports} from '@spartan-ng/helm/card';
import {PROTOTYPE_CLIENT, type PrototypeNodeStatus} from '@core/interfaces/prototype-api';

@Component({
  selector: 'app-network', imports: [HlmButtonImports,HlmCardImports],
  templateUrl: './network.component.html', styleUrl: './network.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Network {
  private readonly client=inject(PROTOTYPE_CLIENT);
  private readonly request=new AbortController();
  protected readonly state=signal<'idle'|'loading'|'failed'|'ready'>('idle');
  protected readonly node=signal<PrototypeNodeStatus|null>(null);

  constructor(){inject(DestroyRef).onDestroy(()=>this.request.abort());}
  async refresh():Promise<void>{
    if(this.state()==='loading')return;
    this.state.set('loading');this.node.set(null);
    try{
      const node=await this.client.nodeStatus(this.request.signal);
      if(!this.request.signal.aborted){this.node.set(node);this.state.set('ready');}
    }catch{if(!this.request.signal.aborted)this.state.set('failed');}
  }
}
