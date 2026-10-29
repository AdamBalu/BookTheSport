import { SaxesParser, SaxesTagNS } from 'saxes'

/**
 * SVG logos are parsed as XML and rebuilt from an allowlist before librsvg ever sees them (design §3, ADR-0025 draft):
 * only shapes, paths, groups, gradients, clip paths, masks, `<use>` and a strict CSS subset are kept. The renderer gets
 * the rebuilt markup, never the upload, so whatever the parser decoded (entities, encodings, PIs) cannot reach it.
 *
 * Refused outright: a DTD (entities), any raster or nested document (`image`, `feImage`, `foreignObject`), filter
 * primitives, patterns, markers, text (librsvg would render it with whatever fonts the server has: convert text to
 * outlines), animation, links, and every reference that is not `#id` in this document.
 */

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
/** Foreign elements are dropped with their subtree (editor metadata: Inkscape, Illustrator, RDF), except these. */
const XINCLUDE_NS = 'http://www.w3.org/2001/XInclude'
const REFUSED_NAMESPACES = new Set([XINCLUDE_NS, 'http://www.w3.org/1999/xhtml'])

/** Bounds on the rebuilt document; together with the render timeout they bound librsvg's CPU and memory. */
const MAX_ELEMENTS = 5_000
const MAX_USES = 50
const MAX_DEPTH = 32
/** Elements, counting every `<use>` instance of its target's subtree. */
const MAX_RENDERED_ELEMENTS = 10_000

const KEPT_ELEMENTS = new Set([
  'svg',
  'g',
  'defs',
  'symbol',
  'use',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'linearGradient',
  'radialGradient',
  'stop',
  'clipPath',
  'mask',
  'style',
])
/** Dropped with their content: descriptive only, or a script that could never run in a raster anyway. */
const DROPPED_ELEMENTS = new Set(['title', 'desc', 'metadata', 'script'])

const KEPT_ATTRIBUTES = new Set([
  'id',
  'class',
  'style',
  'transform',
  'd',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'fx',
  'fy',
  'fr',
  'width',
  'height',
  'points',
  'pathLength',
  'viewBox',
  'preserveAspectRatio',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-miterlimit',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-opacity',
  'opacity',
  'color',
  'display',
  'visibility',
  'overflow',
  'clip-path',
  'clip-rule',
  'clipPathUnits',
  'mask',
  'maskUnits',
  'maskContentUnits',
  'gradientUnits',
  'gradientTransform',
  'spreadMethod',
  'offset',
  'stop-color',
  'stop-opacity',
  'vector-effect',
  'shape-rendering',
])
/** Elements whose `href` is kept: a same-document reference only. */
const HREF_ELEMENTS = new Set(['use', 'linearGradient', 'radialGradient'])

