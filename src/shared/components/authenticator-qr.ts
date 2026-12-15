import {ChangeDetectionStrategy, Component, computed, input} from '@angular/core';
import qrcode from 'qrcode-generator';

@Component({
  selector: 'app-authenticator-qr',
  host: {class: 'block'},
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '<img class="block mx-auto max-w-full h-auto" [src]="image()" alt="Scan with your authenticator app" />',
})
export class AuthenticatorQr {
  readonly uri = input.required<string>();
  protected readonly image = computed(() => {
    const code = qrcode(0, 'M');
    code.addData(this.uri(), 'Byte');
    code.make();
    const moduleSize = 4;
    const quietZone = 4;
    const modules = code.getModuleCount();
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = (modules + 2 * quietZone) * moduleSize;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#c084fc';
    for (let row = 0; row < modules; row++) {
      for (let col = 0; col < modules; col++) {
        if (code.isDark(row, col)) {
          context.fillRect((col + quietZone) * moduleSize, (row + quietZone) * moduleSize, moduleSize, moduleSize);
        }
      }
    }
    return canvas.toDataURL();
  });
}
