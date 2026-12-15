// #1091: browser translation replaces React's text nodes with <font> wrappers (and copies inline elements that sit
// in a translated sentence). React then updates or inserts next to nodes that are no longer there, so the screen
// goes stale or the error page appears. This rule flags the JSX shapes that expose that.
import ts from 'typescript'

const TEXT = ts.TypeFlags.StringLike | ts.TypeFlags.NumberLike | ts.TypeFlags.BigIntLike
const ABSENT = ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.BooleanLike | ts.TypeFlags.Void
const UNKNOWN = ts.TypeFlags.Any | ts.TypeFlags.Unknown

export default {
  meta: {
    type: 'problem',
    docs: { description: 'disallow JSX text that browser translation can freeze or break' },
    schema: [],
    messages: {
      split: 'This text renders as several text nodes. Use one string child (a template literal) or wrap each part in its own element.',
      conditional: 'Content that appears, disappears or is replaced sits beside bare text. Wrap the text in a <span>.',
      copied: 'A changing value in an inline element sits beside bare text; translation can leave a frozen copy. Give the label and the value their own elements with no bare text beside them.',
    },
  },
  create(context) {
    const services = context.sourceCode.parserServices
    const checker = services.program.getTypeChecker()

    function kindsOfType(type, kinds) {
      if (type.isUnion()) {
        type.types.forEach((part) => kindsOfType(part, kinds))
        return kinds
      }
      if (type.flags & UNKNOWN) kinds.add('text').add('node').add('unknown')
      else if (type.isStringLiteral() && type.value === '') kinds.add('absent')
      else if (type.flags & TEXT) kinds.add('text')
      else if (type.flags & ABSENT) kinds.add('absent')
      else kinds.add('node')
      return kinds
    }

    /** What one JSX child can put in the DOM. */
    function describe(child) {
      if (child.type === 'JSXText') {
        // Whitespace on its own is left alone by translators.
        return child.value.trim() ? { text: true, fixed: true } : null
      }
      if (child.type === 'JSXElement' || child.type === 'JSXFragment') return { element: child }
      const expression = child.expression
      if (!expression || expression.type === 'JSXEmptyExpression') return null
      if (expression.type === 'Literal') {
        return String(expression.value).trim() === '' ? null : { text: true, fixed: true }
      }
      const kinds = kindsOfType(checker.getTypeAtLocation(services.esTreeNodeToTSNodeMap.get(expression)), new Set())
      return {
        // A ReactNode or `x && <El />` is content that changes, not text.
        text: kinds.has('text') && (!kinds.has('node') || kinds.has('unknown')),
        changes: kinds.has('node') || kinds.has('absent'),
      }
    }

    /** An element whose own content includes a value computed at run time. */
    function holdsValue(element) {
      return element.children.some((child) => {
        if (child.type === 'JSXElement' || child.type === 'JSXFragment') return holdsValue(child)
        const described = describe(child)
        return Boolean(described?.text && !described.fixed)
      })
    }

    const INLINE = new Set(['a', 'abbr', 'b', 'bdi', 'cite', 'code', 'em', 'i', 'kbd', 'mark', 'q', 's', 'small', 'span', 'strong', 'sub', 'sup', 'time', 'u'])
    const isInline = (element) =>
      element.type === 'JSXElement' &&
      element.openingElement.name.type === 'JSXIdentifier' &&
      INLINE.has(element.openingElement.name.name)

    function check(node) {
      const children = node.children.map(describe).filter(Boolean)
      if (children.length < 2) return

      const texts = children.filter((child) => child.text)
      if (texts.length === 0) return
      const words = node.children.some((child) => child.type === 'JSXText' && /\p{L}/u.test(child.value))

      if (texts.length > 1 && texts.some((child) => !child.fixed)) context.report({ node, messageId: 'split' })
      else if (children.some((child) => child.changes)) context.report({ node, messageId: 'conditional' })
      else if (words && children.some((child) => child.element && isInline(child.element) && holdsValue(child.element))) {
        context.report({ node, messageId: 'copied' })
      }
    }

    return { JSXElement: check, JSXFragment: check }
  },
}
