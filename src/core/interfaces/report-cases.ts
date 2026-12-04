import {ReportRow} from './community-reports-api';

export interface ReportCase extends ReportRow {
  submissions: ReportRow[];
  report_count: number;
  reporter_count: number;
}

/** Group only the already-authorized result set, after consuming every page. */
export function reportCases(rows: ReportRow[]): ReportCase[] {
  const groups = new Map<string, ReportRow[]>();
  for (const row of rows) {
    const group = groups.get(row.case_key) ?? [];
    group.push(row);
    groups.set(row.case_key, group);
  }
  return [...groups.values()].map(submissions => {
    submissions.sort((a, b) => Number(BigInt(a.submitted_ms) - BigInt(b.submitted_ms)) || a.id.localeCompare(b.id));
    const first = submissions[0];
    const decision = submissions.find(row => row.state !== 'pending') ?? first;
    return {...first, state: decision.state, appeal_status: decision.appeal_status,
      offence_name: [...new Set(submissions.map(row => row.offence_name))].join(', '),
      submissions, report_count: submissions.length,
      reporter_count: new Set(submissions.flatMap(row => row.reporter ? [row.reporter] : [])).size};
  });
}

export function reportCount(reports: number, people: number): string {
  return `${reports} ${reports === 1 ? 'report' : 'reports'}${people ? ` from ${people} ${people === 1 ? 'person' : 'people'}` : ''}`;
}
