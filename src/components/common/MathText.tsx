import { useMemo } from 'react';
import katex from 'katex';

const UNICODE_LATEX_REPLACEMENTS: Array<[RegExp, string]> = [
  [/→/g, '\\to '],
  [/←/g, '\\leftarrow '],
  [/↔/g, '\\leftrightarrow '],
  [/⇒/g, '\\Rightarrow '],
  [/·/g, '\\cdot '],
  [/×/g, '\\times '],
  [/÷/g, '\\div '],
  [/±/g, '\\pm '],
  [/≤/g, '\\le '],
  [/≥/g, '\\ge '],
  [/≠/g, '\\ne '],
  [/≈/g, '\\approx '],
  [/∞/g, '\\infty '],
  [/∝/g, '\\propto '],
  [/∫/g, '\\int '],
  [/∑/g, '\\sum '],
  [/∂/g, '\\partial '],
  [/∇/g, '\\nabla '],
  [/λ/g, '\\lambda '],
  [/θ/g, '\\theta '],
  [/π/g, '\\pi '],
  [/Π/g, '\\Pi '],
  [/Δ/g, '\\Delta '],
  [/δ/g, '\\delta '],
  [/φ|ϕ/g, '\\phi '],
  [/ω/g, '\\omega '],
  [/Ω/g, '\\Omega '],
  [/σ/g, '\\sigma '],
  [/μ/g, '\\mu '],
  [/α/g, '\\alpha '],
  [/β/g, '\\beta '],
  [/γ/g, '\\gamma '],
  [/ε/g, '\\varepsilon '],
  [/ρ/g, '\\rho '],
  [/τ/g, '\\tau '],
  [/½/g, '\\tfrac{1}{2}'],
  [/¼/g, '\\tfrac{1}{4}'],
  [/¾/g, '\\tfrac{3}{4}'],
];

const SUPERSCRIPT_MAP: Record<string, string> = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁻': '-',
  '⁺': '+',
  'ⁿ': 'n',
};

/**
 * Normalizes both standard LaTeX and LLM pseudo-LaTeX (e.g. `lim_{h→0} [ f(x+h) - f(x) ] / h`
 * or `d · sin(θ) = n · λ`) into clean KaTeX-renderable LaTeX.
 */
export function normalizeMathToLatex(raw: string): string {
  let s = raw.trim();
  // Strip outer $...$ or $$...$$ or \(...\) or \[...\] if already wrapped
  if (s.startsWith('$$') && s.endsWith('$$') && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('$') && s.endsWith('$') && s.length > 2) {
    s = s.slice(1, -1).trim();
  } else if (s.startsWith('\\(') && s.endsWith('\\)') && s.length > 4) {
    s = s.slice(2, -2).trim();
  } else if (s.startsWith('\\[') && s.endsWith('\\]') && s.length > 4) {
    s = s.slice(2, -2).trim();
  }

  // Convert runs of Unicode superscripts (e.g. 10⁻⁶ -> 10^{-6}, x³ -> x^{3})
  s = s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺ⁿ]+/g, (run) => {
    const mapped = Array.from(run)
      .map((ch) => SUPERSCRIPT_MAP[ch] ?? ch)
      .join('');
    return `^{${mapped}}`;
  });

  // Replace Unicode math symbols & Greek letters
  for (const [pattern, replacement] of UNICODE_LATEX_REPLACEMENTS) {
    s = s.replace(pattern, replacement);
  }

  // Convert bare operators like `lim_{...}`, `sin(`, `cos(`, `tan(`, `log(`, `ln(` to LaTeX commands
  s = s.replace(/(^|[^\\a-zA-Z])(lim|sin|cos|tan|sec|csc|cot|log|ln|exp|max|min|det|gcd)(?=\s*[_^(])/g, '$1\\$2');

  // Convert `floor(...)` to `\lfloor ... \rfloor`
  s = s.replace(/(^|[^\\a-zA-Z])floor\(([^()]+)\)/g, '$1\\lfloor $2 \\rfloor');

  // Convert multi-letter bare subscripts like `n_max` -> `n_{\text{max}}`
  s = s.replace(/([a-zA-Z])_([a-zA-Z]{2,})\b/g, '$1_{\\text{$2}}');

  // Convert bracketed division `[ numerator ] / denominator` into crisp `\frac{numerator}{denominator}`
  s = s.replace(
    /\[\s*([^\[\]]+?)\s*\]\s*\/\s*(\([^()]+\)|[a-zA-Z0-9\\_{}^]+(?:\([^()]+\))?)/g,
    '\\frac{$1}{$2}',
  );

  // Convert parenthesized exponents like `x^(1/2)` or `x^(-1/2)` into `x^{1/2}`
  s = s.replace(/\^\(([^()]+)\)/g, '^{$1}');

  // Convert √(expr) or √x
  s = s.replace(/√\(([^()]+)\)/g, '\\sqrt{$1}');
  s = s.replace(/√([a-zA-Z0-9])/g, '\\sqrt{$1}');

  return s;
}

