/**
 * A tiny HTML parser — enough for the rules, small enough to ship.
 *
 * Why hand-rolled instead of `parse5` / `node-html-parser`:
 *
 * - The Rust engine leans on `scraper` (html5ever) + a full CSS selector
 *   engine, but the rules only ever use **tag-name selectors**:
 *   `title`, `meta`, `link`, `img`, `p`, `script`, `body`, `html`,
 *   `h1`..`h6`, and the comma-lists `h1, h2, h3` /
 *   `h1, h2, h3, h4, h5, h6`. No class / id / attribute / descendant
 *   combinators are used anywhere.
 * - So the only thing we need is: *find elements by tag name*, *read their
 *   attributes*, and *read their text*. A ~200 line tokenizer does that.
 * - Zero runtime dependencies keeps the package installable in CI, in a
 *   worker and wherever an agent happens to run it.
 *
 * The semantics we deliberately copy from html5ever (because the Rust
 * engine has them and the two SDKs are reconciled against each other):
 *
 * - `<script>` / `<style>` contents are **text**, not markup, so the
 *   tokenizer never looks for tags inside them.
 * - Text nodes are collected **including** the ones inside `<script>` —
 *   html5ever's `Element::text()` walks every descendant text node, so
 *   `body.text()` includes inline JavaScript. (The Rust code documents
 *   this as "scripts and styles stripped"; it is not, and the two SDKs
 *   must agree on the *behaviour*, not the comment.)
 * - Void elements never have children.
 * - An unclosed `<p>`/`<li>` etc. does not swallow the rest of the
 *   document — we simply track a stack and close on mismatched end tags.
 * - `<template>` content is part of the tree (html5ever keeps it).
 */

/** Elements that never have children. */
const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/**
 * Elements whose content is raw text, not markup.
 *
 * The difference between "raw text" and "RCDATA" is entity decoding:
 * html5ever decodes character references in RCDATA (`<title>`,
 * `<textarea>`) but leaves them alone in raw text (`<script>`, `<style>`).
 */
const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

/** The subset whose content is *raw* — character references are not decoded. */
const RAW_TEXT_NO_ENTITIES = new Set(['script', 'style']);

/**
 * Elements that belong in `<head>`.
 *
 * html5ever keeps these in the head section; anything else starts the body
 * section. This is what decides where a stray `<p>` ends up.
 */
const HEAD_ONLY_ELEMENTS = new Set([
  'base',
  'basefont',
  'bgsound',
  'link',
  'meta',
  'noframes',
  'script',
  'style',
  'template',
  'title',
]);

/**
 * Elements that implicitly close a still-open element of the same kind.
 *
 * html5ever implements the full "in body" insertion mode; these are the
 * cases that show up in real pages and that would otherwise change the
 * tree shape.
 */
const AUTO_CLOSE: Record<string, ReadonlySet<string>> = {
  // A heading element closes an open heading element and an open
  // paragraph: `<h1>a<h2>b` makes two siblings, and so does `<p>x<h1>y`.
  h1: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  h2: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  h3: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  h4: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  h5: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  h6: new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p']),
  li: new Set(['li']),
  dt: new Set(['dt', 'dd']),
  dd: new Set(['dt', 'dd']),
  p: new Set(['p']),
  option: new Set(['option']),
  optgroup: new Set(['option', 'optgroup']),
  thead: new Set(['tbody', 'tfoot', 'thead']),
  tbody: new Set(['tbody', 'tfoot', 'thead']),
  tfoot: new Set(['tbody', 'tfoot', 'thead']),
  tr: new Set(['tr', 'tbody', 'tfoot', 'thead']),
  td: new Set(['td', 'th', 'tr', 'tbody', 'tfoot', 'thead']),
  th: new Set(['td', 'th', 'tr', 'tbody', 'tfoot', 'thead']),
};

