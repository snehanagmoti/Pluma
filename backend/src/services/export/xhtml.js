// Turns editor HTML (Quill) into well-formed XHTML for EPUB. Only simple
// formatting tags survive; attributes, scripts and unknown tags are dropped
// (their text is kept), every element is closed, and text is re-escaped.
const ALLOWED = new Set(["p", "br", "h1", "h2", "h3", "h4", "h5", "h6", "strong", "b", "em", "i", "u", "s", "blockquote", "ul", "ol", "li", "pre", "code", "sup", "sub", "hr"]);
const VOID = new Set(["br", "hr"]);
const DROP_WITH_CONTENT = new Set(["script", "style", "iframe", "object", "noscript", "template"]);
const NAMED = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };

const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity) => {
  if (entity[0] === "#") {
    const code = entity[1].toLowerCase() === "x" ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "";
  }
  return NAMED[entity.toLowerCase()] ?? match;
});

// Characters XML 1.0 forbids are removed.
const escapeXml = text => String(text)
  .replace(/[^\t\n\r -퟿-�\u{10000}-\u{10ffff}]/gu, "")
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const toXhtml = html => {
  const out = [];
  const stack = [];
  let dropping = null;
  const tokens = String(html || "").split(/(<!--[\s\S]*?-->|<\/?[a-zA-Z][^>]*>)/);
  for (const token of tokens) {
    if (!token) continue;
    if (token.startsWith("<!--")) continue;
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)/.exec(token);
    if (!tag) {
      if (!dropping) out.push(escapeXml(decode(token)));
      continue;
    }
    const closing = tag[1] === "/";
    const name = tag[2].toLowerCase();
    if (dropping) {
      if (closing && name === dropping) dropping = null;
      continue;
    }
    if (DROP_WITH_CONTENT.has(name)) {
      if (!closing && !token.endsWith("/>")) dropping = name;
      continue;
    }
    const mapped = name === "div" ? "p" : name;
    if (!ALLOWED.has(mapped)) continue;
    if (VOID.has(mapped)) { if (!closing) out.push(`<${mapped}/>`); continue; }
    if (!closing) {
      out.push(`<${mapped}>`);
      stack.push(mapped);
    } else if (stack.includes(mapped)) {
      while (stack.length) {
        const open = stack.pop();
        out.push(`</${open}>`);
        if (open === mapped) break;
      }
    }
  }
  while (stack.length) out.push(`</${stack.pop()}>`);
  return out.join("");
};

module.exports = { toXhtml, escapeXml, decode };
