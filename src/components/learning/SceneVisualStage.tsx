import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  RotateCcw,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { sfx } from '../../audio/sfx';
import { MathBlock, MathInline, MathText } from '../common/MathText';
import { evaluateMathExpression } from '../../lib/slideDeck';
import {
  SceneBeat,
  SceneEdge,
  SceneEquationTerm,
  SceneLayer,
  SceneNode,
  SceneVisualSpec,
  SceneVisualTone,
} from '../../types/domain';

interface SceneVisualStageProps {
  sceneTitle: string;
  sceneNumber: number;
  visual: SceneVisualSpec;
  beats: SceneBeat[];
  activeBeat: SceneBeat;
  beatIndex: number;
  beatProgress: number;
  params: Record<string, number>;
  onParamChange: (key: string, value: number) => void;
  onResetParams: () => void;
  isMinimalMotion: boolean;
  isPlaying: boolean;
}

const TONE_PALETTE: Record<
  SceneVisualTone,
  { stroke: string; fill: string; text: string; badgeBg: string }
> = {
  primary: {
    stroke: '#2563EB',
    fill: '#EFF6FF',
    text: '#1D4ED8',
    badgeBg: '#DBEAFE',
  },
  accent: {
    stroke: '#0284C7',
    fill: '#F0F9FF',
    text: '#0369A1',
    badgeBg: '#E0F2FE',
  },
  positive: {
    stroke: '#16A34A',
    fill: '#F0FDF4',
    text: '#15803D',
    badgeBg: '#DCFCE7',
  },
  caution: {
    stroke: '#D97706',
    fill: '#FFFBEB',
    text: '#B45309',
    badgeBg: '#FEF3C7',
  },
  danger: {
    stroke: '#CA3431',
    fill: '#FEF2F2',
    text: '#B91C1C',
    badgeBg: '#FEE2E2',
  },
  neutral: {
    stroke: '#475569',
    fill: '#F8FAFC',
    text: '#334155',
    badgeBg: '#E2E8F0',
  },
};

function getTone(tone?: SceneVisualTone) {
  return TONE_PALETTE[tone ?? 'primary'] ?? TONE_PALETTE.primary;
}

function wrapTextLines(text: string, maxCharsPerLine: number, maxLines = 2): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= maxCharsPerLine) {
      current = `${current} ${w}`;
    } else {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines) {
    const joined = lines.join(' ');
    if (joined.length < text.trim().length) {
      const last = lines[maxLines - 1];
      lines[maxLines - 1] =
        last.length > maxCharsPerLine - 2
          ? `${last.slice(0, maxCharsPerLine - 2)}…`
          : `${last}…`;
    }
  }
  return lines;
}

// ============================================================================
// 1. MECHANISM — Guaranteed Collision-Free Topological Animated Flow Video
// ============================================================================

interface LayoutNode extends SceneNode {
  col: number;
  px: number;
  py: number;
  boxW: number;
  boxH: number;
}

function computeCollisionFreeFlowLayout(
  nodes: SceneNode[],
  edges: SceneEdge[],
): { layoutNodes: LayoutNode[]; viewW: number; viewH: number } {
  const viewW = 960;
  const viewH = 380;
  if (nodes.length === 0) {
    return { layoutNodes: [], viewW, viewH };
  }

  // Build adjacency for longest-path topological layering so flow always moves cleanly left -> right
  const idSet = new Set(nodes.map((n) => n.id));
  const incoming = new Map<string, string[]>();
  const outgoing = new Map<string, string[]>();
  nodes.forEach((n) => {
    incoming.set(n.id, []);
    outgoing.set(n.id, []);
  });
  edges.forEach((e) => {
    if (idSet.has(e.from) && idSet.has(e.to) && e.from !== e.to) {
      outgoing.get(e.from)!.push(e.to);
      incoming.get(e.to)!.push(e.from);
    }
  });

  const colMap = new Map<string, number>();
  // Kahn-like longest path with cycle safety
  const inDeg = new Map<string, number>();
  nodes.forEach((n) => inDeg.set(n.id, incoming.get(n.id)!.length));
  const queue: string[] = nodes
    .filter((n) => (inDeg.get(n.id) ?? 0) === 0)
    .map((n) => n.id);
  queue.forEach((id) => colMap.set(id, 0));

  const visited = new Set<string>();
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    visited.add(u);
    const uCol = colMap.get(u) ?? 0;
    for (const v of outgoing.get(u) ?? []) {
      colMap.set(v, Math.max(colMap.get(v) ?? 0, uCol + 1));
      const nextDeg = (inDeg.get(v) ?? 1) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg === 0) {
        queue.push(v);
      }
    }
  }

  // Fallback for any nodes in cycles or disconnected subgraphs
  nodes.forEach((n, idx) => {
    if (!colMap.has(n.id)) {
      colMap.set(n.id, Math.min(3, idx));
    }
  });

  // Group nodes by topological column (cap visual columns to 4 cleanly)
  const rawMaxCol = Math.max(0, ...Array.from(colMap.values()));
  const columns = new Map<number, SceneNode[]>();
  nodes.forEach((n) => {
    const c = colMap.get(n.id) ?? 0;
    if (!columns.has(c)) columns.set(c, []);
    columns.get(c)!.push(n);
  });

  const colKeys = Array.from(columns.keys()).sort((a, b) => a - b);
  const numCols = Math.max(1, colKeys.length);
  const maxNodesInCol = Math.max(1, ...colKeys.map((k) => columns.get(k)!.length));
  const dynamicViewH = maxNodesInCol === 1 ? 220 : maxNodesInCol === 2 ? 320 : 380;

  // Size boxes dynamically so generous horizontal gutters ALWAYS exist for arrows & labels!
  const boxW = numCols >= 4 ? 162 : numCols === 3 ? 196 : 220;
  const boxH = maxNodesInCol >= 3 ? 68 : 84;

  const padX = 24;
  const usableW = viewW - padX * 2 - boxW;
  const padY = 26;
  const usableH = dynamicViewH - padY * 2;

  const layoutNodes: LayoutNode[] = [];
  colKeys.forEach((colKey, colIdx) => {
    const group = columns.get(colKey)!;
    const cx =
      numCols === 1
        ? viewW / 2
        : padX + boxW / 2 + (colIdx / (numCols - 1)) * usableW;

    group.forEach((node, rowIdx) => {
      const cy =
        group.length === 1
          ? dynamicViewH / 2
          : padY + boxH / 2 + (rowIdx / (group.length - 1)) * (usableH - boxH);
      layoutNodes.push({
        ...node,
        col: rawMaxCol === 0 ? colIdx : colKey,
        px: cx,
        py: cy,
        boxW,
        boxH,
      });
    });
  });

  return { layoutNodes, viewW, viewH: dynamicViewH };
}

