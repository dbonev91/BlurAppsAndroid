// Escaping helpers for the generated files.

// Text inside an XML element or attribute.
export function xml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// Text inside an Android string resource (XML-escaped, plus Android's own escapes).
export function androidString(s) {
  return xml(String(s).replace(/\\/g, '\\\\')).replace(/@/g, '\\@').replace(/\?/g, '\\?')
    .replace(/&apos;/g, "\\'").replace(/&quot;/g, '\\"');
}

// A value inside a Groovy single-quoted string.
export function groovy(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$');
}

// Text inside HTML.
export function html(s) {
  return xml(s);
}