/** A parsed element node. */
export interface Element {
  /** Lowercased tag name. */
  readonly tag: string;
  /** Attributes in document order, names lowercased, values as written. */
  readonly attrs: Map<string, string>;
  /** Child elements. */
  readonly children: Element[];
  /** Concatenated text of this element and all its descendants. */
  text: string;
  /** The element's own opening tag, with attributes — mirrors Rust's `outer_html`. */
  openTag: string;
  /**
   * The element's parent, or `null` for the root.
   *
   * The pointer is what makes `siblings` answerable: "the nodes that share
   * my parent" is not something you can derive from a child list alone,
   * because a child list does not say who *else* is in the same list.
   */
  readonly parent: Element | null;
  /**
   * The element's siblings — the nodes that share its parent.
   *
   * The list **includes** the element itself. That is what a reader of the
   * name expects: "my siblings" is the set of nodes in my parent's child
   * list, and I am in it. The walk that looks for the paragraph after a
   * heading skips the heading by position, not by identity.
   *
   * The root has no parent and therefore no siblings — the list is empty.
   */
  readonly siblings: readonly Element[];
}

/**
 * Refresh the sibling list of every element in the tree.
 *
 * The sibling list is **not** a snapshot taken at parse time: a parent's
 * `children` array grows as the parser walks the document, so the sibling
 * list has to be recomputed whenever the child list changes. Rather than
 * patch every push site, the sibling list is rebuilt for the whole tree
 * once the tree is complete.
 *
 * The walk goes through `children` rather than the flat element list,
 * because a parent's child list also holds the **text nodes** between its
 * elements — and the answer-first walk has to see those to know it is
 * stepping over whitespace rather than over content.
 */
function linkSiblings(el: Element): void {
  const children = el.children;
  for (const child of children) {
    (child as { siblings: readonly Element[] }).siblings = children;
    linkSiblings(child);
  }
}

/** A lightweight parsed document. */
export interface ParsedDocument {
  /** The root element (`html`), or a synthetic wrapper when the input has none. */
  readonly root: Element;
  /** Every element in document order. */
  readonly elements: Element[];
}

interface OpenElement {
  el: Element;
  parent: OpenElement | null;
}

/** Decode the HTML entities html5ever decodes in text and attribute values. */
const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  eacute: 'é',
  egrave: 'è',
  agrave: 'à',
  ccedil: 'ç',
  uuml: 'ü',
  ouml: 'ö',
  auml: 'ä',
  szlig: 'ß',
  euro: '€',
  pound: '£',
  yen: '¥',
  deg: '°',
  middot: '·',
  bull: '•',
  times: '×',
  laquo: '«',
  raquo: '»',
  trade: '™',
};

/** Decode HTML character references. Unknown references are left alone. */
export function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (match, body: string) => {
    if (body.startsWith('#')) {
      const isHex = body[1] === 'x' || body[1] === 'X';
      const code = Number.parseInt(isHex ? body.slice(2) : body.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named ?? match;
  });
}

