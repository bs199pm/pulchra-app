import { Pipe, PipeTransform } from '@angular/core';

import { EpochSecond } from '../types/datetime.types';
import { epochSecondToDateTime } from '../utils/datetime.utils';

export type FormatDatePreset = 'time' | 'time24' | 'time12' | 'shortDate' | 'longDate';
export type FormatDateFormat = FormatDatePreset | string;

const FORMAT_DATE_PRESETS = {
  time: 'HH:mm',
  time24: 'HH:mm',
  time12: 'h:mm a',
  shortDate: 'dd/LL/yyyy',
  longDate: 'dd LLLL yyyy'
} as const satisfies Record<FormatDatePreset, string>;

@Pipe({
  name: 'formatDate',
  standalone: true
})
export class FormatDatePipe implements PipeTransform {
  transform(
    value: EpochSecond | number | null | undefined,
    format: FormatDateFormat = 'shortDate',
    zone = 'utc'
  ): string {
    if (value === null || value === undefined) {
      return '';
    }

    return epochSecondToDateTime(value, zone).toFormat(this.resolveFormat(format));
  }

  private resolveFormat(format: FormatDateFormat): string {
    return format in FORMAT_DATE_PRESETS
      ? FORMAT_DATE_PRESETS[format as FormatDatePreset]
      : format;
  }
}
