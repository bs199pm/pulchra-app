import {ChangeDetectionStrategy, Component} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {lucideLaptop, lucideUsers, lucideMessageSquare, lucideCheck, lucideLock, lucideShieldCheck, lucideKeyRound, lucideBot, lucideArrowRight, lucideTrash2, lucidePalette, lucideChartNoAxesCombined, lucideHardDrive} from '@ng-icons/lucide';

@Component({
  selector: 'app-about-pulchra',
  imports: [NgIcon],
  providers: [provideIcons({lucideLaptop, lucideUsers, lucideMessageSquare, lucideCheck, lucideLock, lucideShieldCheck, lucideKeyRound, lucideBot, lucideArrowRight, lucideTrash2, lucidePalette, lucideChartNoAxesCombined, lucideHardDrive})],
  templateUrl: './about-pulchra.component.html',
  styleUrl: './about-pulchra.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AboutPulchraComponent {}