/** Escape an attribute value the way Rust's `outer_html` does (`"` → `&quot;`). */
function escapeAttrValue(value: string): string {
  return value.replace(/"/g, '&quot;');
}

/** Create an element with the given tag name and attributes. */
function makeElement(
  tag: string,
  attrs: Map<string, string>,
  parent: Element | null = null,
): Element {
  const el: Element = {
    tag,
    attrs,
    children: [],
    text: '',
    openTag: buildOpenTag(tag, attrs),
    parent,
    siblings: [],
  };
  return el;
}

/** Build the opening tag of an element from its name and attributes. */
function buildOpenTag(tag: string, attrs: Map<string, string>): string {
  let openTag = `<${tag}`;
  for (const [name, value] of attrs) {
    openTag += ` ${name}="${escapeAttrValue(value)}"`;
  }
  openTag += '>';
  return openTag;
}

/**
 * Parse an HTML document.
 *
 * This is not a spec-complete HTML5 parser. It is a tag-name-level parser
 * that produces the same *shape* of tree as html5ever for the cases the
 * rules care about, and it never throws.
 */
export function parseHtml(source: string): ParsedDocument {
  const elements: Element[] = [];
  const root = makeElement('#root', new Map());
  elements.push(root);

  // --- Implied elements ---------------------------------------------------
  //
  // html5ever always materialises `<html>`, `<head>` and `<body>`, even when
  // the source omits them, and CSS selectors match them. The rules read the
  // visible text out of `<body>` (falling back to `<html>`), so "the source
  // had no `<body>` tag" and "there is an implied `<body>`" must not be two
  // different things — that difference is exactly where the two engines
  // would drift apart.
  //
  // The rule html5ever follows: content that appears before any body-level
  // element lands in `<head>`; everything from the first body-level element
  // onwards lands in `<body>`.
  const html = makeElement('html', new Map());
  const head = makeElement('head', new Map());
  const body = makeElement('body', new Map());
  root.children.push(html);
  html.children.push(head, body);
  elements.push(html, head, body);

  // The stack of open elements. The bottom entry is the `<html>` element,
  // because everything in a document lives inside it.
  let stack: OpenElement[] = [{ el: html, parent: null }];
  let i = 0;
  const len = source.length;

  const current = (): Element => {
    const top = stack[stack.length - 1]!;
    return top.el === html ? contentTarget() : top.el;
  };

  // Has the source already opened `<head>` / `<body>` itself?
  let sawHead = false;
  let sawBody = false;
  // Are we still in "head content"? Flips at the first body-level element.
  let inHead = true;

  /**
   * Where does the next piece of content go?
   *
   * Mirrors html5ever's insertion modes closely enough for the rules:
   * head-only content lands in `<head>`, body content in `<body>`.
   */
  const contentTarget = (): Element => (sawBody ? body : inHead ? head : body);

  /** Mark the document as having entered body content. */
  const leaveHead = (): void => {
    if (!sawBody) {
      sawBody = true;
      inHead = false;
    }
  };

  while (i < len) {
    const lt = source.indexOf('<', i);
    if (lt === -1) {
      appendText(current(), source.slice(i));
      break;
    }
    if (lt > i) {
      appendText(current(), source.slice(i, lt));
    }

    // Comments, doctype, CDATA.
    if (source.startsWith('<!--', lt)) {
      const end = source.indexOf('-->', lt + 4);
      i = end === -1 ? len : end + 3;
      continue;
    }
    if (source.startsWith('<!', lt) || source.startsWith('<?', lt)) {
      const end = source.indexOf('>', lt);
      i = end === -1 ? len : end + 1;
      continue;
    }

    // End tag.
    if (source.startsWith('</', lt)) {
      const end = source.indexOf('>', lt);
      const raw = source.slice(lt + 2, end === -1 ? len : end);
      const tag = raw.trim().toLowerCase().split(/[\s/]/)[0] ?? '';
      i = end === -1 ? len : end + 1;
      if (tag === 'html' || tag === 'head' || tag === 'body') {
        // A structural end tag closes the implied element too.
        if (tag === 'body') leaveHead();
        continue;
      }
      closeElement(stack, tag);
      continue;
    }

    // Start tag.
    const tagEnd = findTagEnd(source, lt);
    const raw = source.slice(lt + 1, tagEnd);
    const selfClosing = raw.trimEnd().endsWith('/');
    const tagBody = selfClosing ? raw.trimEnd().slice(0, -1) : raw;
    const { tag, attrs } = parseTag(tagBody);
    i = tagEnd + 1;

    if (!tag) continue;

    // The structural elements are handled separately: the source may declare
    // them, and their content still has to land in the right place.
    if (tag === 'html') {
      // The source's `<html>` attributes belong to the implied element —
      // html5ever merges them in, and `<html lang="en">` is the only place
      // a document states its language.
      //
      // The opening tag is rebuilt too: it mirrors the Rust engine's
      // `outer_html`, which reconstructs the tag from the attributes the
      // element actually carries.
      for (const [name, value] of attrs) {
        if (!html.attrs.has(name)) html.attrs.set(name, value);
      }
      html.openTag = buildOpenTag('html', html.attrs);
      continue;
    }
    if (tag === 'head') {
      // A `<head>` after the body has started is ignored, exactly as
      // html5ever ignores it: content must not flow back into the head.
      sawHead = true;
      continue;
    }
    if (tag === 'body') {
      sawBody = true;
      inHead = false;
      continue;
    }

    // Body-level content ends the head section.
    //
    // html5ever does more than flip a flag: it pops the open elements back
    // to the `<body>` level and reprocesses the token in "in body" mode. An
    // element that was open inside the head — a `<template>`, typically —
    // is popped along the way, so its contents end up in the body.
    if (!HEAD_ONLY_ELEMENTS.has(tag)) {
      leaveHead();
    }

    autoClose(stack, tag);
    // A top-level element goes into the head or the body, depending on
    // where we are in the document; a nested one goes into its parent.
    const stackTop = stack[stack.length - 1]!;
    const parent: OpenElement =
      stackTop.el === html ? { el: contentTarget(), parent: null } : stackTop;
    const el = makeElement(tag, attrs, parent.el);
    parent.el.children.push(el);
    elements.push(el);

    if (!selfClosing && !VOID_ELEMENTS.has(tag)) {
      stack.push({ el, parent });
      if (RAW_TEXT_ELEMENTS.has(tag)) {
        // Raw-text elements: everything up to the matching end tag is text.
        const closeIdx = findRawTextEnd(source, i, tag);
        const rawText = source.slice(i, closeIdx.contentEnd);
        if (rawText) {
          el.children.push(
            textNode(
              RAW_TEXT_NO_ENTITIES.has(tag) ? rawText : decodeEntities(rawText),
              el,
            ),
          );
        }
        i = closeIdx.next;
        // Close the element itself.
        stack.pop();
      }
    }
  }

  // Freeze the text of every element: its own text nodes plus descendants'.
  assignText(root);
  for (const el of elements) {
    if (el !== root) assignText(el);
  }

  // Link the sibling lists. The tree is complete by now, so a parent's
  // child list is final when its children are visited.
  linkSiblings(root);

  return { root, elements };
}

/** A pseudo-element that only carries text. */
function textNode(text: string, parent: Element | null = null): Element {
  return {
    tag: '#text',
    attrs: new Map(),
    children: [],
    text,
    openTag: '',
    parent,
    siblings: [],
  };
}

/** Append a decoded text run to the current element. */
function appendText(el: Element, raw: string): void {
  if (!raw) return;
  el.children.push(textNode(decodeEntities(raw), el));
}

/**
 * Find the index of the `>` that closes a start tag, skipping `>` inside
 * quoted attribute values.
 */
function findTagEnd(source: string, start: number): number {
  let quote: string | null = null;
  for (let i = start + 1; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') return i;
  }
  return source.length;
}

/** Find where a raw-text element's content ends. */
function findRawTextEnd(
  source: string,
  from: number,
  tag: string,
): { contentEnd: number; next: number } {
  const needle = `</${tag}`;
  let idx = from;
  while (idx < source.length) {
    const found = source.toLowerCase().indexOf(needle, idx);
    if (found === -1) return { contentEnd: source.length, next: source.length };
    const after = source[found + needle.length];
    if (after === undefined || after === '>' || after === '/' || /\s/.test(after)) {
      const gt = source.indexOf('>', found);
      return {
        contentEnd: found,
        next: gt === -1 ? source.length : gt + 1,
      };
    }
    idx = found + needle.length;
  }
  return { contentEnd: source.length, next: source.length };
}

/** Parse a start tag's name and attributes. */
function parseTag(body: string): { tag: string; attrs: Map<string, string> } {
  const trimmed = body.trim();
  const match = /^([a-zA-Z][a-zA-Z0-9:-]*)/.exec(trimmed);
  const tag = match ? match[1]!.toLowerCase() : '';
  const attrs = new Map<string, string>();
  if (!match) return { tag, attrs };

  const rest = trimmed.slice(match[1]!.length);
  const attrRe = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'`=<>]+)))?/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(rest)) !== null) {
    const name = m[1]!.toLowerCase();
    const rawValue = m[2] ?? m[3] ?? m[4] ?? '';
    if (!attrs.has(name)) {
      attrs.set(name, decodeEntities(rawValue));
    }
  }
  return { tag, attrs };
}

