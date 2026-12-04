/** A fence hint is presentation metadata, never executable code. */
export function codeBlockHeading(language: string): {label: string; icon: string} {
  const hint = language.trim();
  const key = hint.toLowerCase();
  const labels: Record<string, string> = {
    bash: 'Bash', sh: 'Shell', shell: 'Shell', zsh: 'Zsh', powershell: 'PowerShell', ps1: 'PowerShell', cmd: 'Terminal', bat: 'Terminal', console: 'Terminal', terminal: 'Terminal',
    js: 'JavaScript', javascript: 'JavaScript', ts: 'TypeScript', typescript: 'TypeScript',
    jsx: 'JSX', tsx: 'TSX', py: 'Python', python: 'Python', html: 'HTML', css: 'CSS',
    scss: 'SCSS', json: 'JSON', sql: 'SQL', rs: 'Rust', rust: 'Rust', go: 'Go',
    java: 'Java', c: 'C', cpp: 'C++', csharp: 'C#', cs: 'C#',
    yaml: 'YAML', yml: 'YAML', md: 'Markdown', markdown: 'Markdown', text: 'Plain text', txt: 'Plain text',
  };
  const icons: Record<string, string> = {
    bash: 'bash', powershell: 'powershell', ps1: 'powershell',
    js: 'javascript', javascript: 'javascript', ts: 'typescript', typescript: 'typescript',
    jsx: 'react', tsx: 'react', py: 'python', python: 'python', html: 'html5', css: 'css3',
    scss: 'sass', json: 'json', rs: 'rust', rust: 'rust', go: 'go', java: 'java', c: 'c',
    cpp: 'cplusplus', csharp: 'csharp', cs: 'csharp', yaml: 'yaml', yml: 'yaml', md: 'markdown', markdown: 'markdown',
  };
  const icon = icons[key] ? `/code-language-icons/${icons[key]}.svg` : key === 'sql' ? 'lucideDatabase' : 'lucideTerminal';
  return {label: labels[key] ?? (hint || 'Plain text'), icon};
}
