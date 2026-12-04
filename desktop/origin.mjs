export function uiOrigin(value) {
  try {const url=new URL(value);return url.protocol==='pulchra-ui:' && url.hostname==='app' && !url.username && !url.password && !url.port ? 'pulchra-ui://app' : url.origin;}
  catch {return null;}
}