/**
 * The "special" elements of the HTML5 spec.
 *
 * They matter for end-tag handling: when an end tag does not match and the
 * walk down the stack reaches a special element, html5ever ignores the
 * token instead of closing anything. That is why `</span>` in the middle of
 * a heading leaves the heading open.
 */
const SPECIAL_ELEMENTS = new Set([
  'address', 'applet', 'area', 'article', 'aside', 'base', 'basefont',
  'bgsound', 'blockquote', 'body', 'br', 'button', 'caption', 'center',
  'col', 'colgroup', 'dd', 'details', 'dir', 'div', 'dl', 'dt', 'embed',
  'fieldset', 'figcaption', 'figure', 'footer', 'form', 'frame', 'frameset',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'head', 'header', 'hgroup', 'hr',
  'html', 'iframe', 'img', 'input', 'keygen', 'li', 'link', 'listing',
  'main', 'marquee', 'menu', 'meta', 'nav', 'noembed', 'noframes',
  'noscript', 'object', 'ol', 'p', 'param', 'plaintext', 'pre', 'script',
  'section', 'select', 'source', 'style', 'summary', 'table', 'tbody',
  'td', 'template', 'textarea', 'tfoot', 'th', 'thead', 'title', 'tr',
  'track', 'ul', 'wbr', 'xmp',
]);

