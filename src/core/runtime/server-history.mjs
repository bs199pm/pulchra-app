export function dailyHistory(samples, today = new Date()) {
  const start = new Date(today);
  start.setHours(0,0,0,0);
  start.setDate(start.getDate()-59);
  const days = {};
  for (const [at,outcome] of samples) {
    const date = new Date(at*1000);
    if (!(date >= start && date <= today)) continue;
    const key = date.toDateString();
    const state = outcome === 'primary' ? 'Operational' : outcome === 'failed' ? 'Unreachable' : 'Connection issues';
    days[key] = !days[key] || days[key] === state ? state : 'Connection issues';
  }
  return days;
}