function MechanismVideoScene({
  visual,
  beats,
  beatIndex,
  highlightSet,
  isMinimalMotion,
  isPlaying,
}: {
  visual: SceneVisualSpec;
  beats: SceneBeat[];
  beatIndex: number;
  highlightSet: Set<string>;
  isMinimalMotion: boolean;
  isPlaying: boolean;
}) {
  const rawNodes = visual.nodes ?? [];
  const edges = visual.edges ?? [];

  const { layoutNodes, viewW, viewH } = useMemo(
    () => computeCollisionFreeFlowLayout(rawNodes, edges),
    [rawNodes, edges],
  );

  const nodeMap = useMemo(() => {
    const m = new Map<string, LayoutNode>();
    layoutNodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [layoutNodes]);

  // Progressive video reveal: show nodes introduced in beats 0..beatIndex (so the diagram
  // literally builds itself on screen like an animated explainer video!)
  const revealedNodeIds = useMemo(() => {
    const revealed = new Set<string>();
    for (let i = 0; i <= beatIndex && i < beats.length; i += 1) {
      for (const id of beats[i].highlightIds ?? []) {
        if (nodeMap.has(id)) revealed.add(id);
        // If an edge ID was highlighted, also reveal its connected endpoints
        const edge = edges.find((e) => e.id === id);
        if (edge) {
          if (nodeMap.has(edge.from)) revealed.add(edge.from);
          if (nodeMap.has(edge.to)) revealed.add(edge.to);
        }
      }
    }
    // Always reveal at least up to beatIndex + 1 nodes in topological order if beat highlights were sparse
    if (revealed.size === 0 || beatIndex >= beats.length - 1) {
      const count =
        beatIndex >= beats.length - 1
          ? layoutNodes.length
          : Math.min(layoutNodes.length, beatIndex + 2);
      layoutNodes.slice(0, count).forEach((n) => revealed.add(n.id));
    }
    return revealed;
  }, [beats, beatIndex, nodeMap, edges, layoutNodes]);

  return (
    <div className="w-full h-full flex items-center justify-center">
      <svg
        viewBox={`0 0 ${viewW} ${viewH}`}
        className="w-full h-full max-h-[380px] select-none overflow-visible"
        role="img"
        aria-label={visual.caption || 'Animated concept flow'}
      >
        <defs>
          <marker
            id="video-arrow-active"
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#2563EB" />
          </marker>
          <marker
            id="video-arrow-settled"
            viewBox="0 0 10 10"
            refX="8.5"
            refY="5"
            markerWidth="6"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#94A3B8" />
          </marker>
        </defs>

        {/* Self-Drawing Animated Edges */}
        {edges.map((edge, idx) => {
          const from = nodeMap.get(edge.from);
          const to = nodeMap.get(edge.to);
          if (!from || !to) return null;

          const bothRevealed = revealedNodeIds.has(from.id) && revealedNodeIds.has(to.id);
          if (!bothRevealed) return null;

          // Connect right border of source -> left border of target (or vertical if same col)
          const sameCol = Math.abs(from.px - to.px) < 10;
          let sx: number;
          let sy: number;
          let ex: number;
          let ey: number;
          let pathD: string;
          let labelX: number;
          let labelY: number;

          if (sameCol) {
            const goingDown = to.py >= from.py;
            sx = from.px;
            sy = from.py + (goingDown ? from.boxH / 2 + 2 : -from.boxH / 2 - 2);
            ex = to.px;
            ey = to.py + (goingDown ? -to.boxH / 2 - 5 : to.boxH / 2 + 5);
            pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
            labelX = sx + 14;
            labelY = (sy + ey) / 2;
          } else {
            const goingRight = to.px >= from.px;
            sx = from.px + (goingRight ? from.boxW / 2 + 2 : -from.boxW / 2 - 2);
            sy = from.py;
            ex = to.px + (goingRight ? -to.boxW / 2 - 6 : to.boxW / 2 + 6);
            ey = to.py;

            // Smooth S-curve cubic bezier through the horizontal gutter
            const midX = (sx + ex) / 2;
            pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} C ${midX.toFixed(1)} ${sy.toFixed(1)}, ${midX.toFixed(1)} ${ey.toFixed(1)}, ${ex.toFixed(1)} ${ey.toFixed(1)}`;
            labelX = midX;
            labelY = (sy + ey) / 2 - 14;
          }

          const isEdgeActive =
            (edge.id && highlightSet.has(edge.id)) ||
            highlightSet.has(edge.from) ||
            highlightSet.has(edge.to);

          const cleanLabel = edge.label
            ? edge.label.length > 18
              ? `${edge.label.slice(0, 17)}…`
              : edge.label
            : '';

          return (
            <g key={edge.id || `${edge.from}-${edge.to}-${idx}`}>
              <motion.path
                d={pathD}
                fill="none"
                stroke={isEdgeActive ? '#2563EB' : '#CBD5E1'}
                strokeWidth={isEdgeActive ? 2.5 : 1.7}
                strokeDasharray={edge.dashed ? '6 5' : undefined}
                markerEnd={
                  isEdgeActive ? 'url(#video-arrow-active)' : 'url(#video-arrow-settled)'
                }
                initial={isMinimalMotion ? false : { pathLength: 0, opacity: 0.2 }}
                animate={{ pathLength: 1, opacity: 1 }}
                transition={{ duration: 0.45, ease: 'easeOut' }}
              />

              {/* Subtle travelling signal pulse when playing */}
              {!isMinimalMotion && isEdgeActive && isPlaying && (
                <circle r="3.8" fill="#2563EB" opacity="0.9">
                  <animateMotion dur="1.8s" repeatCount="indefinite" path={pathD} />
                </circle>
              )}

              {cleanLabel && (
                <motion.g
                  initial={isMinimalMotion ? false : { opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 0.2, duration: 0.2 }}
                  transform={`translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})`}
                >
                  <rect
                    x={-(cleanLabel.length * 3.1 + 8)}
                    y={-10}
                    width={cleanLabel.length * 6.2 + 16}
                    height={19}
                    rx={9.5}
                    fill="#FFFFFF"
                    stroke={isEdgeActive ? '#BFDBFE' : '#E2E8F0'}
                    strokeWidth="1"
                  />
                  <text
                    textAnchor="middle"
                    y="3"
                    fontSize="10"
                    fontWeight="600"
                    fill={isEdgeActive ? '#1D4ED8' : '#64748B'}
                  >
                    {cleanLabel}
                  </text>
                </motion.g>
              )}
            </g>
          );
        })}

        {/* Animated Storyboard Nodes */}
        {layoutNodes.map((node) => {
          const isRevealed = revealedNodeIds.has(node.id);
          if (!isRevealed) return null;

          const palette = getTone(node.tone);
          const isFocused = highlightSet.has(node.id);
          const titleLines = wrapTextLines(node.label, node.boxW >= 180 ? 22 : 18, 2);

          return (
            <motion.g
              key={node.id}
              initial={isMinimalMotion ? false : { opacity: 0, scale: 0.9 }}
              animate={{
                opacity: 1,
                scale: isFocused ? 1.03 : 1,
              }}
              transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
              style={{ transformOrigin: `${node.px}px ${node.py}px` }}
            >
              {/* Soft Focus Halo for Active Beat Node */}
              {isFocused && (
                <rect
                  x={node.px - node.boxW / 2 - 5}
                  y={node.py - node.boxH / 2 - 5}
                  width={node.boxW + 10}
                  height={node.boxH + 10}
                  rx={14}
                  fill="none"
                  stroke={palette.stroke}
                  strokeWidth="2"
                  strokeOpacity="0.3"
                />
              )}

              <rect
                x={node.px - node.boxW / 2}
                y={node.py - node.boxH / 2}
                width={node.boxW}
                height={node.boxH}
                rx={10}
                fill={isFocused ? palette.fill : '#FFFFFF'}
                stroke={isFocused ? palette.stroke : '#CBD5E1'}
                strokeWidth={isFocused ? 2.2 : 1.25}
              />

              {/* Accent Top Bar */}
              <rect
                x={node.px - node.boxW / 2 + 12}
                y={node.py - node.boxH / 2}
                width={node.boxW - 24}
                height={3.5}
                rx={1.75}
                fill={isFocused ? palette.stroke : '#CBD5E1'}
              />

              {node.sublabel && (
                <text
                  x={node.px}
                  y={node.py - (titleLines.length > 1 ? 16 : 10)}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="700"
                  fill={isFocused ? palette.text : '#64748B'}
                  style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.05em' }}
                >
                  {node.sublabel.toUpperCase().slice(0, 20)}
                </text>
              )}

              {titleLines.map((line, lineIdx) => (
                <text
                  key={lineIdx}
                  x={node.px}
                  y={
                    node.py +
                    (node.sublabel ? 5 : 1) +
                    lineIdx * 16 -
                    (titleLines.length > 1 ? 4 : 0)
                  }
                  textAnchor="middle"
                  fontSize="13"
                  fontWeight="700"
                  fill="#0F172A"
                >
                  {line}
                </text>
              ))}
            </motion.g>
          );
        })}
      </svg>
    </div>
  );
}

// ============================================================================
// 2. INTERACTIVE GRAPH — Animated Curve Sweep + Optional "Adjust Variables" Drawer
// ============================================================================

const CURVE_COLORS = {
  primary: '#2563EB',
  accent: '#0284C7',
  positive: '#16A34A',
  caution: '#D97706',
};

function AnimatedGraphVideoScene({
  visual,
  highlightSet,
  beatIndex,
  beatProgress,
  params,
  onParamChange,
  onResetParams,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  beatProgress: number;
  params: Record<string, number>;
  onParamChange: (key: string, value: number) => void;
  onResetParams: () => void;
  isMinimalMotion: boolean;
}) {
  const xMin = visual.xMin ?? -3;
  const xMax = visual.xMax ?? 3;
  const yMin = visual.yMin ?? 0;
  const yMax = visual.yMax ?? 1.15;
  const curves = visual.curves ?? [];
  const markers = visual.markers ?? [];
  const sliders = visual.params ?? [];

  const [controlsOpen, setControlsOpen] = useState(false);

  const W = 860;
  const H = visual.showFringeStrip ? 310 : 284;
  const padL = 54;
  const padR = 26;
  const padT = visual.showFringeStrip ? 52 : 22;
  const padB = 38;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toSvgX = (x: number) => padL + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * plotW;
  const toSvgY = (y: number) =>
    padT + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  // On Beat 0, animate the curve sweeping cleanly across the frame as the narration begins!
  const sweepFraction =
    beatIndex === 0 && !isMinimalMotion ? Math.min(1, 0.25 + beatProgress * 1.15) : 1;

  const sampledCurves = useMemo(() => {
    const N = 180;
    return curves.map((curve) => {
      const pts: Array<{ sx: number; sy: number }> = [];
      for (let i = 0; i <= N; i += 1) {
        const x = xMin + (i / N) * (xMax - xMin);
        const y = evaluateMathExpression(curve.expression, { ...params, x });
        if (Number.isFinite(y)) {
          const clampedY = Math.max(yMin - 0.5, Math.min(yMax + 0.5, y));
          pts.push({ sx: toSvgX(x), sy: toSvgY(clampedY) });
        }
      }
      const d = pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`)
        .join(' ');
      return { curve, d };
    });
  }, [curves, params, xMin, xMax, yMin, yMax, plotW, plotH, padT]);

  const fringeBins = useMemo(() => {
    if (!visual.showFringeStrip || curves.length === 0) return [];
    const primaryExpr = curves[0].expression;
    const bins = 96;
    const out: Array<{ x: number; w: number; intensity: number }> = [];
    for (let i = 0; i < bins; i += 1) {
      const x = xMin + ((i + 0.5) / bins) * (xMax - xMin);
      const y = evaluateMathExpression(primaryExpr, { ...params, x });
      const norm = Number.isFinite(y)
        ? Math.max(0, Math.min(1, (y - yMin) / Math.max(1e-6, yMax - yMin)))
        : 0;
      out.push({
        x: padL + (i / bins) * plotW,
        w: plotW / bins + 0.6,
        intensity: norm,
      });
    }
    return out;
  }, [visual.showFringeStrip, curves, params, xMin, xMax, yMin, yMax, plotW]);

  const computedMarkers = useMemo(() => {
    const raw = markers
      .map((m) => {
        const mx = evaluateMathExpression(m.xExpr, params);
        if (!Number.isFinite(mx) || mx < xMin || mx > xMax) return null;
        const primaryY = curves[0]
          ? evaluateMathExpression(curves[0].expression, { ...params, x: mx })
          : yMin;
        const my = Number.isFinite(primaryY)
          ? Math.max(yMin, Math.min(yMax, primaryY))
          : yMin;
        const labelText = m.label.slice(0, 15);
        const boxW = Math.max(68, labelText.length * 6.4 + 14);
        const sx = toSvgX(mx);
        const boxX = Math.max(padL + 2, Math.min(W - padR - boxW - 2, sx - boxW / 2));
        return { ...m, labelText, boxW, boxX, sx, sy: toSvgY(my), labelRow: 0 };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null)
      .sort((a, b) => a.sx - b.sx);

    const rowRightEdge: number[] = [];
    for (const item of raw) {
      let placedRow = 0;
      while (placedRow < rowRightEdge.length && item.boxX < rowRightEdge[placedRow] + 8) {
        placedRow += 1;
      }
      item.labelRow = Math.min(placedRow, 2);
      rowRightEdge[placedRow] = item.boxX + item.boxW;
    }
    return raw;
  }, [markers, params, curves, xMin, xMax, yMin, yMax]);

  const liveReadout = useMemo(() => {
    if (!visual.readoutFormula) return null;
    const val = evaluateMathExpression(visual.readoutFormula, params);
    return Number.isFinite(val) ? val : null;
  }, [visual.readoutFormula, params]);

  return (
    <div className="relative w-full h-full flex flex-col justify-center gap-2 min-h-0">
      {/* Compact Top Legend & Live Parameter Values */}
      <div className="flex items-center justify-between gap-3 shrink-0 px-1">
        <div className="flex items-center gap-3 flex-wrap">
          {curves.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#334155]"
            >
              <span
                className="w-3.5 h-0.5 rounded-full inline-block"
                style={{ backgroundColor: CURVE_COLORS[c.tone ?? 'primary'] }}
              />
              {c.label}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {sliders.map((p) => {
            const val = params[p.key] ?? p.defaultValue;
            return (
              <span
                key={p.key}
                className="text-[11px] font-mono-tabular text-[#475569] bg-[#F8FAFC] border border-[#E2E8F0] rounded px-2 py-0.5"
              >
                {p.symbol || p.label} ={' '}
                <strong className="text-[#0F172A]">
                  {val.toFixed(p.step < 0.1 ? 2 : p.step < 1 ? 1 : 0)}
                </strong>
                {p.unit ? ` ${p.unit}` : ''}
              </span>
            );
          })}
          {liveReadout !== null && (
            <span className="text-[11px] font-mono-tabular font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded px-2 py-0.5">
              {visual.readoutLabel || 'Value'}: {liveReadout.toFixed(2)}
              {visual.readoutUnit ? ` ${visual.readoutUnit}` : ''}
            </span>
          )}
          {sliders.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                sfx.play('ui_click');
                setControlsOpen((v) => !v);
              }}
              className={`h-6 px-2 rounded border text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                controlsOpen
                  ? 'bg-[#2563EB] border-[#2563EB] text-white'
                  : 'bg-white border-[#CBD5E1] text-[#334155] hover:border-[#2563EB] hover:text-[#2563EB]'
              }`}
            >
              <Sliders className="w-3 h-3" />
              <span>{controlsOpen ? 'Hide Sliders' : 'Try Sliders'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Animated SVG Plot */}
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-full max-h-[320px] select-none">
          <defs>
            <clipPath id="video-plot-sweep-clip">
              <rect x={padL} y={padT} width={plotW * sweepFraction} height={plotH} />
            </clipPath>
          </defs>

          {visual.showFringeStrip && (
            <g>
              <rect
                x={padL}
                y={10}
                width={plotW}
                height={26}
                rx={4}
                fill="#0F172A"
                stroke="#CBD5E1"
                strokeWidth="1"
              />
              {fringeBins.map((b, idx) => (
                <rect
                  key={idx}
                  x={b.x}
                  y={11}
                  width={b.w}
                  height={24}
                  fill="#38BDF8"
                  fillOpacity={Math.pow(b.intensity, 0.72)}
                />
              ))}
              <text
                x={padL + 8}
                y={27}
                fontSize="9.5"
                fontWeight="600"
                fill="#FFFFFF"
                opacity="0.85"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                SCREEN PATTERN
              </text>
            </g>
          )}

          <rect
            x={padL}
            y={padT}
            width={plotW}
            height={plotH}
            fill="#FFFFFF"
            stroke="#CBD5E1"
            strokeWidth="1"
          />

          {/* Grid & Axes */}
          {[0, 1, 2, 3, 4, 5, 6].map((i) => {
            const val = xMin + (i / 6) * (xMax - xMin);
            const sx = toSvgX(val);
            return (
              <g key={`x-${i}`}>
                <line
                  x1={sx}
                  y1={padT}
                  x2={sx}
                  y2={padT + plotH}
                  stroke={Math.abs(val) < 1e-4 ? '#94A3B8' : '#F1F5F9'}
                  strokeWidth={Math.abs(val) < 1e-4 ? 1.3 : 1}
                />
                <text
                  x={sx}
                  y={padT + plotH + 16}
                  textAnchor="middle"
                  fontSize="10.5"
                  fill="#64748B"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {val.toFixed(1).replace(/\.0$/, '')}
                </text>
              </g>
            );
          })}

          {[0, 1, 2, 3, 4].map((i) => {
            const val = yMin + (i / 4) * (yMax - yMin);
            const sy = toSvgY(val);
            return (
              <g key={`y-${i}`}>
                <line
                  x1={padL}
                  y1={sy}
                  x2={padL + plotW}
                  y2={sy}
                  stroke={Math.abs(val) < 1e-4 ? '#94A3B8' : '#F1F5F9'}
                  strokeWidth={Math.abs(val) < 1e-4 ? 1.3 : 1}
                />
                <text
                  x={padL - 8}
                  y={sy + 3.5}
                  textAnchor="end"
                  fontSize="10.5"
                  fill="#64748B"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {val.toFixed(1).replace(/\.0$/, '')}
                </text>
              </g>
            );
          })}

          {visual.xLabel && (
            <text
              x={padL + plotW / 2}
              y={H - 5}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="#475569"
            >
              {visual.xLabel}
            </text>
          )}
          {visual.yLabel && (
            <text
              x={15}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="11"
              fontWeight="600"
              fill="#475569"
              transform={`rotate(-90 15 ${padT + plotH / 2})`}
            >
              {visual.yLabel}
            </text>
          )}

          {/* Animated Sweep Curves */}
          <g clipPath="url(#video-plot-sweep-clip)">
            {sampledCurves.map(({ curve, d }, idx) => {
              const color = CURVE_COLORS[curve.tone ?? 'primary'];
              return (
                <g key={curve.id}>
                  {idx === 0 && !curve.dashed && d && (
                    <path
                      d={`${d} L ${toSvgX(xMax).toFixed(1)} ${toSvgY(yMin).toFixed(1)} L ${toSvgX(xMin).toFixed(1)} ${toSvgY(yMin).toFixed(1)} Z`}
                      fill={color}
                      fillOpacity="0.09"
                    />
                  )}
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={idx === 0 ? 2.6 : 1.8}
                    strokeDasharray={curve.dashed ? '6 4' : undefined}
                    strokeLinejoin="round"
                  />
                </g>
              );
            })}
          </g>

          {/* Collision-Staggered Peak Markers */}
          {computedMarkers.map((m) => {
            const focused = highlightSet.has(m.id);
            const labelY = padT + 6 + m.labelRow * 22;
            return (
              <g key={m.id}>
                <line
                  x1={m.sx}
                  y1={padT}
                  x2={m.sx}
                  y2={padT + plotH}
                  stroke={focused ? '#2563EB' : '#94A3B8'}
                  strokeWidth={focused ? 1.6 : 1}
                  strokeDasharray="4 3"
                />
                <circle
                  cx={m.sx}
                  cy={m.sy}
                  r={focused ? 5.5 : 4}
                  fill={focused ? '#2563EB' : '#FFFFFF'}
                  stroke="#2563EB"
                  strokeWidth="2"
                />
                <rect
                  x={m.boxX}
                  y={labelY}
                  width={m.boxW}
                  height={19}
                  rx={4}
                  fill={focused ? '#2563EB' : '#FFFFFF'}
                  stroke={focused ? '#2563EB' : '#CBD5E1'}
                  strokeWidth="1"
                />
                <text
                  x={m.boxX + m.boxW / 2}
                  y={labelY + 13}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fill={focused ? '#FFFFFF' : '#334155'}
                >
                  {m.labelText}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Optional On-Demand Interactive Sliders Drawer */}
      <AnimatePresence>
        {controlsOpen && sliders.length > 0 && (
          <motion.div
            initial={isMinimalMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={isMinimalMotion ? undefined : { opacity: 0, y: 8 }}
            transition={{ duration: 0.18 }}
            onClick={(e) => e.stopPropagation()}
            className="px-4 py-3 rounded-lg bg-white border border-[#CBD5E1] shadow-[0_8px_20px_-6px_rgba(15,23,42,0.12)] space-y-2 shrink-0"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-semibold text-[#0F172A]">
                Experiment with Variables
              </span>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    onResetParams();
                  }}
                  className="text-[11px] font-medium text-[#64748B] hover:text-[#2563EB] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={() => setControlsOpen(false)}
                  className="text-[#64748B] hover:text-[#0F172A] cursor-pointer"
                  aria-label="Close sliders"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {sliders.map((p) => {
                const currentVal = params[p.key] ?? p.defaultValue;
                return (
                  <label key={p.key} className="block space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-[#334155]">
                        {p.label}
                        {p.symbol ? ` (${p.symbol})` : ''}
                      </span>
                      <span className="font-mono-tabular font-semibold text-[#2563EB]">
                        {currentVal.toFixed(p.step < 0.1 ? 2 : p.step < 1 ? 1 : 0)}
                        {p.unit ? ` ${p.unit}` : ''}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={currentVal}
                      onChange={(e) =>
                        onParamChange(p.key, Number.parseFloat(e.target.value))
                      }
                      className="w-full accent-[#2563EB] h-1.5 bg-[#E2E8F0] rounded-lg cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============================================================================
// 3. EQUATION WALKTHROUGH — Clean Animated Formula Spotlight
// ============================================================================

function EquationVideoScene({
  visual,
  highlightSet,
  beatIndex,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  isMinimalMotion: boolean;
}) {
  const terms = visual.terms ?? [];
  const [manualTermId, setManualTermId] = useState<string | null>(null);

  // Follow the video automatically whenever the beat advances
  useEffect(() => {
    setManualTermId(null);
  }, [beatIndex]);

  const focusedTerm: SceneEquationTerm | null =
    (manualTermId ? terms.find((t) => t.id === manualTermId) : null) ??
    terms.find((t) => highlightSet.has(t.id)) ??
    terms[Math.min(beatIndex, Math.max(0, terms.length - 1))] ??
    null;

  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-5 px-4">
      {/* Centerpiece Formula (Full KaTeX Math Rendering) */}
      <motion.div
        initial={isMinimalMotion ? false : { opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.28 }}
        className="text-center space-y-4 w-full max-w-3xl"
      >
        {visual.formulaDisplay && (
          <MathBlock formula={visual.formulaDisplay} className="text-[#0F172A]" />
        )}

        <div className="flex items-center justify-center flex-wrap gap-2">
          {terms.map((term) => {
            const palette = getTone(term.tone);
            // Strictly highlight ONLY the single active term summarized in the spotlight card below
            const isSelected = focusedTerm?.id === term.id;
            return (
              <button
                key={term.id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  sfx.play('ui_click');
                  setManualTermId(term.id);
                }}
                className="px-3 py-1.5 rounded-md border transition-all cursor-pointer inline-flex items-center gap-2"
                style={{
                  backgroundColor: isSelected ? palette.fill : '#FFFFFF',
                  borderColor: isSelected ? palette.stroke : '#CBD5E1',
                  boxShadow: isSelected ? `0 0 0 2px ${palette.badgeBg}` : undefined,
                }}
              >
                <span className="text-[14px] font-semibold" style={{ color: palette.text }}>
                  <MathInline expr={term.symbol} />
                </span>
                <span className="text-[12.5px] font-medium text-[#0F172A]">{term.name}</span>
              </button>
            );
          })}
        </div>
      </motion.div>

      {/* Single Clean Animated Spotlight Card */}
      {focusedTerm && (
        <motion.div
          key={focusedTerm.id}
          initial={isMinimalMotion ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="w-full max-w-2xl bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-4"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className="px-2 py-0.5 rounded text-[13px] font-semibold"
                style={{
                  backgroundColor: getTone(focusedTerm.tone).fill,
                  color: getTone(focusedTerm.tone).text,
                }}
              >
                <MathInline expr={focusedTerm.symbol} />
              </span>
              <span className="text-[13px] font-semibold text-[#0F172A]">
                {focusedTerm.name}
              </span>
              {focusedTerm.unit && (
                <span className="text-[11px] font-mono-tabular text-[#64748B]">
                  [{focusedTerm.unit}]
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-[#334155] leading-relaxed">
              <MathText text={focusedTerm.role} />
            </p>
          </div>

          <div className="md:border-l md:border-[#E2E8F0] md:pl-4 space-y-1">
            <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#2563EB] font-mono-tabular">
              Scaling Effect
            </div>
            <p className="text-[12.5px] text-[#334155] leading-relaxed">
              <MathText
                text={
                  focusedTerm.increaseEffect ||
                  `Increasing ${focusedTerm.symbol} directly shifts the balance of the relationship.`
                }
              />
            </p>
          </div>
        </motion.div>
      )}

      {visual.workedSubstitution && (
        <div className="w-full max-w-3xl px-4 py-2.5 rounded-md bg-white border border-[#E2E8F0] flex items-start gap-2.5 text-[12.5px] text-[#0F172A]">
          <Sparkles className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1 leading-relaxed break-words">
            <MathText text={visual.workedSubstitution} />
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. COMPARE MATRIX — Animated Split-Screen Reveal
// ============================================================================

function CompareVideoScene({
  visual,
  highlightSet,
  beatIndex,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  isMinimalMotion: boolean;
}) {
  const columns = visual.columns ?? [];

  return (
    <div
      className={`w-full max-w-4xl mx-auto grid gap-4 items-stretch ${
        columns.length >= 3 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'
      }`}
    >
      {columns.map((col, idx) => {
        const palette = getTone(col.tone ?? 'primary');
        const focused = highlightSet.size === 0 || highlightSet.has(col.id);
        const revealed = idx <= beatIndex || focused;

        return (
          <motion.div
            key={col.id}
            initial={isMinimalMotion ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: revealed ? (focused ? 1 : 0.62) : 0.25, y: 0 }}
            transition={{ duration: 0.28 }}
            className="bg-white rounded-lg border flex flex-col overflow-hidden"
            style={{
              borderColor: focused ? palette.stroke : '#E2E8F0',
              borderWidth: focused ? 1.8 : 1,
            }}
          >
            <div className="h-1 w-full" style={{ backgroundColor: palette.stroke }} />
            <div className="p-4 flex-1 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <h4 className="text-[14px] font-bold text-[#0F172A]">{col.title}</h4>
                {col.tag && (
                  <span
                    className="text-[11px] font-semibold px-2 py-0.5 rounded shrink-0"
                    style={{ backgroundColor: palette.fill, color: palette.text }}
                  >
                    <MathText text={col.tag} />
                  </span>
                )}
              </div>

              <p className="text-[12.5px] text-[#475569] leading-relaxed">
                <MathText text={col.summary} />
              </p>

              {col.metrics && col.metrics.length > 0 && (
                <div className="space-y-2 pt-1">
                  {col.metrics.map((m, mIdx) => (
                    <div key={mIdx} className="space-y-1">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#475569] font-medium">{m.label}</span>
                        <span className="font-mono-tabular font-semibold text-[#0F172A]">
                          {m.display}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                        <motion.div
                          initial={isMinimalMotion ? false : { width: 0 }}
                          animate={{
                            width: revealed ? `${Math.max(5, Math.min(100, m.value))}%` : '0%',
                          }}
                          transition={{ duration: 0.55, ease: 'easeOut' }}
                          className="h-full rounded-full"
                          style={{ backgroundColor: palette.stroke }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <ul className="space-y-1.5 pt-2 border-t border-[#F1F5F9] mt-auto">
                {col.bullets.map((b, bIdx) => (
                  <li
                    key={bIdx}
                    className="text-[12px] text-[#334155] leading-snug flex items-start gap-2"
                  >
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: palette.stroke }}
                    />
                    <span>
                      <MathText text={b} />
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          </motion.div>
        );
      })}
    </div>
  );
}

// ============================================================================
// 5. TIMELINE SEQUENCE — Animated Progressive Storyboard Rail
// ============================================================================

function TimelineVideoScene({
  visual,
  highlightSet,
  beatIndex,
  beatProgress,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  beatProgress: number;
  isMinimalMotion: boolean;
}) {
  const stages = visual.stages ?? [];
  const trackFillPct =
    stages.length <= 1
      ? 100
      : Math.min(100, ((beatIndex + beatProgress) / Math.max(1, stages.length - 1)) * 100);

  return (
    <div className="w-full max-w-4xl mx-auto flex flex-col justify-center gap-5">
      {/* Animated Connecting Progress Rail */}
      <div className="relative px-4">
        <div className="h-1 bg-[#E2E8F0] rounded-full overflow-hidden">
          <div
            className="h-full bg-[#2563EB] rounded-full"
            style={{ width: `${trackFillPct}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
        {stages.map((st, idx) => {
          const palette = getTone(st.tone ?? 'primary');
          const isCurrent =
            highlightSet.has(st.id) || (highlightSet.size === 0 && idx === beatIndex);
          const isReached = idx <= beatIndex || isCurrent;

          return (
            <motion.div
              key={st.id}
              initial={isMinimalMotion ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: isReached ? 1 : 0.25, y: 0 }}
              transition={{ duration: 0.28 }}
              className="rounded-lg border p-4 flex flex-col gap-2 bg-white"
              style={{
                borderColor: isCurrent ? palette.stroke : '#E2E8F0',
                backgroundColor: isCurrent ? palette.fill : '#FFFFFF',
                borderWidth: isCurrent ? 1.8 : 1,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span
                  className="text-[11px] font-bold font-mono-tabular"
                  style={{ color: isCurrent ? palette.text : '#64748B' }}
                >
                  {st.stepLabel}
                </span>
                {st.stateBadge && (
                  <span
                    className="text-[10px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded"
                    style={{
                      backgroundColor: isCurrent ? '#FFFFFF' : '#F1F5F9',
                      color: isCurrent ? palette.text : '#475569',
                    }}
                  >
                    {st.stateBadge}
                  </span>
                )}
              </div>
              <h4 className="text-[13.5px] font-bold text-[#0F172A]">{st.title}</h4>
              <p className="text-[12px] text-[#334155] leading-relaxed">
                <MathText text={st.summary} />
              </p>
            </motion.div>
          );
        })}
      </div>

      {visual.conservedNote && (
        <div className="px-4 py-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex items-center gap-2.5 text-[12px] text-[#334155]">
          <span className="text-[10px] font-mono-tabular font-bold uppercase tracking-wider text-[#15803D] bg-[#F0FDF4] border border-[#BBF7D0] px-2 py-0.5 rounded shrink-0">
            Constant
          </span>
          <span>
            <MathText text={visual.conservedNote} />
          </span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. LAYERED ANATOMY — Animated Unfolding Stack
// ============================================================================

function LayeredVideoScene({
  visual,
  highlightSet,
  beatIndex,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  isMinimalMotion: boolean;
}) {
  const layers = visual.layers ?? [];
  const activeLayer: SceneLayer | null =
    layers.find((l) => highlightSet.has(l.id)) ??
    layers[Math.min(beatIndex, Math.max(0, layers.length - 1))] ??
    null;

  return (
    <div className="w-full max-w-3xl mx-auto flex flex-col justify-center gap-2.5">
      {layers.map((layer, idx) => {
        const palette = getTone(layer.tone);
        const isCurrent = activeLayer?.id === layer.id;
        const isReached = idx <= beatIndex || isCurrent;

        return (
          <motion.div
            key={layer.id}
            initial={isMinimalMotion ? false : { opacity: 0, x: -12 }}
            animate={{ opacity: isReached ? 1 : 0.25, x: 0 }}
            transition={{ duration: 0.28 }}
            className="rounded-lg border px-4 py-3 bg-white transition-colors"
            style={{
              backgroundColor: isCurrent ? palette.fill : '#FFFFFF',
              borderColor: isCurrent ? palette.stroke : '#E2E8F0',
              borderLeftWidth: 4,
              borderLeftColor: palette.stroke,
            }}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span
                  className="text-[11px] font-mono-tabular font-bold"
                  style={{ color: palette.text }}
                >
                  0{idx + 1}
                </span>
                <h4 className="text-[13.5px] font-bold text-[#0F172A]">{layer.label}</h4>
              </div>
              {layer.metric && (
                <span className="text-[11px] font-mono-tabular font-semibold text-[#475569]">
                  {layer.metric}
                </span>
              )}
            </div>
            <p className="text-[12.5px] text-[#334155] leading-relaxed mt-1">
              <MathText text={isCurrent && layer.detail ? layer.detail : layer.summary} />
            </p>
          </motion.div>
        );
      })}
    </div>
  );
}

// ============================================================================
// MASTER VIDEO STAGE — Clean Nordic Animated Video Frame
// ============================================================================

export function SceneVisualStage({
  sceneTitle,
  sceneNumber,
  visual,
  beats,
  activeBeat,
  beatIndex,
  beatProgress,
  params,
  onParamChange,
  onResetParams,
  isMinimalMotion,
  isPlaying,
}: SceneVisualStageProps) {
  const highlightSet = useMemo(
    () => new Set(activeBeat.highlightIds ?? []),
    [activeBeat.highlightIds],
  );

  return (
    <div className="relative flex-1 min-h-0 flex flex-col bg-[#F8FAFC] p-4 overflow-hidden">
      {/* Crisp Framed Video Viewport */}
      <div className="relative flex-1 min-h-0 bg-white border border-[#E2E8F0] rounded-xl shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col overflow-hidden">
        {/* Subtle Video Chapter Title Watermark */}
        <div className="px-6 pt-4 pb-1 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-[11px] font-mono-tabular font-bold text-[#2563EB] bg-[#EFF6FF] px-2 py-0.5 rounded shrink-0">
              0{sceneNumber}
            </span>
            <h3 className="text-[15px] font-bold text-[#0F172A] tracking-tight truncate">
              {sceneTitle}
            </h3>
          </div>
          {activeBeat.callout && (
            <motion.span
              key={activeBeat.id}
              initial={isMinimalMotion ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="text-[11.5px] font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#DBEAFE] px-2.5 py-0.5 rounded shrink-0"
            >
              <MathText text={activeBeat.callout} />
            </motion.span>
          )}
        </div>

        {/* Main Animated Visual Canvas */}
        <div className="flex-1 min-h-0 px-6 py-3 flex flex-col justify-center overflow-hidden">
          {visual.kind === 'mechanism' && (
            <MechanismVideoScene
              visual={visual}
              beats={beats}
              beatIndex={beatIndex}
              highlightSet={highlightSet}
              isMinimalMotion={isMinimalMotion}
              isPlaying={isPlaying}
            />
          )}

          {visual.kind === 'interactive_graph' && (
            <AnimatedGraphVideoScene
              visual={visual}
              highlightSet={highlightSet}
              beatIndex={beatIndex}
              beatProgress={beatProgress}
              params={params}
              onParamChange={onParamChange}
              onResetParams={onResetParams}
              isMinimalMotion={isMinimalMotion}
            />
          )}

          {visual.kind === 'equation_walkthrough' && (
            <EquationVideoScene
              visual={visual}
              highlightSet={highlightSet}
              beatIndex={beatIndex}
              isMinimalMotion={isMinimalMotion}
            />
          )}

          {visual.kind === 'compare_matrix' && (
            <CompareVideoScene
              visual={visual}
              highlightSet={highlightSet}
              beatIndex={beatIndex}
              isMinimalMotion={isMinimalMotion}
            />
          )}

          {visual.kind === 'timeline_sequence' && (
            <TimelineVideoScene
              visual={visual}
              highlightSet={highlightSet}
              beatIndex={beatIndex}
              beatProgress={beatProgress}
              isMinimalMotion={isMinimalMotion}
            />
          )}

          {visual.kind === 'layered_anatomy' && (
            <LayeredVideoScene
              visual={visual}
              highlightSet={highlightSet}
              beatIndex={beatIndex}
              isMinimalMotion={isMinimalMotion}
            />
          )}
        </div>

        {/* Clean Lower-Third Video Title Card (Zero truncation, smooth beat transition) */}
        <div className="px-6 py-3 bg-[#F8FAFC]/85 border-t border-[#E2E8F0] shrink-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeBeat.id}
              initial={isMinimalMotion ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={isMinimalMotion ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18 }}
              className="flex items-baseline gap-2.5"
            >
              <span className="text-[13px] font-bold text-[#0F172A] shrink-0">
                <MathText text={activeBeat.headline} />
              </span>
              <span className="text-[#CBD5E1] shrink-0">—</span>
              <p className="text-[12.5px] text-[#334155] leading-snug select-text">
                <MathText text={activeBeat.explanation} />
              </p>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
