import {
  AnimatedSlide,
  ConceptRecord,
  SceneBeat,
  SceneCheckpoint,
  SceneDeepDive,
  SceneVisualSpec,
  SlideReference,
} from '../types/domain';

// ============================================================================
// SAFE DETERMINISTIC MATH EXPRESSION EVALUATOR (Zero eval / Zero new Function)
// Supports +, -, *, /, ^, parentheses, pi, e, variables, and standard functions.
// ============================================================================

type Token =
  | { kind: 'num'; value: number }
  | { kind: 'id'; value: string }
  | { kind: 'op'; value: string }
  | { kind: 'lparen' }
  | { kind: 'rparen' }
  | { kind: 'comma' };

function tokenizeMath(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let start = i;
      let dotSeen = ch === '.';
      i += 1;
      while (i < expr.length && (/[0-9]/.test(expr[i]) || (!dotSeen && expr[i] === '.'))) {
        if (expr[i] === '.') dotSeen = true;
        i += 1;
      }
      const val = Number.parseFloat(expr.slice(start, i));
      if (!Number.isFinite(val)) return [];
      tokens.push({ kind: 'num', value: val });
      continue;
    }
    if (/[a-zA-Z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < expr.length && /[a-zA-Z0-9_]/.test(expr[i])) i += 1;
      tokens.push({ kind: 'id', value: expr.slice(start, i) });
      continue;
    }
    if (ch === '(') {
      tokens.push({ kind: 'lparen' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ kind: 'rparen' });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ kind: 'comma' });
      i += 1;
      continue;
    }
    if ('+-*/^'.includes(ch)) {
      tokens.push({ kind: 'op', value: ch });
      i += 1;
      continue;
    }
    // Unsupported character — abort cleanly
    return [];
  }
  return tokens;
}

const MATH_FUNCS: Record<string, (...args: number[]) => number> = {
  sin: (a) => Math.sin(a),
  cos: (a) => Math.cos(a),
  tan: (a) => Math.tan(a),
  asin: (a) => Math.asin(Math.max(-1, Math.min(1, a))),
  acos: (a) => Math.acos(Math.max(-1, Math.min(1, a))),
  atan: (a) => Math.atan(a),
  abs: (a) => Math.abs(a),
  sqrt: (a) => (a >= 0 ? Math.sqrt(a) : NaN),
  exp: (a) => Math.exp(Math.max(-40, Math.min(40, a))),
  ln: (a) => (a > 0 ? Math.log(a) : NaN),
  log: (a) => (a > 0 ? Math.log10(a) : NaN),
  pow: (a, b) => Math.pow(a, b),
  min: (...args) => Math.min(...args),
  max: (...args) => Math.max(...args),
  clamp: (v, lo, hi) => Math.max(lo, Math.min(hi, v)),
  sinc: (a) => (Math.abs(a) < 1e-6 ? 1 : Math.sin(a) / a),
  sign: (a) => Math.sign(a),
  floor: (a) => Math.floor(a),
  ceil: (a) => Math.ceil(a),
};

