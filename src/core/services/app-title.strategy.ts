import {inject, Injectable} from '@angular/core';
import {Title} from '@angular/platform-browser';

@Injectable({providedIn: 'root'})
export class AppTitleStrategy {
  private readonly title = inject(Title);
  setPageTitle(title: string): void { this.title.setTitle(`${title} - Pulchra`); }
}
