// Markdown for AI agents: when a request sends `Accept: text/markdown`, HTML pages
// are returned as Markdown (same idea as Cloudflare's zone-level "Markdown for Agents",
// which is not available on Free zone plans). Browsers keep getting the exact same HTML.
// Shared file: master copy in _GMB Operations/cloudflare-migration/markdown-rollout/.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', copy: '©', reg: '®', trade: '™', middot: '·', bull: '•', times: '×', deg: '°', rarr: '→', larr: '←', star: '★' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(n); } catch { return m; } }
  return ENTITIES[e.toLowerCase()] ?? m;
});
const attr = (tag, name) => { const m = tag.match(new RegExp('\\s' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i')); return m ? decode(m[2] ?? m[3] ?? m[4] ?? '') : ''; };
const text = s => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const absolute = (href, base) => { try { return new URL(href, base).href; } catch { return href; } };

export function htmlToMarkdown(html, baseUrl) {
  const title = text((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
  const metaTag = (html.match(/<meta[^>]+name\s*=\s*["']description["'][^>]*>/i) || [])[0] || '';
  const description = metaTag ? attr(metaTag, 'content').replace(/\s+/g, ' ').trim() : '';
  let s = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [])[1] ?? html;
  s = s.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|svg|iframe|canvas|form|select|button|dialog)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(input|textarea|link|meta|source|track|wbr)\b[^>]*>/gi, ' ');
  const pre = [];
  s = s.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (m, c) => { pre.push(decode(c.replace(/<[^>]*>/g, ''))); return '\u0000P' + (pre.length - 1) + '\u0000'; });
  s = s.replace(/\s+/g, ' ');
  s = s.replace(/<img\b[^>]*>/gi, tag => { const alt = attr(tag, 'alt').trim(), src = attr(tag, 'src'); return alt && src && !src.startsWith('data:') ? `![${alt}](${absolute(src, baseUrl)})` : ' '; });
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (m, a, inner) => {
    const tag = '<a' + a + '>', href = attr(tag, 'href').trim();
    const label = text(inner.replace(/<\/?(h[1-6]|p|div|li|br)\b[^>]*>/gi, ' ')) || attr(tag, 'aria-label').trim();
    if (!label) return ' ';
    if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return ' ' + label + ' ';
    return ` [${label.replace(/[\[\]]/g, '')}](${absolute(href, baseUrl).replace(/ /g, '%20')}) `;
  });
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/gi, (m, n, inner) => { const t = text(inner); return t ? `\n\n${'#'.repeat(+n)} ${t}\n\n` : ' '; });
  s = s.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (m, t, inner) => { const v = text(inner); return v ? ` **${v}** ` : ' '; })
    .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi, (m, t, inner) => { const v = text(inner); return v ? ` *${v}* ` : ' '; });
  s = s.replace(/<br\s*\/?>/gi, '\n')
    .replace(/<hr\b[^>]*>/gi, '\n\n---\n\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<tr\b[^>]*>/gi, '\n|').replace(/<\/t[dh]\s*>/gi, ' |')
    .replace(/<blockquote\b[^>]*>/gi, '\n\n> ')
    .replace(/<\/?(p|div|section|article|header|footer|main|aside|nav|ul|ol|table|thead|tbody|tfoot|figure|figcaption|address|dl|dt|dd|blockquote|details|summary|fieldset|h[1-6])\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]*>/g, ' ');
  s = decode(s);
  s = s.split('\n').map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).filter((l, i, a) => !(l === '-' || l === '|')).join('\n');
  s = s.replace(/\u0000P(\d+)\u0000/g, (m, i) => '\n\n```\n' + pre[+i].replace(/^\n+|\s+$/g, '') + '\n```\n\n');
  s = s.replace(/\n{3,}/g, '\n\n').replace(/ +([.,;:!?)])/g, '$1').trim();
  const front = ['---'];
  if (title) front.push('title: ' + JSON.stringify(title));
  if (description) front.push('description: ' + JSON.stringify(description));
  front.push('url: ' + JSON.stringify(baseUrl), '---', '');
  return front.join('\n') + '\n' + s + '\n';
}

function wantsMarkdown(accept) {
  return (accept || '').split(',').some(part => {
    const [type, ...params] = part.trim().toLowerCase().split(';').map(x => x.trim());
    if (type !== 'text/markdown') return false;
    const q = params.find(p => p.startsWith('q='));
    return !q || parseFloat(q.slice(2)) > 0;
  });
}

export async function markdownResponse(request, response) {
  const type = response.headers.get('content-type') || '';
  if (!type.toLowerCase().includes('text/html')) return response;
  const headers = new Headers(response.headers);
  const vary = headers.get('vary');
  if (!vary || !/(^|,)\s*accept\s*(,|$)/i.test(vary)) headers.set('vary', vary ? vary + ', Accept' : 'Accept');
  if (response.status !== 200 || !wantsMarkdown(request.headers.get('accept'))) {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  let markdown;
  try {
    const url = new URL(request.url); url.search = '';
    markdown = request.method === 'HEAD' ? '' : htmlToMarkdown(await response.clone().text(), url.href);
  } catch {
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  for (const h of ['content-length', 'content-encoding', 'etag', 'last-modified']) headers.delete(h);
  headers.set('content-type', 'text/markdown; charset=utf-8');
  if (request.method !== 'HEAD') headers.set('x-markdown-tokens', String(Math.ceil(markdown.length / 4)));
  return new Response(request.method === 'HEAD' ? null : markdown, { status: 200, headers });
}