export function evaluateMathExpression(
  expr: string,
  vars: Record<string, number>,
): number {
  const clean = expr.trim();
  if (!clean) return NaN;
  const tokens = tokenizeMath(clean);
  if (tokens.length === 0) return NaN;

  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value.match(/^[+-]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek()?.kind === 'op' && (peek() as { value: string }).value.match(/^[*/]$/)) {
      const op = (consume() as { value: string }).value;
      const right = parsePower();
      left = op === '*' ? left * right : right === 0 ? NaN : left / right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '^') {
      consume();
      const exponent = parsePower();
      return Math.pow(base, exponent);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '-') {
      consume();
      return -parseUnary();
    }
    if (peek()?.kind === 'op' && (peek() as { value: string }).value === '+') {
      consume();
      return parseUnary();
    }
    return parsePrimary();
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) return NaN;

    if (tok.kind === 'num') {
      consume();
      return tok.value;
    }

    if (tok.kind === 'id') {
      consume();
      const name = tok.value;
      const lower = name.toLowerCase();
      if (peek()?.kind === 'lparen') {
        consume(); // '('
        const args: number[] = [];
        if (peek()?.kind !== 'rparen') {
          args.push(parseExpression());
          while (peek()?.kind === 'comma') {
            consume();
            args.push(parseExpression());
          }
        }
        if (peek()?.kind === 'rparen') consume();
        const fn = MATH_FUNCS[lower];
        return fn ? fn(...args) : NaN;
      }
      if (name in vars) return vars[name];
      if (lower in vars) return vars[lower];
      if (lower === 'pi') return Math.PI;
      if (lower === 'e') return Math.E;
      return NaN;
    }

    if (tok.kind === 'lparen') {
      consume();
      const val = parseExpression();
      if (peek()?.kind === 'rparen') consume();
      return val;
    }

    return NaN;
  };

  const result = parseExpression();
  return Number.isFinite(result) ? result : NaN;
}

// ============================================================================
// NORMALIZED INTERACTIVE SCENE MODEL (Upgrades legacy slides seamlessly!)
// ============================================================================

export interface NormalizedScene {
  id: string;
  index: number;
  title: string;
  subtitle: string;
  keyTakeaway: string;
  visual: SceneVisualSpec;
  beats: SceneBeat[];
  checkpoint: SceneCheckpoint | null;
  deepDive: SceneDeepDive | null;
  references: SlideReference[];
  rawNarrationScript: string;
}

function splitTextIntoSentences(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  return clean
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function summarizeLabel(text: string, fallbackIndex: number): string {
  const cleaned = text.replace(/^(step\s*\d+[:.\-\s]*)/i, '').trim();
  const words = cleaned.split(/\s+/).filter(Boolean).slice(0, 3);
  if (words.length === 0) return `Beat ${fallbackIndex + 1}`;
  const raw = words.join(' ').replace(/[,:;.\-]+$/, '');
  return raw.length > 26 ? `${raw.slice(0, 24)}…` : raw;
}

function estimateBeatSeconds(narration: string): number {
  const words = narration.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4, Math.min(14, Math.round(words / 2.6) + 1));
}

function synthesizeVisualFromLegacySlide(
  slide: AnimatedSlide,
  beats: SceneBeat[],
): SceneVisualSpec {
  // Build a crisp animated mechanism / causal flow diagram from legacy steps so old lessons look great!
  const nodes = beats.map((beat, idx) => ({
    id: `step-${idx + 1}`,
    label: beat.label,
    sublabel: `Stage 0${idx + 1}`,
    detail: beat.explanation,
    tone: (idx === 0
      ? 'primary'
      : idx === beats.length - 1
        ? 'positive'
        : 'accent') as 'primary' | 'accent' | 'positive',
  }));

  const edges = nodes.slice(0, -1).map((n, idx) => ({
    id: `edge-${idx + 1}`,
    from: n.id,
    to: nodes[idx + 1].id,
    label: idx === nodes.length - 2 ? 'leads to' : 'drives',
    animated: true,
  }));

  return {
    kind: beats.length >= 3 ? 'timeline_sequence' : 'mechanism',
    caption: slide.diagramCaption || `${slide.title} — Conceptual Flow`,
    nodes,
    edges,
    stages: beats.map((beat, idx) => ({
      id: `step-${idx + 1}`,
      stepLabel: `0${idx + 1}`,
      title: beat.label,
      summary: beat.explanation,
      stateBadge:
        idx === 0 ? 'Setup' : idx === beats.length - 1 ? 'Outcome' : 'Mechanism',
      tone:
        idx === 0 ? 'primary' : idx === beats.length - 1 ? 'positive' : 'accent',
    })),
  };
}