/** Colour and transform functions, and `url(#id)`: anything else (`blur()`, `image()`, `var()` ...) is refused. */
const ALLOWED_FUNCTIONS = new Set([
  'url',
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'matrix',
  'translate',
  'scale',
  'rotate',
  'skewx',
  'skewy',
])
const FUNCTION_CALL = /([a-z_-][a-z0-9_-]*)\s*\(/gi
const LOCAL_URL = /url\(\s*(['"]?)#[a-z_][\w.:-]*\1\s*\)/gi
const ANY_URL = /url\(/i
const LOCAL_HREF = /^#([a-z_][\w.:-]*)$/i
/** No CSS escapes (they would hide `url(` or `@import` from these checks), no at-rules. */
const CSS_FORBIDDEN = /[\\@]/

interface SvgNode {
  name: string
  attributes: [string, string][]
  children: SvgNode[]
  /** `<style>` only. */
  text: string
  /** The `#id` a `<use>` points to. */
  useTarget?: string
}

/**
 * Why a well-formed SVG is outside the allowlist, as `details` of 400 SVG_NOT_SUPPORTED: the editor can say what to do
 * ("convert text to outlines", "upload a PNG").
 */
export const SVG_REFUSAL_REASONS = [
  'text',
  'filter',
  'image',
  'external_reference',
  'too_complex',
  'unsupported_content',
] as const

export type SvgRefusalReason = (typeof SVG_REFUSAL_REASONS)[number]

/** An SVG that parsed but is outside the allowlist or its bounds. */
export class SvgNotSupported extends Error {
  constructor(readonly reason: SvgRefusalReason) {
    super(`The SVG is not supported (${reason}).`)
  }
}

/** Not well-formed, not UTF-8, or not an SVG document at all: IMAGE_UNREADABLE. */
class SvgMalformed extends Error {}

const refuse = (reason: SvgRefusalReason): never => {
  throw new SvgNotSupported(reason)
}
const malformed = (): never => {
  throw new SvgMalformed()
}

const TEXT_ELEMENTS = new Set(['text', 'tspan', 'textPath'])
const IMAGE_ELEMENTS = new Set(['image', 'feImage', 'foreignObject'])

/** The refusal category of an element outside the allowlist. */
const reasonForElement = (name: string): SvgRefusalReason => {
  if (TEXT_ELEMENTS.has(name)) return 'text'
  if (IMAGE_ELEMENTS.has(name)) return 'image'
  if (name === 'filter' || name.startsWith('fe')) return 'filter'
  return 'unsupported_content'
}

/** A value that may be CSS or a presentation attribute: only local `url(#id)` references, only allowed functions. */
function assertSafeValue(value: string): void {
  if (CSS_FORBIDDEN.test(value)) refuse('external_reference')
  for (const [, name = ''] of value.matchAll(FUNCTION_CALL)) {
    if (!ALLOWED_FUNCTIONS.has(name.toLowerCase())) refuse('unsupported_content')
  }
  if (ANY_URL.test(value.replace(LOCAL_URL, ''))) refuse('external_reference')
}

function keptAttributes(tag: SaxesTagNS): [string, string][] {
  const kept: [string, string][] = []
  for (const attribute of Object.values(tag.attributes)) {
    const { uri, local, value } = attribute
    const isHref = local === 'href' && (uri === '' || uri === XLINK_NS)
    if (isHref) {
      if (!LOCAL_HREF.test(value.trim())) refuse('external_reference')
      if (HREF_ELEMENTS.has(tag.local)) kept.push(['href', value.trim()])
      continue
    }
    // Event handlers, namespaced editor attributes and anything unknown are dropped, never rendered.
    if (uri !== '' || !KEPT_ATTRIBUTES.has(local)) continue
    assertSafeValue(value)
    kept.push([local, value])
  }
  return kept
}

function parse(text: string): SvgNode {
  const parser = new SaxesParser({ xmlns: true })
  const stack: SvgNode[] = []
  let root: SvgNode | undefined
  /** > 0 while inside a dropped subtree. */
  let dropping = 0
  let elements = 0
  let uses = 0

  parser.on('doctype', () => refuse('external_reference')) // a DTD declares entities, external ones included
  parser.on('opentag', (tag) => {
    elements += 1
    if (elements > MAX_ELEMENTS) refuse('too_complex')
    if (stack.length + dropping >= MAX_DEPTH) refuse('too_complex')
    if (dropping > 0) {
      dropping += 1
      return
    }
    if (REFUSED_NAMESPACES.has(tag.uri)) refuse(tag.uri === XINCLUDE_NS ? 'external_reference' : 'image')
    if (tag.uri !== SVG_NS || DROPPED_ELEMENTS.has(tag.local)) {
      if (!root) malformed()
      dropping = 1
      return
    }
    if (!KEPT_ELEMENTS.has(tag.local)) refuse(reasonForElement(tag.local))
    if (!root && tag.local !== 'svg') malformed()
    const node: SvgNode = { name: tag.local, attributes: keptAttributes(tag), children: [], text: '' }
    if (tag.local === 'use') {
      uses += 1
      if (uses > MAX_USES) refuse('too_complex')
      node.useTarget = node.attributes.find(([name]) => name === 'href')?.[1].slice(1)
    }
    const parent = stack.at(-1)
    if (parent) parent.children.push(node)
    else root = node
    stack.push(node)
  })
  parser.on('closetag', () => {
    if (dropping > 0) dropping -= 1
    else stack.pop()
  })
  const onText = (data: string) => {
    const current = stack.at(-1)
    if (dropping === 0 && current?.name === 'style') current.text += data
  }
  parser.on('text', onText)
  parser.on('cdata', onText)
  parser.write(text).close()

  if (!root) return malformed()
  return root
}

/** Every `<use>` renders its target's subtree again: the targets may hold no `<use>`, and the total stays bounded. */
function assertBoundedInstancing(root: SvgNode): void {
  const byId = new Map<string, SvgNode>()
  const uses: SvgNode[] = []
  let total = 0
  const index = (node: SvgNode) => {
    total += 1
    const id = node.attributes.find(([name]) => name === 'id')?.[1]
    if (id) byId.set(id, node)
    if (node.name === 'use') uses.push(node)
    node.children.forEach(index)
  }
  index(root)
  const sizeOf = (node: SvgNode): number => {
    if (node.name === 'use') refuse('too_complex')
    return 1 + node.children.reduce((sum, child) => sum + sizeOf(child), 0)
  }
  for (const use of uses) {
    const target = use.useTarget ? byId.get(use.useTarget) : undefined
    if (target) total += sizeOf(target)
    if (total > MAX_RENDERED_ELEMENTS) refuse('too_complex')
  }
}

const escapeAttribute = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;').replace(/>/g, '&gt;')
const escapeText = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function serialise(node: SvgNode, isRoot = false): string {
  const attributes = node.attributes.map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`).join('')
  const namespace = isRoot ? ` xmlns="${SVG_NS}"` : ''
  const content =
    node.name === 'style' ? escapeText(node.text) : node.children.map((child) => serialise(child)).join('')
  return `<${node.name}${namespace}${attributes}>${content}</${node.name}>`
}

/**
 * The rebuilt, allowlisted SVG as UTF-8; null when the upload cannot be read (not well-formed XML, not UTF-8, not an
 * SVG document). Throws `SvgNotSupported` with its reason for a readable SVG outside the allowlist or its bounds.
 */
export function sanitiseSvg(bytes: Buffer): Buffer | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    const root = parse(text)
    for (const style of findStyles(root)) assertSafeValue(style.text)
    assertBoundedInstancing(root)
    return Buffer.from(serialise(root, true), 'utf8')
  } catch (err) {
    if (err instanceof SvgNotSupported) throw err
    // SvgMalformed, a parse error (saxes), or invalid UTF-8.
    return null
  }
}

function findStyles(node: SvgNode): SvgNode[] {
  return [...(node.name === 'style' ? [node] : []), ...node.children.flatMap(findStyles)]
}