function renderKatexHtml(latex: string, displayMode: boolean): string {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
  } catch {
    return '';
  }
}

/**
 * Centerpiece Display Math block (used for equation_walkthrough hero formulas).
 */
export function MathBlock({
  formula,
  className = '',
}: {
  formula: string;
  className?: string;
}) {
  const html = useMemo(() => {
    const normalized = normalizeMathToLatex(formula);
    return renderKatexHtml(normalized, true);
  }, [formula]);

  if (!html) {
    return <div className={className}>{formula}</div>;
  }

  return (
    <div
      className={`katex-nordic-block overflow-x-auto max-w-full py-1 select-text ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Inline Math formula chip/symbol (used for equation term tokens, tags, etc.).
 */
export function MathInline({
  expr,
  className = '',
}: {
  expr: string;
  className?: string;
}) {
  const html = useMemo(() => {
    const normalized = normalizeMathToLatex(expr);
    return renderKatexHtml(normalized, false);
  }, [expr]);

  if (!html) {
    return <span className={className}>{expr}</span>;
  }

  return (
    <span
      className={`katex-nordic-inline select-text ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

interface TextSegment {
  kind: 'text' | 'inline' | 'display';
  content: string;
}

/**
 * Parses mixed prose + LaTeX (`$$...$$`, `\[...\]`, `\(...\)`, `$...$`) and
 * also upgrades obvious bare pseudo-LaTeX tokens (`lim_{...}`, `\frac{...}{...}`,
 * `x_{...}`, `a^{...}`) so raw braces/backslashes never leak into UI prose!
 */
function parseMixedMathText(input: string): TextSegment[] {
  const segments: TextSegment[] = [];
  // Match explicit LaTeX delimiters first
  const delimRegex =
    /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$([^$\n]+?)\$/g;

  let lastIdx = 0;
  let match: RegExpExecArray | null;

  const pushPlainWithBareMath = (plain: string) => {
    if (!plain) return;
    // Detect bare LaTeX commands, brace-subscripts/superscripts (`lim_{h→0}`, `\frac{a}{b}`, `n_{\max}`),
    // bare identifier subscripts (`n_max`), `floor(...)`, or bracketed algebraic fractions (`[(x+h)³ - x³]/h`)
    const bareRegex =
      /(?:\\(?:frac|sqrt|lim|sum|int|Delta|lambda|theta|pi|sin|cos|tan|cdot|times|to|le|ge|approx|infty|text|mathrm|left|right)\b(?:\{[^}]*\})*(?:_\{[^}]*\}|\^\{[^}]*\})*|\blim_\{[^}]+\}|\bfloor\([^()]+\)|\[[^\[\]]+\]\s*\/\s*(?:\([^()]+\)|[a-zA-Z0-9\\_{}^]+)|[a-zA-Z0-9)]\^\([^()]+\)|[a-zA-Z0-9)][_^]\{[^}]+\}|\b[a-zA-Z]_[a-zA-Z]{2,}\b)/g;
    let bLast = 0;
    let bm: RegExpExecArray | null;
    while ((bm = bareRegex.exec(plain)) !== null) {
      if (bm.index > bLast) {
        segments.push({ kind: 'text', content: plain.slice(bLast, bm.index) });
      }
      segments.push({ kind: 'inline', content: bm[0] });
      bLast = bm.index + bm[0].length;
    }
    if (bLast < plain.length) {
      segments.push({ kind: 'text', content: plain.slice(bLast) });
    }
  };

  while ((match = delimRegex.exec(input)) !== null) {
    // Avoid mistaking prose currency like "$10 and $20" as inline math
    if (match[4] !== undefined && /^\d+(?:[.,]\d+)?\s+[a-zA-Z]/.test(match[4].trim())) {
      continue;
    }
    if (match.index > lastIdx) {
      pushPlainWithBareMath(input.slice(lastIdx, match.index));
    }
    if (match[1] !== undefined || match[2] !== undefined) {
      segments.push({
        kind: 'display',
        content: (match[1] ?? match[2]).trim(),
      });
    } else {
      segments.push({
        kind: 'inline',
        content: (match[3] ?? match[4] ?? '').trim(),
      });
    }
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < input.length) {
    pushPlainWithBareMath(input.slice(lastIdx));
  }

  return segments;
}

/**
 * Renders prose containing inline or display LaTeX (and bare pseudo-LaTeX like `lim_{h→0}`).
 */
export function MathText({
  text,
  className = '',
}: {
  text: string;
  className?: string;
}) {
  const segments = useMemo(() => parseMixedMathText(text), [text]);

  return (
    <span className={className}>
      {segments.map((seg, idx) => {
        if (seg.kind === 'text') {
          return <span key={idx}>{seg.content}</span>;
        }
        const html = renderKatexHtml(
          normalizeMathToLatex(seg.content),
          seg.kind === 'display',
        );
        if (!html) {
          return <span key={idx}>{seg.content}</span>;
        }
        return (
          <span
            key={idx}
            className={seg.kind === 'display' ? 'block my-1.5 overflow-x-auto' : 'inline-block align-baseline'}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </span>
  );
}
