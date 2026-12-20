/**
 * Minimal strict YAML subset parser (D-023): block mappings, block sequences,
 * plain/quoted scalars, comments. Rejects tabs, duplicate keys, inconsistent
 * indentation, flow collections and anchors — enough to validate render.yaml
 * structurally instead of substring matching, with zero new dependencies.
 */
export function parseYamlLite(text) {
  const rawLines = text.split(/\r?\n/);
  const lines = [];
  rawLines.forEach((raw, i) => {
    if (raw.includes("\t")) throw new Error(`yaml: tab indentation at line ${i + 1}`);
    const stripped = stripComment(raw);
    if (stripped.trim() === "") return;
    const indent = stripped.length - stripped.trimStart().length;
    lines.push({ indent, content: stripped.trim(), line: i + 1 });
  });
  let pos = 0;

  function stripComment(raw) {
    let inSingle = false;
    let inDouble = false;
    for (let i = 0; i < raw.length; i += 1) {
      const c = raw[i];
      if (c === "'" && !inDouble) inSingle = !inSingle;
      else if (c === '"' && !inSingle) inDouble = !inDouble;
      else if (c === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(raw[i - 1]))) {
        return raw.slice(0, i).replace(/\s+$/, "");
      }
    }
    return raw.replace(/\s+$/, "");
  }

  function scalar(value, line) {
    const v = value.trim();
    if (v === "" || v === "~" || v === "null") return null;
    if (/^[[{&*!|>]/.test(v)) throw new Error(`yaml: unsupported construct at line ${line}: ${v}`);
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
      try {
        return JSON.parse(v);
      } catch {
        throw new Error(`yaml: invalid double-quoted scalar at line ${line}`);
      }
    }
    if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) {
      return v.slice(1, -1).replace(/''/g, "'");
    }
    if (v === "true") return true;
    if (v === "false") return false;
    if (/^-?\d+$/.test(v)) return Number(v);
    return v;
  }

  function parseBlock(indent) {
    if (pos >= lines.length) return null;
    if (lines[pos].indent < indent) return null;
    if (lines[pos].indent > indent) {
      throw new Error(`yaml: unexpected indentation at line ${lines[pos].line}`);
    }
    return lines[pos].content.startsWith("- ") || lines[pos].content === "-"
      ? parseSequence(indent)
      : parseMapping(indent);
  }

  function parseMapping(indent) {
    const out = {};
    while (pos < lines.length && lines[pos].indent === indent) {
      const { content, line } = lines[pos];
      if (content.startsWith("- ")) break;
      const m = /^([^:\s][^:]*):(?:\s+(.*))?$/.exec(content);
      if (!m) throw new Error(`yaml: expected "key: value" at line ${line}: ${content}`);
      const key = m[1].trim();
      if (Object.prototype.hasOwnProperty.call(out, key)) {
        throw new Error(`yaml: duplicate key "${key}" at line ${line}`);
      }
      pos += 1;
      if (m[2] !== undefined && m[2] !== "") {
        out[key] = scalar(m[2], line);
      } else if (pos < lines.length && lines[pos].indent > indent) {
        out[key] = parseBlock(lines[pos].indent);
      } else if (
        pos < lines.length &&
        lines[pos].indent === indent &&
        lines[pos].content.startsWith("- ")
      ) {
        // YAML allows sequence at same indent as its parent key.
        out[key] = parseSequence(indent);
      } else {
        out[key] = null;
      }
    }
    return out;
  }

  function parseSequence(indent) {
    const out = [];
    while (
      pos < lines.length &&
      lines[pos].indent === indent &&
      (lines[pos].content.startsWith("- ") || lines[pos].content === "-")
    ) {
      const { content, line } = lines[pos];
      const rest = content === "-" ? "" : content.slice(2);
      if (rest === "") {
        pos += 1;
        out.push(
          pos < lines.length && lines[pos].indent > indent ? parseBlock(lines[pos].indent) : null,
        );
      } else if (/^[^:\s][^:]*:(\s+.*)?$/.test(rest)) {
        // Inline first mapping entry: rewrite as a virtual line at indent+2.
        lines[pos] = { indent: indent + 2, content: rest, line };
        out.push(parseMapping(indent + 2));
      } else {
        pos += 1;
        out.push(scalar(rest, line));
      }
    }
    return out;
  }

  const result = parseBlock(lines[0]?.indent ?? 0);
  if (pos < lines.length) {
    throw new Error(`yaml: trailing unparsed content at line ${lines[pos].line}`);
  }
  return result;
}
