/**
 * ESLint rule "no-new-control-variant": no NEW hand-written look for the four
 * controls that have one shared style in src/styles/modalStyles.tsx.
 *
 * Every file has a ceiling per control (visual-ceilings.mjs): the hand-written
 * ones it had when the rule was added. One more fails; one fewer also fails,
 * until the ceiling is lowered to match - so the count can only go down.
 *
 * What counts as one hand-written control:
 * - mainButton: a class string with `s1-primary`; a <button>/<a>/<Link> that is
 *   always filled with amber (`bg-action`, `bg-amber-400..600`); a text size or
 *   weight added to a shared primaryButton*Style.
 * - segment:    a class string with `s1-seg-on`.
 * - textLink:   a class string with `underline` (also `hover:underline`).
 * - stepper:    a <button> showing a minus (a *Minus icon, or "−" / "-5" as
 *   text) without stepperButtonStyle or stepperLargeButtonStyle.
 *
 * It reads class names as written in the file: CSS files, class names built at
 * run time and styles passed in as props are not seen.
 */

const SHARED = {
  mainButton: {
    what: "main amber button",
    use: "primaryButtonStyle, primaryButtonStandardStyle or primaryButtonLargeStyle, without adding a text size or weight",
  },
  segment: { what: "segment (chosen option)", use: "segmentTrackStyle with segmentStyle / segmentSelectedStyle" },
  textLink: { what: "text link", use: "linkStyle (or quietLinkStyle for \"not now\")" },
  stepper: { what: "plus/minus button", use: "stepperWellStyle with stepperButtonStyle (stepperLargeButtonStyle for scores and the match clock)" },
};

const PRIMARY_NAME = /^primaryButton\w*Style$/;
const STEPPER_NAME = /^stepper(Large)?ButtonStyle$/;
const AMBER_FILL = /^bg-(action|amber-[456]00)$/;
const TEXT_OVERRIDE = /^(text-(xs|sm|base|lg|xl|[2-9]xl|\[[\d.].*\])|font-(light|normal|medium|semibold|bold|extrabold|black))$/;
const MINUS_ICON = /Minus$/;
const MINUS_TEXT = /^[−-]\s*\d*$/;

/** The class names in a string, without `!` marks. */
const tokens = (text) => text.split(/\s+/).filter(Boolean).map((t) => t.replace(/^!|!$/g, ""));
/** `hover:underline` -> `underline`. */
const utility = (token) => token.slice(token.lastIndexOf(":") + 1);

