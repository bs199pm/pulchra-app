import type {ReportDetail} from '@core/interfaces/community-reports-api';

export function punishmentBlockMessage(report: Pick<ReportDetail, 'punishment_block_reason'>): string | null {
  switch (report.punishment_block_reason) {
    case 'self': return 'You cannot apply punishments to yourself.';
    case 'owner': return 'You cannot apply punishments to the community owner.';
    default: return null;
  }
}