function normalizeVisual(
  rawVisual: SceneVisualSpec | undefined,
  slide: AnimatedSlide,
  beats: SceneBeat[],
): SceneVisualSpec {
  if (!rawVisual || !rawVisual.kind) {
    return synthesizeVisualFromLegacySlide(slide, beats);
  }

  switch (rawVisual.kind) {
    case 'mechanism':
      if (Array.isArray(rawVisual.nodes) && rawVisual.nodes.length > 0) {
        return {
          ...rawVisual,
          edges: Array.isArray(rawVisual.edges) ? rawVisual.edges : [],
        };
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    case 'interactive_graph':
      if (Array.isArray(rawVisual.curves) && rawVisual.curves.length > 0) {
        return {
          ...rawVisual,
          xMin: typeof rawVisual.xMin === 'number' ? rawVisual.xMin : -3,
          xMax: typeof rawVisual.xMax === 'number' ? rawVisual.xMax : 3,
          yMin: typeof rawVisual.yMin === 'number' ? rawVisual.yMin : 0,
          yMax: typeof rawVisual.yMax === 'number' ? rawVisual.yMax : 1.15,
          params: Array.isArray(rawVisual.params) ? rawVisual.params : [],
          markers: Array.isArray(rawVisual.markers) ? rawVisual.markers : [],
        };
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    case 'equation_walkthrough':
      if (Array.isArray(rawVisual.terms) && rawVisual.terms.length > 0) {
        return rawVisual;
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    case 'compare_matrix':
      if (Array.isArray(rawVisual.columns) && rawVisual.columns.length >= 2) {
        return rawVisual;
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    case 'timeline_sequence':
      if (Array.isArray(rawVisual.stages) && rawVisual.stages.length > 0) {
        return rawVisual;
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    case 'layered_anatomy':
      if (Array.isArray(rawVisual.layers) && rawVisual.layers.length > 0) {
        return rawVisual;
      }
      return synthesizeVisualFromLegacySlide(slide, beats);

    default:
      return synthesizeVisualFromLegacySlide(slide, beats);
  }
}

export function normalizeSlideDeck(concept: ConceptRecord): NormalizedScene[] {
  let rawSlides: AnimatedSlide[] = [];
  try {
    const parsed = JSON.parse(concept.slideDeckJson) as AnimatedSlide[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      rawSlides = parsed;
    }
  } catch {
    rawSlides = [];
  }

  if (rawSlides.length === 0) {
    rawSlides = [
      {
        title: concept.title,
        subtitle: concept.teachingGoal || 'First-principles visual walkthrough',
        steps: [
          concept.teachingGoal ||
            `Identify the core physical or logical mechanism behind ${concept.title}.`,
          'Trace how changing key inputs directly alters the observable outcome.',
          'Check boundary conditions and prepare to explain the model clearly in your own words.',
        ],
        diagramCaption: `${concept.title} — Interactive Concept Map`,
        narrationScript: `Let's explore ${concept.title}. ${
          concept.teachingGoal ||
          'Focus on building crisp first-principles intuition before teaching it back.'
        }`,
        references: [],
      },
    ];
  }

  return rawSlides.map((slide, sIdx) => {
    const title = slide.title?.trim() || `${concept.title} — Scene ${sIdx + 1}`;
    const refs = Array.isArray(slide.references) ? slide.references : [];

    let beats: SceneBeat[] = [];
    if (Array.isArray(slide.beats) && slide.beats.length > 0) {
      beats = slide.beats.map((b, bIdx) => {
        const narration =
          b.narration?.trim() || b.explanation?.trim() || b.headline?.trim() || title;
        return {
          id: b.id?.trim() || `beat-${sIdx + 1}-${bIdx + 1}`,
          label: b.label?.trim() || summarizeLabel(b.headline || b.explanation || '', bIdx),
          headline: b.headline?.trim() || b.label?.trim() || `Key Point ${bIdx + 1}`,
          explanation: b.explanation?.trim() || narration,
          narration,
          highlightIds: Array.isArray(b.highlightIds) ? b.highlightIds : [],
          paramPreset: b.paramPreset,
          callout: b.callout,
          durationSec:
            typeof b.durationSec === 'number' && b.durationSec > 1
              ? b.durationSec
              : estimateBeatSeconds(narration),
        };
      });
    } else {
      // Upgrade legacy steps[] + narrationScript into synchronized beats
      const legacySteps =
        Array.isArray(slide.steps) && slide.steps.length > 0
          ? slide.steps
          : [concept.teachingGoal || 'Core mechanism overview'];
      const sentences = splitTextIntoSentences(slide.narrationScript || '');

      beats = legacySteps.map((stepText, bIdx) => {
        const extraNarration =
          sentences.length >= legacySteps.length
            ? sentences[bIdx]
            : bIdx === 0 && sentences.length > 0
              ? `${sentences.join(' ')} ${stepText}`
              : stepText;
        const narration = (extraNarration || stepText).trim();
        return {
          id: `beat-${sIdx + 1}-${bIdx + 1}`,
          label: summarizeLabel(stepText, bIdx),
          headline: summarizeLabel(stepText, bIdx),
          explanation: stepText,
          narration,
          highlightIds: [`step-${bIdx + 1}`],
          durationSec: estimateBeatSeconds(narration),
        };
      });
    }

    const visual = normalizeVisual(slide.visual, slide, beats);

    // If beats had no highlightIds, bind them cleanly to the visual items in order
    const defaultItemIds =
      visual.nodes?.map((n) => n.id) ??
      visual.terms?.map((t) => t.id) ??
      visual.stages?.map((st) => st.id) ??
      visual.layers?.map((l) => l.id) ??
      visual.columns?.map((c) => c.id) ??
      visual.markers?.map((m) => m.id) ??
      [];

    beats = beats.map((b, idx) => {
      if (b.highlightIds && b.highlightIds.length > 0) return b;
      const fallbackId = defaultItemIds[idx];
      return fallbackId ? { ...b, highlightIds: [fallbackId] } : b;
    });

    const checkpoint =
      slide.checkpoint &&
      slide.checkpoint.prompt?.trim() &&
      Array.isArray(slide.checkpoint.options) &&
      slide.checkpoint.options.length >= 2
        ? {
            prompt: slide.checkpoint.prompt.trim(),
            options: slide.checkpoint.options,
            correctIndex: Math.max(
              0,
              Math.min(slide.checkpoint.options.length - 1, slide.checkpoint.correctIndex ?? 0),
            ),
            explanation:
              slide.checkpoint.explanation?.trim() ||
              'Verify how the governing mechanism leads directly to this result.',
          }
        : null;

    const deepDive =
      slide.deepDive &&
      (slide.deepDive.intuition?.trim() ||
        slide.deepDive.pitfall?.trim() ||
        slide.deepDive.workedExample?.trim())
        ? slide.deepDive
        : null;

    return {
      id: `${concept.id}-scene-${sIdx}`,
      index: sIdx,
      title,
      subtitle:
        slide.subtitle?.trim() ||
        slide.diagramCaption?.trim() ||
        visual.caption ||
        concept.teachingGoal ||
        '',
      keyTakeaway:
        slide.keyTakeaway?.trim() ||
        beats[beats.length - 1]?.explanation ||
        concept.teachingGoal ||
        '',
      visual,
      beats,
      checkpoint,
      deepDive,
      references: refs,
      rawNarrationScript:
        slide.narrationScript?.trim() || beats.map((b) => b.narration).join(' '),
    };
  });
}

export function getInitialParamValues(visual: SceneVisualSpec): Record<string, number> {
  const values: Record<string, number> = {};
  if (visual.params) {
    for (const p of visual.params) {
      values[p.key] = p.defaultValue;
    }
  }
  return values;
}