/** A list of Tailwind classes rather than a sentence: "font-semibold underline", not "Please underline it". */
const looksLikeClasses = (text) => {
  const all = tokens(text);
  return all.some((t) => /^[a-z:]+-[a-z0-9[]/.test(t)) && all.every((t) => /^[a-z[-]/.test(t) && !/[.,?!]$/.test(t));
};

const inClassAttribute = (node) => {
  for (let n = node.parent; n; n = n.parent) {
    if (n.type === "JSXAttribute") return /class/i.test(String(n.name.name));
    if (n.type === "JSXElement") return false;
  }
  return false;
};

const relativePath = (context) => {
  const file = context.filename.replaceAll("\\", "/");
  const root = `${context.cwd.replaceAll("\\", "/")}/`;
  return file.startsWith(root) ? file.slice(root.length) : file;
};

export const noNewControlVariantRule = {
  meta: {
    type: "problem",
    docs: { description: "Use the shared control styles; hand-written ones may only become fewer", recommended: false },
    schema: [
      {
        type: "object",
        properties: { ceilings: { type: "object" } },
        additionalProperties: false,
      },
    ],
    messages: {
      tooMany:
        "Hand-written {{what}}: this file has {{count}} (lines {{lines}}), {{ceiling}} allowed. Use {{use}} from @/styles/modalStyles. See docs/05-development/style-guide.md.",
      lowerCeiling:
        "Fewer hand-written variants of the {{what}} than the ceiling: set '{{file}}' from {{ceiling}} to {{count}} (0: delete the line) under {{kind}} in eslint/visual-ceilings.mjs.",
    },
  },
  create(context) {
    const ceilings = context.options[0]?.ceilings ?? {};
    const file = relativePath(context);
    const sourceCode = context.sourceCode;
    const found = { mainButton: [], segment: [], textLink: [], stepper: [] };

    /** The value a local `const` holds; "opaque" for a prop, parameter or `let`; null for an import. */
    const resolve = (identifier) => {
      for (let scope = sourceCode.getScope(identifier); scope; scope = scope.upper) {
        const variable = scope.set.get(identifier.name);
        if (!variable) continue;
        const def = variable.defs[0];
        if (def?.type === "ImportBinding") return null;
        const isConst = def?.type === "Variable" && def.parent.kind === "const" && def.node.id.type === "Identifier";
        return isConst && def.node.init ? def.node.init : "opaque";
      }
      return "opaque";
    };

    /**
     * What a class expression is made of: its strings (with whether they apply
     * always), the shared style names it uses, and whether part of it is unknown.
     */
    const read = (node, always = true, out = { strings: [], names: [], opaque: false }, depth = 0) => {
      if (!node || depth > 8) return out;
      const next = (child, stillAlways = always) => read(child, stillAlways, out, depth + 1);
      switch (node.type) {
        case "Literal":
          if (typeof node.value === "string") out.strings.push({ text: node.value, always });
          break;
        case "TemplateLiteral":
          node.quasis.forEach((q) => out.strings.push({ text: q.value.raw, always }));
          node.expressions.forEach((e) => next(e));
          break;
        case "JSXExpressionContainer":
        case "TSAsExpression":
          next(node.expression);
          break;
        case "ConditionalExpression":
          next(node.consequent, false);
          next(node.alternate, false);
          break;
        case "LogicalExpression":
          next(node.left, false);
          next(node.right, false);
          break;
        case "BinaryExpression":
          next(node.left);
          next(node.right);
          break;
        case "Identifier": {
          out.names.push(node.name);
          const value = resolve(node);
          if (value === "opaque") out.opaque = true;
          else if (value) next(value);
          break;
        }
        default:
          out.opaque = true;
      }
      return out;
    };

    const classOf = (opening) =>
      opening.attributes.find((a) => a.type === "JSXAttribute" && a.name.name === "className")?.value ?? null;

    /** A minus shown directly in the button (icon or text), at any depth. */
    const showsMinus = (element) =>
      element.children.some((child) => {
        if (child.type === "JSXText") return MINUS_TEXT.test(child.value.trim());
        if (child.type === "JSXExpressionContainer") {
          return child.expression.type === "Literal" && MINUS_TEXT.test(String(child.expression.value).trim());
        }
        if (child.type !== "JSXElement") return false;
        return MINUS_ICON.test(child.openingElement.name.name ?? "") || showsMinus(child);
      });

    /** One class string (a literal, or one fixed part of a template). */
    const checkString = (node, text) => {
      if (text.includes("s1-primary") && tokens(text).includes("s1-primary")) found.mainButton.push(node);
      if (text.includes("s1-seg-on") && tokens(text).includes("s1-seg-on")) found.segment.push(node);
      if (
        text.includes("underline") &&
        tokens(text).some((t) => utility(t) === "underline") &&
        (inClassAttribute(node) || looksLikeClasses(text))
      ) {
        found.textLink.push(node);
      }
    };

    return {
      Literal(node) {
        if (typeof node.value === "string") checkString(node, node.value);
      },
      TemplateElement(node) {
        checkString(node, node.value.raw);
      },
      TemplateLiteral(node) {
        const usesPrimary = node.expressions.some(
          (e) => e.type === "Identifier" && (PRIMARY_NAME.test(e.name) || read(e).names.some((n) => PRIMARY_NAME.test(n))),
        );
        if (!usesPrimary) return;
        // Only what THIS template adds; what an alias adds is counted where the alias is written.
        const added = { strings: [], names: [], opaque: false };
        node.quasis.forEach((q) => added.strings.push({ text: q.value.raw }));
        node.expressions.filter((e) => e.type !== "Identifier").forEach((e) => read(e, false, added));
        if (added.strings.some(({ text }) => tokens(text).some((t) => TEXT_OVERRIDE.test(t)))) found.mainButton.push(node);
      },
      JSXElement(node) {
        const name = node.openingElement.name.name;
        if (name !== "button" && name !== "a" && name !== "Link") return;
        const classValue = classOf(node.openingElement);
        const classes = read(classValue);
        const all = classes.strings.flatMap(({ text, always }) => tokens(text).map((t) => ({ t, always })));
        if (all.some(({ t, always }) => always && AMBER_FILL.test(t)) && !all.some(({ t }) => t === "s1-primary")) {
          found.mainButton.push(node.openingElement);
        }
        if (name === "button" && !classes.opaque && !classes.names.some((n) => STEPPER_NAME.test(n)) && showsMinus(node)) {
          found.stepper.push(node.openingElement);
        }
      },
      "Program:exit"(program) {
        for (const [kind, nodes] of Object.entries(found)) {
          const ceiling = ceilings[kind]?.[file] ?? 0;
          const count = nodes.length;
          if (count === ceiling) continue;
          const { what, use } = SHARED[kind];
          if (count > ceiling) {
            const lines = nodes.map((n) => n.loc.start.line).sort((a, b) => a - b).join(", ");
            context.report({ node: nodes[count - 1], messageId: "tooMany", data: { what, use, count, ceiling, lines } });
          } else {
            context.report({ node: program, loc: { line: 1, column: 0 }, messageId: "lowerCeiling", data: { what, kind, count, ceiling, file } });
          }
        }
      },
    };
  },
};
