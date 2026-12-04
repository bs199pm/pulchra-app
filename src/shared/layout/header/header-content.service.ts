import {Injectable, signal, type TemplateRef} from '@angular/core';

@Injectable({providedIn: 'root'})
export class HeaderContent {
  readonly search = signal<TemplateRef<unknown> | null>(null);
}
