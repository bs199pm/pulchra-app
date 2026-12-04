import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideCheck, lucideX} from '@ng-icons/lucide';
import {passwordRequirements} from '@core/utils/password-requirements';

@Component({
  selector:'app-password-requirements',
  imports:[NgIcon],
  providers:[provideIcons({lucideCheck, lucideX})],
  changeDetection:ChangeDetectionStrategy.OnPush,
  host:{style:'display:block'},
  template:`
    <ul class="password-requirements" aria-label="Password requirements" aria-live="polite">
      @for (requirement of requirements(); track requirement.label) {
        <li [class.requirement-met]="requirement.met">
          <ng-icon [name]="requirement.met ? 'lucideCheck' : 'lucideX'" aria-hidden="true" />
          <span>{{ requirement.label }}</span>
          <span class="visually-hidden">{{ requirement.met ? 'Requirement met' : 'Requirement not met' }}</span>
        </li>
      }
    </ul>`,
  styles:`
    .password-requirements {display:grid; gap:.3rem; margin:0; grid-template-columns:repeat(2,minmax(0,1fr));
      padding:.05rem 0 .2rem; color:var(--muted-foreground); list-style:none;}
    li {display:flex; align-items:center; gap:.45rem; font-size:.75rem;}
    li.requirement-met {color:var(--success);}
    ng-icon {flex:0 0 auto; font-size:.9rem;}
    @media (max-width:36rem) {.password-requirements {grid-template-columns:1fr;}}
  `,
})
export class PasswordRequirements {
  readonly password = input.required<string>();
  readonly confirmation = input.required<string>();
  protected readonly requirements = computed(() => passwordRequirements(this.password(), this.confirmation()));
}