/**
 * Close the innermost open element with the given tag name.
 *
 * This follows html5ever's "in body" end-tag algorithm: walk down the stack
 * of open elements; if the tag matches, close it (and everything above
 * it); if the walk reaches a *special* element that does not match, the
 * end tag is ignored entirely.
 */
function closeElement(stack: OpenElement[], tag: string): void {
  if (!tag) return;
  for (let i = stack.length - 1; i > 0; i--) {
    const open = stack[i]!.el.tag;
    if (open === tag) {
      stack.length = i;
      return;
    }
    if (SPECIAL_ELEMENTS.has(open) && !DEDICATED_END_TAGS.has(open)) {
      // html5ever walks down the stack of open elements for an end tag it
      // has no special handling for; reaching a *special* element that is
      // not the target makes it ignore the token instead of closing
      // anything.
      return;
    }
  }
  // No matching open element — html5ever ignores the stray end tag.
}

/**
 * The elements whose end tag html5ever handles with a dedicated rule.
 *
 * For these, the "walk down until a special element stops you" rule does
 * not apply — the dedicated rule decides what happens instead.
 */
const DEDICATED_END_TAGS = new Set([
  'body', 'html', 'p', 'li', 'dd', 'dt',
  'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup',
  'caption', 'rt', 'rp', 'button', 'form', 'frameset', 'head',
]);

/** Apply the implicit-close rules before opening a new element. */
function autoClose(stack: OpenElement[], tag: string): void {
  const closes = AUTO_CLOSE[tag];
  if (!closes) return;
  for (let i = stack.length - 1; i > 0; i--) {
    const open = stack[i]!.el.tag;
    if (closes.has(open)) {
      stack.length = i;
      return;
    }
    // Only auto-close if the open element is a peer, not an ancestor of a
    // different kind (e.g. `<ul><li><p>` must not close the `<li>`).
    if (open === 'body' || open === 'html' || open === '#root') return;
  }
}

/**
 * Compute `text` for an element.
 *
 * html5ever's `text()` iterator yields **every descendant text node** in
 * document order; the Rust code then joins them with a single space. So the
 * join happens *between text nodes*, not between elements — which is why
 * `<h1>a<span></span>c</h1>` yields `"a c"` and not `"ac"`.
 *
 * We therefore collect the flat list of text nodes and join it with `" "`.
 */
function assignText(el: Element): string {
  const nodes: string[] = [];
  collectTextNodes(el, nodes);
  const joined = nodes.join(' ');
  el.text = joined;
  return joined;
}

/** Collect every descendant text node of `el`, in document order. */
function collectTextNodes(el: Element, out: string[]): void {
  for (const child of el.children) {
    if (child.tag === '#text') {
      out.push(child.text);
    } else {
      collectTextNodes(child, out);
    }
  }
}

/**
 * Find every element whose tag name is in `tags`, in document order.
 *
 * This is the TS counterpart of `Doc::select` with a tag-only selector.
 */
export function selectByTag(
  elements: readonly Element[],
  tags: string | string[],
): Element[] {
  const wanted = new Set(Array.isArray(tags) ? tags : [tags]);
  return elements.filter((el) => wanted.has(el.tag));
}

/**
 * The text of an element as `Doc::select` returns it: html5ever joins the
 * text nodes with a single space and trims the result.
 */
export function elementText(el: Element): string {
  return el.text.trim();
}
