/** Shared by the editor and PM renderer so adjacent emphasis boundaries agree. */
export function tokenizeMessageMarkers(value: string): string[] {
  const raw = value.split(/(\[\/?(?:shake|wave|explode|bloom)\]|\[(?:fg|bg):#[\da-fA-F]{6}\]|\[\/(?:fg|bg)\]|\*+|_{2,}|~+|\|+)/u).filter(Boolean);
  const tokens: string[] = [];
  const stack: string[] = [];
  const push = (token: string): void => {
    tokens.push(token);
    const delimiter = /^(?:\*{1,2}|__|~|\|\|)$/u.test(token);
    const validTag = /^\[(?:\/?(?:shake|wave|explode|bloom)|(?:fg|bg):#[\da-fA-F]{6}|\/(?:fg|bg))\]$/u.test(token);
    const tag = validTag ? /^\[(\/)?(shake|wave|explode|bloom|fg|bg)(?::#[\da-fA-F]{6})?\]$/u.exec(token) : null;
    if (!delimiter && !tag) return;
    const key = tag ? `[${tag[2]}` : token;
    if (stack.at(-1) === key && (!tag || tag[1])) stack.pop();
    else if (!tag?.[1]) stack.push(key);
  };
  for (const token of raw) {
    // Split adjoining closes/opens produced by editing across styled boundaries.
    // A standalone unsupported run such as ****literal**** remains literal.
    if (!/^\*{3,6}$/u.test(token) || (token.length > 3 && !/^\*{1,2}$/u.test(stack.at(-1) ?? ''))) {
      push(token);
      continue;
    }
    let remaining = token.length;
    while (remaining > 0) {
      const top = stack.at(-1);
      const width = top && /^\*{1,2}$/u.test(top) && top.length <= remaining ? top.length : Math.min(2, remaining);
      push('*'.repeat(width));
      remaining -= width;
    }

  }
  return tokens;
}
