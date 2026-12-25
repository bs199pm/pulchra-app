import {ChangeDetectionStrategy, Component, computed, inject, input, signal} from '@angular/core';
import {Router} from '@angular/router';
import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmDialogImports} from '@spartan-ng/helm/dialog';

@Component({
  selector:'device-approval-dialog',
  changeDetection:ChangeDetectionStrategy.OnPush,
  imports:[HlmDialogImports,HlmButtonImports],
  template:`
    @for (request of next(); track request.id) {
      <hlm-dialog state="open" [disableClose]="true" autoFocus="#deny-sign-in">
        <hlm-dialog-content *hlmDialogPortal class="app-theme sm:max-w-md" [showCloseButton]="false">
          <hlm-dialog-header>
            <h2 hlmDialogTitle>Approve a new sign-in?</h2>
            <p hlmDialogDescription>Someone is signing in as <strong>{{ username() }}</strong>.
              Approve only if you started this sign-in and both codes match.</p>
          </hlm-dialog-header>
          <div class="rounded-lg bg-muted p-4 text-center">
            <p class="text-sm text-muted-foreground">Reported device</p>
            <p class="font-medium">{{ request.device || 'Unknown device' }}</p>
            <p class="mt-3 font-mono text-2xl tracking-widest">{{ request.verification }}</p>
          </div>
          @if (failed()===request.id) {
            <p role="alert">Could not update this request. It may have expired.</p>
          }
          <div class="flex gap-2">
            <button hlmBtn class="flex-1" variant="outline" id="deny-sign-in" type="button"
              [disabled]="busy()" (click)="decide(request.id,false)">Deny</button>
            <button hlmBtn class="flex-1" type="button" [disabled]="busy()" (click)="decide(request.id,true)">Approve</button>
          </div>
          <p class="text-center text-sm text-muted-foreground">Don’t recognize this device?
            <button hlmBtn variant="link" class="px-1" type="button" [disabled]="busy()"
              (click)="resetPassword(request.id)">Reset password</button>
          </p>
        </hlm-dialog-content>
      </hlm-dialog>
    }
  `,
})
export class DeviceApprovalDialog {
  readonly username=input.required<string>();
  private readonly devices=inject(DeviceAuthorizationService);
  private readonly router=inject(Router);
  private readonly dismissed=signal<string[]>([]);
  protected readonly next=computed(()=>this.devices.requests().filter(r=>!this.dismissed().includes(r.id)).slice(0,1));
  protected readonly busy=signal(false);
  protected readonly failed=signal('');

  protected async decide(id:string,approve:boolean) {
    if(this.busy() || this.next()[0]?.id!==id)return;
    this.busy.set(true);
    this.failed.set('');
    try {await this.devices.decide(id,approve);}
    catch {this.failed.set(id);await this.devices.refresh();}
    finally {this.busy.set(false);}
  }

  protected async resetPassword(id:string) {
    const target=this.router.createUrlTree(['/a/u',this.username(),'settings'],{queryParams:{tab:'security'}});
    if(this.router.isActive(target,true) || await this.router.navigateByUrl(target)){
      this.dismissed.update(ids=>[...ids,id]);
    }
  }
}
