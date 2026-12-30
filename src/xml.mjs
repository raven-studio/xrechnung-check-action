/**
 * Zero-dependency XML helpers for EN 16931 (UBL 2.1 & UN/CEFACT CII) invoices.
 */

const XPATH_NAMESPACE_PREFIXES = {
  "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2": "ubl",
  "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2": "cn",
  "urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2": "cac",
  "urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2": "cbc",
  "urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2": "ext",
  "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100": "rsm",
  "urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100": "ram",
  "urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100": "udt",
  "urn:un:unece:uncefact:data:standard:QualifiedDataType:100": "qdt",
};

/**
 * Converts verbose KoSIT/Saxon Clark-notation or EQName XPaths into compact prefixed XPaths.
 */
export function formatReadableXPath(raw) {
  if (!raw || typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const formatToken = (uri, localName) => {
    const cleaned = uri.trim();
    if (!cleaned) return localName;
    const prefix = XPATH_NAMESPACE_PREFIXES[cleaned];
    return prefix ? `${prefix}:${localName}` : localName;
  };

  return trimmed
    .replace(/Q\{([^}]*)\}([A-Za-z_][\w.-]*)/g, (_, uri, local) =>
      formatToken(uri, local),
    )
    .replace(
      /(^|[/\s@([])\{([^}]*[:/][^}]*)\}([A-Za-z_][\w.-]*)/g,
      (_, lead, uri, local) => `${lead}${formatToken(uri, local)}`,
    );
}

/**
 * Decodes basic XML entities.
 */
export function decodeXmlEntities(text) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&amp;/g, "&");
}

/**
 * Removes XML comments and processing instructions while preserving element structure.
 */
export function stripXmlBoilerplate(xml) {
  return xml
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "");
}

/**
 * Parses an XML string into a lightweight DOM tree and checks basic well-formedness.
 * Returns { ok: true, root } or { ok: false, error }.
 */
export function parseXmlTree(rawXml) {
  if (typeof rawXml !== "string" || !rawXml.trim()) {
    return { ok: false, error: "Empty input" };
  }

  const cleaned = stripXmlBoilerplate(rawXml).trim();
  if (!cleaned.startsWith("<")) {
    return { ok: false, error: "Content does not start with an XML element" };
  }

  const tokenRegex = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^<>]*?)?)(\/?)>|([^<]+)/g;
  const stack = [];
  let root = null;
  let lastIndex = 0;

  while (lastIndex < cleaned.length) {
    tokenRegex.lastIndex = lastIndex;
    const match = tokenRegex.exec(cleaned);
    if (!match || match.index !== lastIndex) {
      const snippet = cleaned.slice(lastIndex, lastIndex + 40).replace(/\s+/g, " ");
      return { ok: false, error: `Malformed XML syntax near "${snippet}"` };
    }
    lastIndex = tokenRegex.lastIndex;

    const [, cdata, closingSlash, fullName, attrChunk, selfClosingSlash, textChunk] = match;

    if (cdata !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += cdata;
      }
      continue;
    }

    if (textChunk !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].text += decodeXmlEntities(textChunk);
      } else if (textChunk.trim()) {
        return { ok: false, error: `Unexpected character data outside root element` };
      }
      continue;
    }

    const colonIdx = fullName.indexOf(":");
    const localName = colonIdx >= 0 ? fullName.slice(colonIdx + 1) : fullName;

    if (closingSlash) {
      if (stack.length === 0) {
        return { ok: false, error: `Unexpected closing tag </${fullName}>` };
      }
      const open = stack.pop();
      if (open.name !== fullName) {
        return {
          ok: false,
          error: `Mismatched closing tag </${fullName}>; expected </${open.name}>`,
        };
      }
      continue;
    }

    const attrs = parseAttributes(attrChunk || "");
    if (!attrs.ok) {
      return { ok: false, error: `Invalid attributes on <${fullName}>: ${attrs.error}` };
    }

    const node = {
      name: fullName,
      localName,
      attrs: attrs.values,
      text: "",
      children: [],
    };

    if (stack.length === 0) {
      if (root) {
        return { ok: false, error: `Multiple root elements found (<${root.name}> and <${fullName}>)` };
      }
      root = node;
    } else {
      stack[stack.length - 1].children.push(node);
    }

    if (!selfClosingSlash) {
      stack.push(node);
    }
  }

  if (stack.length > 0) {
    const unclosed = stack[stack.length - 1];
    return { ok: false, error: `Unclosed XML element <${unclosed.name}>` };
  }

  if (!root) {
    return { ok: false, error: "No root XML element found" };
  }

  return { ok: true, root };
}

function parseAttributes(raw) {
  const values = {};
  const trimmed = raw.trim();
  if (!trimmed) return { ok: true, values };

  const attrRegex = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let pos = 0;
  while (pos < trimmed.length) {
    while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos += 1;
    if (pos >= trimmed.length) break;

    attrRegex.lastIndex = pos;
    const m = attrRegex.exec(trimmed);
    if (!m || m.index !== pos) {
      return { ok: false, error: `Unexpected token near "${trimmed.slice(pos, pos + 24)}"` };
    }
    const key = m[1];
    const val = decodeXmlEntities(m[2] ?? m[3] ?? "");
    values[key] = val;
    pos = attrRegex.lastIndex;
  }
  return { ok: true, values };
}

/**
 * Finds all direct or nested nodes matching a slash-separated localName path from `node`.
 */
export function findByPath(node, pathSegments) {
  if (!node) return [];
  let current = [node];
  for (const seg of pathSegments) {
    const next = [];
    for (const item of current) {
      for (const child of item.children) {
        if (child.localName === seg) {
          next.push(child);
        }
      }
    }
    current = next;
    if (current.length === 0) break;
  }
  return current;
}

/**
 * Finds the first descendant node matching `localName` (BFS).
 */
export function findFirstDescendant(node, localName) {
  if (!node) return null;
  const queue = [...node.children];
  while (queue.length > 0) {
    const item = queue.shift();
    if (item.localName === localName) return item;
    for (const child of item.children) {
      queue.push(child);
    }
  }
  return null;
}

/**
 * Finds all descendant nodes matching `localName`.
 */
export function findAllDescendants(node, localName) {
  if (!node) return [];
  const results = [];
  const queue = [...node.children];
  while (queue.length > 0) {
    const item = queue.shift();
    if (item.localName === localName) results.push(item);
    for (const child of item.children) {
      queue.push(child);
    }
  }
  return results;
}

/**
 * Returns trimmed text content of the first node matching pathSegments, or undefined.
 */
export function getPathText(node, pathSegments) {
  const matches = findByPath(node, pathSegments);
  if (matches.length === 0) return undefined;
  const val = matches[0].text.trim();
  return val || undefined;
}
