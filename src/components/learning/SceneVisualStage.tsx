import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  Layers,
  RotateCcw,
  Sigma,
  Sliders,
  Sparkles,
  SplitSquareHorizontal,
  TrendingUp,
} from 'lucide-react';
import { motion } from 'motion/react';
import { sfx } from '../../audio/sfx';
import { evaluateMathExpression } from '../../lib/slideDeck';
import {
  SceneBeat,
  SceneEquationTerm,
  SceneLayer,
  SceneNode,
  SceneVisualKind,
  SceneVisualSpec,
  SceneVisualTone,
} from '../../types/domain';

interface SceneVisualStageProps {
  visual: SceneVisualSpec;
  activeBeat: SceneBeat;
  beatIndex: number;
  totalBeats: number;
  params: Record<string, number>;
  onParamChange: (key: string, value: number) => void;
  onResetParams: () => void;
  isMinimalMotion: boolean;
  isPlaying: boolean;
}

const TONE_PALETTE: Record<
  SceneVisualTone,
  { stroke: string; fill: string; softBg: string; text: string; badgeBg: string }
> = {
  primary: {
    stroke: '#2563EB',
    fill: '#EFF6FF',
    softBg: 'bg-[#EFF6FF]',
    text: '#1D4ED8',
    badgeBg: '#DBEAFE',
  },
  accent: {
    stroke: '#0284C7',
    fill: '#F0F9FF',
    softBg: 'bg-[#F0F9FF]',
    text: '#0369A1',
    badgeBg: '#E0F2FE',
  },
  positive: {
    stroke: '#16A34A',
    fill: '#F0FDF4',
    softBg: 'bg-[#F0FDF4]',
    text: '#15803D',
    badgeBg: '#DCFCE7',
  },
  caution: {
    stroke: '#D97706',
    fill: '#FFFBEB',
    softBg: 'bg-[#FFFBEB]',
    text: '#B45309',
    badgeBg: '#FEF3C7',
  },
  danger: {
    stroke: '#CA3431',
    fill: '#FEF2F2',
    softBg: 'bg-[#FEF2F2]',
    text: '#B91C1C',
    badgeBg: '#FEE2E2',
  },
  neutral: {
    stroke: '#475569',
    fill: '#F8FAFC',
    softBg: 'bg-[#F8FAFC]',
    text: '#334155',
    badgeBg: '#E2E8F0',
  },
};

function getTone(tone?: SceneVisualTone) {
  return TONE_PALETTE[tone ?? 'primary'] ?? TONE_PALETTE.primary;
}

const VISUAL_BADGE_META: Record<
  SceneVisualKind,
  { label: string; Icon: typeof Activity }
> = {
  mechanism: { label: 'Interactive System Model', Icon: GitBranch },
  interactive_graph: { label: 'Live Parameter Lab', Icon: Activity },
  equation_walkthrough: { label: 'Formula Anatomy', Icon: Sigma },
  compare_matrix: { label: 'Boundary Comparison', Icon: SplitSquareHorizontal },
  timeline_sequence: { label: 'Process Sequence', Icon: TrendingUp },
  layered_anatomy: { label: 'Structural Layers', Icon: Layers },
};

// ============================================================================
// 1. MECHANISM (Animated Directed Node-Edge System Diagram)
// ============================================================================

function computeNodePositions(nodes: SceneNode[]): Array<SceneNode & { px: number; py: number }> {
  const count = Math.max(1, nodes.length);
  return nodes.map((node, idx) => {
    let xPct = typeof node.x === 'number' ? node.x : NaN;
    let yPct = typeof node.y === 'number' ? node.y : NaN;

    if (!Number.isFinite(xPct) || !Number.isFinite(yPct)) {
      if (count <= 4) {
        xPct = count === 1 ? 50 : 14 + (idx / (count - 1)) * 72;
        yPct = count === 3 && idx === 1 ? 36 : count === 4 && idx % 2 === 1 ? 64 : 50;
      } else {
        const cols = Math.ceil(count / 2);
        const row = Math.floor(idx / cols);
        const col = idx % cols;
        xPct = cols === 1 ? 50 : 15 + (col / (cols - 1)) * 70;
        yPct = row === 0 ? 30 : 72;
      }
    }

    const clampedX = Math.max(12, Math.min(88, xPct));
    const clampedY = Math.max(18, Math.min(82, yPct));
    return {
      ...node,
      px: (clampedX / 100) * 800,
      py: (clampedY / 100) * 350,
    };
  });
}

function MechanismCanvas({
  visual,
  highlightSet,
  beatIndex,
  isMinimalMotion,
  isPlaying,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
  isMinimalMotion: boolean;
  isPlaying: boolean;
}) {
  const nodes = useMemo(() => computeNodePositions(visual.nodes ?? []), [visual.nodes]);
  const edges = visual.edges ?? [];
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);

  const nodeMap = useMemo(() => {
    const m = new Map<string, (typeof nodes)[number]>();
    nodes.forEach((n) => m.set(n.id, n));
    return m;
  }, [nodes]);

  const inspectedNode =
    (selectedNodeId ? nodeMap.get(selectedNodeId) : null) ??
    nodes.find((n) => highlightSet.has(n.id)) ??
    nodes[Math.min(beatIndex, nodes.length - 1)] ??
    null;

  return (
    <div className="w-full h-full flex flex-col justify-between gap-2 min-h-0">
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <svg
          viewBox="0 0 800 350"
          className="w-full h-full max-h-[340px] select-none"
          role="img"
          aria-label={visual.caption || 'Interactive system diagram'}
        >
          <defs>
            <marker
              id="nordic-arrow-active"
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
              id="nordic-arrow-muted"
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

          {/* Directed Edges + Animated Signal Pulses */}
          {edges.map((edge, idx) => {
            const from = nodeMap.get(edge.from);
            const to = nodeMap.get(edge.to);
            if (!from || !to) return null;

            const dx = to.px - from.px;
            const dy = to.py - from.py;
            const dist = Math.hypot(dx, dy) || 1;
            const ux = dx / dist;
            const uy = dy / dist;

            // Trim edge endpoints cleanly to box borders
            const padStart = 76;
            const padEnd = 80;
            const sx = from.px + ux * Math.min(padStart, dist * 0.35);
            const sy = from.py + uy * Math.min(34, dist * 0.35);
            const ex = to.px - ux * Math.min(padEnd, dist * 0.35);
            const ey = to.py - uy * Math.min(34, dist * 0.35);

            // Subtle orthogonal bend for aesthetics
            const mx = (sx + ex) / 2;
            const my = (sy + ey) / 2 - (Math.abs(dy) < 20 ? 18 : 0);
            const pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;

            const isEdgeActive =
              (edge.id && highlightSet.has(edge.id)) ||
              highlightSet.has(edge.from) ||
              highlightSet.has(edge.to) ||
              highlightSet.size === 0;

            const labelX = 0.25 * sx + 0.5 * mx + 0.25 * ex;
            const labelY = 0.25 * sy + 0.5 * my + 0.25 * ey - 8;

            return (
              <g key={edge.id || `${edge.from}-${edge.to}-${idx}`}>
                <path
                  d={pathD}
                  fill="none"
                  stroke={isEdgeActive ? '#2563EB' : '#CBD5E1'}
                  strokeWidth={isEdgeActive ? 2.4 : 1.6}
                  strokeDasharray={edge.dashed ? '6 5' : undefined}
                  markerEnd={
                    isEdgeActive ? 'url(#nordic-arrow-active)' : 'url(#nordic-arrow-muted)'
                  }
                  style={{ transition: 'stroke 240ms ease, stroke-width 240ms ease' }}
                />

                {/* Animated Travelling Pulse Particle along active edges */}
                {!isMinimalMotion && isEdgeActive && (edge.animated !== false || isPlaying) && (
                  <circle r="4" fill="#2563EB" opacity="0.9">
                    <animateMotion
                      dur={isPlaying ? '1.7s' : '2.8s'}
                      repeatCount="indefinite"
                      path={pathD}
                    />
                  </circle>
                )}

                {edge.label && (
                  <g transform={`translate(${labelX.toFixed(1)}, ${labelY.toFixed(1)})`}>
                    <rect
                      x={-(edge.label.length * 3.4 + 8)}
                      y={-10}
                      width={edge.label.length * 6.8 + 16}
                      height={18}
                      rx={4}
                      fill="#FFFFFF"
                      stroke={isEdgeActive ? '#BFDBFE' : '#E2E8F0'}
                      strokeWidth="1"
                    />
                    <text
                      textAnchor="middle"
                      y="2.5"
                      fontSize="10.5"
                      fontWeight="600"
                      fill={isEdgeActive ? '#1D4ED8' : '#64748B'}
                    >
                      {edge.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Interactive Nodes */}
          {nodes.map((node, idx) => {
            const palette = getTone(node.tone);
            const isHighlighted = highlightSet.has(node.id);
            const isInspected = inspectedNode?.id === node.id;
            const isRevealed = idx <= beatIndex || isHighlighted || highlightSet.size === 0;
            const boxW = 154;
            const boxH = 66;

            return (
              <g
                key={node.id}
                transform={`translate(${node.px}, ${node.py})`}
                onClick={() => {
                  sfx.play('ui_click');
                  setSelectedNodeId(node.id);
                }}
                className="cursor-pointer"
                style={{
                  opacity: isRevealed ? 1 : 0.48,
                  transition: 'opacity 250ms ease',
                }}
              >
                {/* Active Cobalt Focus Halo */}
                {isHighlighted && (
                  <rect
                    x={-boxW / 2 - 5}
                    y={-boxH / 2 - 5}
                    width={boxW + 10}
                    height={boxH + 10}
                    rx={12}
                    fill="none"
                    stroke={palette.stroke}
                    strokeWidth="2"
                    strokeOpacity="0.35"
                  />
                )}

                <rect
                  x={-boxW / 2}
                  y={-boxH / 2}
                  width={boxW}
                  height={boxH}
                  rx={8}
                  fill={isHighlighted || isInspected ? palette.fill : '#FFFFFF'}
                  stroke={isHighlighted || isInspected ? palette.stroke : '#CBD5E1'}
                  strokeWidth={isHighlighted ? 2.2 : isInspected ? 1.8 : 1.2}
                />

                {/* Top tone strip */}
                <rect
                  x={-boxW / 2 + 1}
                  y={-boxH / 2 + 1}
                  width={boxW - 2}
                  height={4}
                  rx={2}
                  fill={isHighlighted || isRevealed ? palette.stroke : '#CBD5E1'}
                />

                {node.sublabel && (
                  <text
                    x={0}
                    y={-11}
                    textAnchor="middle"
                    fontSize="9.5"
                    fontWeight="700"
                    fill={palette.text}
                    style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.04em' }}
                  >
                    {node.sublabel.toUpperCase().slice(0, 22)}
                  </text>
                )}

                <text
                  x={0}
                  y={node.sublabel ? 8 : 3}
                  textAnchor="middle"
                  fontSize="12.5"
                  fontWeight="700"
                  fill="#0F172A"
                >
                  {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                </text>

                <text
                  x={0}
                  y={23}
                  textAnchor="middle"
                  fontSize="9.5"
                  fill="#64748B"
                >
                  {isInspected ? 'Inspecting' : 'Click to inspect'}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Inline Node Inspector Footer */}
      {inspectedNode && (
        <div className="px-3.5 py-2.5 rounded-md bg-white border border-[#E2E8F0] flex items-start justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full shrink-0"
                style={{ backgroundColor: getTone(inspectedNode.tone).stroke }}
              />
              <span className="text-[12px] font-semibold text-[#0F172A]">
                {inspectedNode.label}
              </span>
              {inspectedNode.sublabel && (
                <span className="text-[10px] font-mono-tabular uppercase tracking-wider text-[#64748B]">
                  · {inspectedNode.sublabel}
                </span>
              )}
            </div>
            {inspectedNode.detail && (
              <p className="text-[12px] text-[#475569] mt-0.5 leading-snug select-text">
                {inspectedNode.detail}
              </p>
            )}
          </div>
          <span className="text-[10px] font-mono-tabular text-[#94A3B8] shrink-0">
            Click any node
          </span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 2. INTERACTIVE GRAPH / PARAMETER LAB (Live Sliders + Real-Time Math Curves)
// ============================================================================

const CURVE_COLORS = {
  primary: '#2563EB',
  accent: '#0284C7',
  positive: '#16A34A',
  caution: '#D97706',
};

function InteractiveGraphCanvas({
  visual,
  highlightSet,
  params,
  onParamChange,
  onResetParams,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  params: Record<string, number>;
  onParamChange: (key: string, value: number) => void;
  onResetParams: () => void;
}) {
  const xMin = visual.xMin ?? -3;
  const xMax = visual.xMax ?? 3;
  const yMin = visual.yMin ?? 0;
  const yMax = visual.yMax ?? 1.15;
  const curves = visual.curves ?? [];
  const markers = visual.markers ?? [];
  const sliders = visual.params ?? [];

  const [hoverX, setHoverX] = useState<number | null>(null);

  const W = 780;
  const H = visual.showFringeStrip ? 268 : 250;
  const padL = 52;
  const padR = 24;
  const padT = visual.showFringeStrip ? 48 : 20;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const toSvgX = (x: number) => padL + ((x - xMin) / Math.max(1e-6, xMax - xMin)) * plotW;
  const toSvgY = (y: number) =>
    padT + (1 - (y - yMin) / Math.max(1e-6, yMax - yMin)) * plotH;

  const sampledCurves = useMemo(() => {
    const N = 180;
    return curves.map((curve) => {
      const pts: Array<{ x: number; y: number; sx: number; sy: number }> = [];
      for (let i = 0; i <= N; i += 1) {
        const x = xMin + (i / N) * (xMax - xMin);
        const y = evaluateMathExpression(curve.expression, { ...params, x });
        if (Number.isFinite(y)) {
          const clampedY = Math.max(yMin - 0.5, Math.min(yMax + 0.5, y));
          pts.push({ x, y, sx: toSvgX(x), sy: toSvgY(clampedY) });
        }
      }
      const d = pts
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`)
        .join(' ');
      return { curve, pts, d };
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
        const labelText = m.label.slice(0, 14);
        const boxW = Math.max(66, labelText.length * 6.4 + 14);
        const sx = toSvgX(mx);
        const boxX = Math.max(padL + 2, Math.min(W - padR - boxW - 2, sx - boxW / 2));
        return {
          ...m,
          labelText,
          boxW,
          boxX,
          mx,
          my,
          sx,
          sy: toSvgY(my),
          labelRow: 0,
        };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null)
      .sort((a, b) => a.sx - b.sx);

    // Greedily stagger vertically so adjacent peak labels NEVER overlap at any slider value
    const rowRightEdge: number[] = [];
    for (const item of raw) {
      let placedRow = 0;
      while (placedRow < rowRightEdge.length && item.boxX < rowRightEdge[placedRow] + 6) {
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
    if (!Number.isFinite(val)) return null;
    return val;
  }, [visual.readoutFormula, params]);

  const hoverEval = useMemo(() => {
    if (hoverX === null || curves.length === 0) return null;
    const y = evaluateMathExpression(curves[0].expression, { ...params, x: hoverX });
    if (!Number.isFinite(y)) return null;
    return {
      x: hoverX,
      y,
      sx: toSvgX(hoverX),
      sy: toSvgY(Math.max(yMin, Math.min(yMax, y))),
    };
  }, [hoverX, curves, params, xMin, xMax, yMin, yMax]);

  const xTicks = 6;
  const yTicks = 4;

  return (
    <div className="w-full h-full flex flex-col justify-between gap-2.5 min-h-0">
      {/* Legend + Live Readout Strip */}
      <div className="flex items-center justify-between gap-3 flex-wrap shrink-0">
        <div className="flex items-center gap-3 flex-wrap">
          {curves.map((c) => (
            <div key={c.id} className="inline-flex items-center gap-1.5 text-[11px] text-[#334155]">
              <span
                className="w-3 h-0.5 rounded-full inline-block"
                style={{
                  backgroundColor: CURVE_COLORS[c.tone ?? 'primary'],
                  borderTop: c.dashed ? '2px dashed' : undefined,
                }}
              />
              <span className="font-medium">{c.label}</span>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {hoverEval && (
            <span className="text-[11px] font-mono-tabular text-[#475569] bg-white border border-[#E2E8F0] rounded px-2 py-0.5">
              x = {hoverEval.x.toFixed(2)}, y = {hoverEval.y.toFixed(2)}
            </span>
          )}
          {liveReadout !== null && (
            <span className="text-[11px] font-mono-tabular font-semibold text-[#1D4ED8] bg-[#EFF6FF] border border-[#BFDBFE] rounded px-2 py-0.5">
              {visual.readoutLabel || 'Output'}: {liveReadout.toFixed(2)}
              {visual.readoutUnit ? ` ${visual.readoutUnit}` : ''}
            </span>
          )}
        </div>
      </div>

      {/* Main Live SVG Plot */}
      <div className="flex-1 min-h-0 flex items-center justify-center">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="w-full h-full max-h-[275px] select-none cursor-crosshair"
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const svgX = ((e.clientX - rect.left) / rect.width) * W;
            if (svgX >= padL && svgX <= W - padR) {
              const domainX = xMin + ((svgX - padL) / plotW) * (xMax - xMin);
              setHoverX(domainX);
            } else {
              setHoverX(null);
            }
          }}
          onMouseLeave={() => setHoverX(null)}
        >
          <defs>
            <clipPath id="nordic-plot-clip">
              <rect x={padL} y={padT} width={plotW} height={plotH} />
            </clipPath>
          </defs>

          {/* Optional Optical / Intensity Fringe Strip */}
          {visual.showFringeStrip && (
            <g>
              <rect
                x={padL}
                y={10}
                width={plotW}
                height={24}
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
                  height={22}
                  fill="#38BDF8"
                  fillOpacity={Math.pow(b.intensity, 0.72)}
                />
              ))}
              <text
                x={padL + 6}
                y={25}
                fontSize="9.5"
                fontWeight="600"
                fill="#FFFFFF"
                opacity="0.85"
                style={{ fontFamily: 'var(--font-mono)' }}
              >
                LIVE SCREEN PATTERN
              </text>
            </g>
          )}

          {/* Plot Background */}
          <rect
            x={padL}
            y={padT}
            width={plotW}
            height={plotH}
            fill="#FFFFFF"
            stroke="#CBD5E1"
            strokeWidth="1"
          />

          {/* Gridlines */}
          {Array.from({ length: xTicks + 1 }).map((_, i) => {
            const val = xMin + (i / xTicks) * (xMax - xMin);
            const sx = toSvgX(val);
            return (
              <g key={`xg-${i}`}>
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
                  y={padT + plotH + 15}
                  textAnchor="middle"
                  fontSize="10"
                  fill="#64748B"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {val.toFixed(1).replace(/\.0$/, '')}
                </text>
              </g>
            );
          })}

          {Array.from({ length: yTicks + 1 }).map((_, i) => {
            const val = yMin + (i / yTicks) * (yMax - yMin);
            const sy = toSvgY(val);
            return (
              <g key={`yg-${i}`}>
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
                  fontSize="10"
                  fill="#64748B"
                  style={{ fontFamily: 'var(--font-mono)' }}
                >
                  {val.toFixed(1).replace(/\.0$/, '')}
                </text>
              </g>
            );
          })}

          {/* Axis Labels */}
          {visual.xLabel && (
            <text
              x={padL + plotW / 2}
              y={H - 4}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="600"
              fill="#475569"
            >
              {visual.xLabel}
            </text>
          )}
          {visual.yLabel && (
            <text
              x={14}
              y={padT + plotH / 2}
              textAnchor="middle"
              fontSize="10.5"
              fontWeight="600"
              fill="#475569"
              transform={`rotate(-90 14 ${padT + plotH / 2})`}
            >
              {visual.yLabel}
            </text>
          )}

          {/* Plotted Curves */}
          <g clipPath="url(#nordic-plot-clip)">
            {sampledCurves.map(({ curve, d }, idx) => {
              const color = CURVE_COLORS[curve.tone ?? 'primary'];
              const emphasized = highlightSet.size === 0 || highlightSet.has(curve.id) || idx === 0;
              return (
                <g key={curve.id}>
                  {idx === 0 && !curve.dashed && d && (
                    <path
                      d={`${d} L ${toSvgX(xMax).toFixed(1)} ${toSvgY(yMin).toFixed(1)} L ${toSvgX(xMin).toFixed(1)} ${toSvgY(yMin).toFixed(1)} Z`}
                      fill={color}
                      fillOpacity="0.08"
                    />
                  )}
                  <path
                    d={d}
                    fill="none"
                    stroke={color}
                    strokeWidth={emphasized ? 2.5 : 1.7}
                    strokeDasharray={curve.dashed ? '6 4' : undefined}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                </g>
              );
            })}
          </g>

          {/* Dynamic Annotated Markers (collision-staggered rows) */}
          {computedMarkers.map((m) => {
            const focused = highlightSet.has(m.id);
            const labelY = padT + 6 + m.labelRow * 21;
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
                  height={18}
                  rx={4}
                  fill={focused ? '#2563EB' : '#FFFFFF'}
                  stroke={focused ? '#2563EB' : '#CBD5E1'}
                  strokeWidth="1"
                />
                <text
                  x={m.boxX + m.boxW / 2}
                  y={labelY + 12.5}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="600"
                  fill={focused ? '#FFFFFF' : '#334155'}
                >
                  {m.labelText}
                </text>
              </g>
            );
          })}

          {/* Hover Inspection Crosshair */}
          {hoverEval && (
            <g pointerEvents="none">
              <line
                x1={hoverEval.sx}
                y1={padT}
                x2={hoverEval.sx}
                y2={padT + plotH}
                stroke="#0284C7"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              <circle
                cx={hoverEval.sx}
                cy={hoverEval.sy}
                r="4.5"
                fill="#0284C7"
                stroke="#FFFFFF"
                strokeWidth="1.8"
              />
            </g>
          )}
        </svg>
      </div>

      {/* Interactive Parameter Sliders Bar */}
      {sliders.length > 0 && (
        <div className="px-3.5 py-2.5 rounded-md bg-white border border-[#E2E8F0] space-y-2 shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold text-[#334155] inline-flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Interactive Controls — drag to explore live behaviour</span>
            </span>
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
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {sliders.map((p) => {
              const currentVal = params[p.key] ?? p.defaultValue;
              return (
                <label key={p.key} className="block space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-[#334155] truncate">
                      {p.label}
                      {p.symbol ? ` (${p.symbol})` : ''}
                    </span>
                    <span className="font-mono-tabular font-semibold text-[#2563EB] shrink-0">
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
                    onChange={(e) => onParamChange(p.key, Number.parseFloat(e.target.value))}
                    className="w-full accent-[#2563EB] h-1.5 bg-[#E2E8F0] rounded-lg cursor-pointer"
                  />
                </label>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 3. EQUATION WALKTHROUGH (Interactive Formula Anatomy + Sensitivity)
// ============================================================================

function EquationWalkthroughCanvas({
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
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const activeTerm: SceneEquationTerm | null =
    terms.find((t) => t.id === selectedId) ??
    terms.find((t) => highlightSet.has(t.id)) ??
    terms[Math.min(beatIndex, Math.max(0, terms.length - 1))] ??
    null;

  return (
    <div className="w-full h-full flex flex-col justify-center gap-4 min-h-0 py-1">
      {/* Centerpiece Formula Display */}
      <div className="bg-white border border-[#E2E8F0] rounded-lg px-5 py-4 text-center space-y-3">
        {visual.formulaDisplay && (
          <div className="text-[24px] md:text-[28px] font-bold text-[#0F172A] font-mono-tabular tracking-tight select-text">
            {visual.formulaDisplay}
          </div>
        )}

        {/* Clickable Interactive Term Tokens */}
        <div className="flex items-center justify-center flex-wrap gap-2">
          {terms.map((term) => {
            const palette = getTone(term.tone);
            const isHighlighted = highlightSet.has(term.id);
            const isSelected = activeTerm?.id === term.id;

            return (
              <motion.button
                key={term.id}
                type="button"
                whileTap={isMinimalMotion ? undefined : { scale: 0.97 }}
                onClick={() => {
                  sfx.play('ui_click');
                  setSelectedId(term.id);
                }}
                className="px-3 py-1.5 rounded-md border text-left transition-all cursor-pointer flex items-center gap-2"
                style={{
                  backgroundColor: isSelected || isHighlighted ? palette.fill : '#F8FAFC',
                  borderColor: isSelected || isHighlighted ? palette.stroke : '#CBD5E1',
                  boxShadow: isSelected ? `0 0 0 2px ${palette.badgeBg}` : undefined,
                }}
              >
                <span
                  className="text-[14px] font-bold font-mono-tabular"
                  style={{ color: palette.text }}
                >
                  {term.symbol}
                </span>
                <span className="text-[12px] font-medium text-[#0F172A]">{term.name}</span>
                {term.unit && (
                  <span className="text-[10px] font-mono-tabular text-[#64748B]">
                    [{term.unit}]
                  </span>
                )}
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* Focused Term Anatomy Card */}
      {activeTerm && (
        <motion.div
          key={activeTerm.id}
          initial={isMinimalMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="bg-white border border-[#E2E8F0] rounded-lg p-4 grid grid-cols-1 md:grid-cols-2 gap-3"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span
                className="px-2 py-0.5 rounded font-mono-tabular text-[12px] font-bold"
                style={{
                  backgroundColor: getTone(activeTerm.tone).fill,
                  color: getTone(activeTerm.tone).text,
                }}
              >
                {activeTerm.symbol}
              </span>
              <span className="text-[13px] font-semibold text-[#0F172A]">
                {activeTerm.name}
              </span>
              {activeTerm.unit && (
                <span className="text-[11px] font-mono-tabular text-[#64748B]">
                  ({activeTerm.unit})
                </span>
              )}
            </div>
            <p className="text-[12px] text-[#334155] leading-relaxed select-text">
              {activeTerm.role}
            </p>
          </div>

          <div className="md:border-l md:border-[#E2E8F0] md:pl-3.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-[#2563EB] font-mono-tabular">
              If You Increase {activeTerm.symbol}
            </div>
            <p className="text-[12px] text-[#334155] leading-relaxed select-text">
              {activeTerm.increaseEffect ||
                `Observe how scaling ${activeTerm.symbol} shifts the equilibrium of the relationship directly.`}
            </p>
          </div>
        </motion.div>
      )}

      {/* Optional Concrete Worked Substitution */}
      {visual.workedSubstitution && (
        <div className="px-3.5 py-2.5 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] flex items-center gap-2.5">
          <Sparkles className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
          <span className="text-[11px] font-semibold text-[#475569] shrink-0">Example:</span>
          <span className="text-[12px] font-mono-tabular text-[#0F172A] select-text">
            {visual.workedSubstitution}
          </span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 4. COMPARE MATRIX (Side-by-Side Visual Contrast & Boundary Cases)
// ============================================================================

function CompareMatrixCanvas({
  visual,
  highlightSet,
  isMinimalMotion,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  isMinimalMotion: boolean;
}) {
  const columns = visual.columns ?? [];

  return (
    <div
      className={`w-full h-full grid gap-3 items-stretch min-h-0 ${
        columns.length >= 3 ? 'grid-cols-1 md:grid-cols-3' : 'grid-cols-1 md:grid-cols-2'
      }`}
    >
      {columns.map((col) => {
        const palette = getTone(col.tone ?? 'primary');
        const focused = highlightSet.size === 0 || highlightSet.has(col.id);

        return (
          <motion.div
            key={col.id}
            animate={{ opacity: focused ? 1 : 0.52 }}
            transition={{ duration: isMinimalMotion ? 0 : 0.2 }}
            className="bg-white rounded-lg border flex flex-col overflow-hidden"
            style={{
              borderColor: focused ? palette.stroke : '#E2E8F0',
              borderWidth: focused ? 1.5 : 1,
            }}
          >
            <div className="h-1 w-full" style={{ backgroundColor: palette.stroke }} />
            <div className="p-3.5 flex-1 flex flex-col gap-2.5 min-h-0 overflow-y-auto">
              <div className="flex items-start justify-between gap-2">
                <h4 className="text-[13px] font-bold text-[#0F172A] leading-snug">
                  {col.title}
                </h4>
                {col.tag && (
                  <span
                    className="text-[10px] font-mono-tabular font-semibold px-1.5 py-0.5 rounded shrink-0"
                    style={{ backgroundColor: palette.fill, color: palette.text }}
                  >
                    {col.tag}
                  </span>
                )}
              </div>

              <p className="text-[12px] text-[#475569] leading-relaxed select-text">
                {col.summary}
              </p>

              {/* Animated Visual Metric Gauges */}
              {col.metrics && col.metrics.length > 0 && (
                <div className="space-y-1.5 pt-1">
                  {col.metrics.map((m, idx) => (
                    <div key={idx} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[10.5px]">
                        <span className="text-[#475569] font-medium">{m.label}</span>
                        <span className="font-mono-tabular font-semibold text-[#0F172A]">
                          {m.display}
                        </span>
                      </div>
                      <div className="h-1.5 w-full bg-[#F1F5F9] rounded-full overflow-hidden">
                        <motion.div
                          initial={isMinimalMotion ? false : { width: 0 }}
                          animate={{ width: `${Math.max(4, Math.min(100, m.value))}%` }}
                          transition={{ duration: 0.45, ease: 'easeOut' }}
                          className="h-full rounded-full"
                          style={{ backgroundColor: palette.stroke }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Key Points */}
              <ul className="space-y-1.5 pt-1 border-t border-[#F1F5F9] mt-auto">
                {col.bullets.map((b, idx) => (
                  <li
                    key={idx}
                    className="text-[11.5px] text-[#334155] leading-snug flex items-start gap-1.5 select-text"
                  >
                    <CheckCircle2
                      className="w-3.5 h-3.5 shrink-0 mt-0.5"
                      style={{ color: palette.stroke }}
                    />
                    <span>{b}</span>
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
// 5. TIMELINE SEQUENCE (Multi-Stage Causal Progression)
// ============================================================================

function TimelineSequenceCanvas({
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
  const stages = visual.stages ?? [];

  return (
    <div className="w-full h-full flex flex-col justify-center gap-4 min-h-0">
      {/* Animated Horizontal Stage Track */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5 items-stretch">
        {stages.map((st, idx) => {
          const palette = getTone(st.tone ?? 'primary');
          const isCurrent =
            highlightSet.has(st.id) || (highlightSet.size === 0 && idx === beatIndex);
          const isReached = idx <= beatIndex || isCurrent;

          return (
            <div key={st.id} className="relative flex items-stretch gap-2">
              <motion.div
                initial={isMinimalMotion ? false : { opacity: 0.5, y: 4 }}
                animate={{
                  opacity: isReached ? 1 : 0.45,
                  y: 0,
                }}
                transition={{ duration: 0.22 }}
                className="flex-1 bg-white rounded-lg border p-3.5 flex flex-col gap-2"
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
                <h4 className="text-[13px] font-bold text-[#0F172A] leading-snug">
                  {st.title}
                </h4>
                <p className="text-[12px] text-[#334155] leading-relaxed select-text">
                  {st.summary}
                </p>
              </motion.div>

              {idx < stages.length - 1 && (
                <div className="hidden lg:flex items-center shrink-0 text-[#94A3B8]">
                  <ArrowRight
                    className="w-4 h-4"
                    style={{ color: idx < beatIndex ? '#2563EB' : '#CBD5E1' }}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Conserved / Invariant Quantity Tracker */}
      {visual.conservedNote && (
        <div className="px-3.5 py-2 rounded-md bg-white border border-[#E2E8F0] flex items-center gap-2 text-[12px] text-[#334155]">
          <span className="text-[10px] font-mono-tabular font-semibold uppercase tracking-wider text-[#16A34A] bg-[#F0FDF4] border border-[#BBF7D0] px-1.5 py-0.5 rounded shrink-0">
            Invariant
          </span>
          <span className="select-text">{visual.conservedNote}</span>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// 6. LAYERED ANATOMY (Stacked or Concentric Interactive Structural Layers)
// ============================================================================

function LayeredAnatomyCanvas({
  visual,
  highlightSet,
  beatIndex,
}: {
  visual: SceneVisualSpec;
  highlightSet: Set<string>;
  beatIndex: number;
}) {
  const layers = visual.layers ?? [];
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const activeLayer: SceneLayer | null =
    layers.find((l) => l.id === selectedId) ??
    layers.find((l) => highlightSet.has(l.id)) ??
    layers[Math.min(beatIndex, Math.max(0, layers.length - 1))] ??
    null;

  return (
    <div className="w-full h-full grid grid-cols-1 md:grid-cols-12 gap-4 items-center min-h-0">
      {/* Left 7 cols: Interactive Visual Stack or Concentric Rings */}
      <div className="md:col-span-7 flex flex-col justify-center gap-1.5 min-h-0">
        {visual.layerStyle === 'concentric' ? (
          <svg viewBox="0 0 360 260" className="w-full max-h-[250px] select-none">
            {layers.map((layer, idx) => {
              const palette = getTone(layer.tone);
              const isSelected = activeLayer?.id === layer.id;
              const radius = 115 - idx * (85 / Math.max(1, layers.length));
              return (
                <g
                  key={layer.id}
                  onClick={() => {
                    sfx.play('ui_click');
                    setSelectedId(layer.id);
                  }}
                  className="cursor-pointer"
                >
                  <circle
                    cx={180}
                    cy={130}
                    r={Math.max(24, radius)}
                    fill={isSelected ? palette.fill : '#FFFFFF'}
                    stroke={isSelected ? palette.stroke : '#CBD5E1'}
                    strokeWidth={isSelected ? 2.4 : 1.3}
                  />
                  <text
                    x={180}
                    y={130 - Math.max(24, radius) + 16}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight="700"
                    fill={isSelected ? palette.text : '#334155'}
                  >
                    {layer.label}
                  </text>
                </g>
              );
            })}
          </svg>
        ) : (
          layers.map((layer, idx) => {
            const palette = getTone(layer.tone);
            const isSelected = activeLayer?.id === layer.id;
            const isBeatFocused = highlightSet.has(layer.id);

            return (
              <button
                key={layer.id}
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setSelectedId(layer.id);
                }}
                className="w-full px-3.5 py-2.5 rounded-md border text-left transition-all cursor-pointer flex items-center justify-between gap-3"
                style={{
                  backgroundColor: isSelected || isBeatFocused ? palette.fill : '#FFFFFF',
                  borderColor: isSelected || isBeatFocused ? palette.stroke : '#E2E8F0',
                  borderLeftWidth: 4,
                  borderLeftColor: palette.stroke,
                }}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-mono-tabular font-bold text-[#64748B]">
                      L{idx + 1}
                    </span>
                    <span className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                      {layer.label}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#475569] truncate mt-0.5">{layer.summary}</p>
                </div>
                {layer.metric && (
                  <span className="text-[10.5px] font-mono-tabular font-semibold text-[#334155] shrink-0">
                    {layer.metric}
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Right 5 cols: Active Layer Structural Inspector */}
      {activeLayer && (
        <div className="md:col-span-5 bg-white border border-[#E2E8F0] rounded-lg p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span
              className="text-[10px] font-mono-tabular font-bold uppercase tracking-wider px-2 py-0.5 rounded"
              style={{
                backgroundColor: getTone(activeLayer.tone).fill,
                color: getTone(activeLayer.tone).text,
              }}
            >
              Layer Detail
            </span>
            {activeLayer.metric && (
              <span className="text-[11px] font-mono-tabular text-[#64748B]">
                {activeLayer.metric}
              </span>
            )}
          </div>
          <h4 className="text-[14px] font-bold text-[#0F172A]">{activeLayer.label}</h4>
          <p className="text-[12px] text-[#475569] font-medium leading-snug">
            {activeLayer.summary}
          </p>
          <p className="text-[12px] text-[#334155] leading-relaxed pt-1 border-t border-[#F1F5F9] select-text">
            {activeLayer.detail}
          </p>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// MASTER SCENE VISUAL STAGE WRAPPER
// ============================================================================

export function SceneVisualStage({
  visual,
  activeBeat,
  beatIndex,
  totalBeats,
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

  const badge = VISUAL_BADGE_META[visual.kind] ?? VISUAL_BADGE_META.mechanism;
  const BadgeIcon = badge.Icon;

  return (
    <div
      className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-[#FAFBFD]"
      style={{
        backgroundImage:
          'radial-gradient(#CBD5E1 0.75px, transparent 0.75px)',
        backgroundSize: '20px 20px',
      }}
    >
      {/* Top Precision Telemetry Strip */}
      <div className="px-5 pt-3.5 pb-2 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2563EB] bg-white border border-[#DBEAFE] rounded px-2 py-0.5 shrink-0">
            <BadgeIcon className="w-3.5 h-3.5" />
            <span>{badge.label}</span>
          </span>
          {visual.caption && (
            <span className="text-[11.5px] text-[#64748B] truncate" title={visual.caption}>
              {visual.caption}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {activeBeat.callout && (
            <motion.div
              key={activeBeat.id}
              initial={isMinimalMotion ? false : { opacity: 0, x: 8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.2 }}
              className="px-2.5 py-0.5 rounded bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] font-semibold font-mono-tabular text-[#1D4ED8] max-w-[210px] truncate"
              title={activeBeat.callout}
            >
              {activeBeat.callout}
            </motion.div>
          )}
          <span className="text-[11px] font-mono-tabular text-[#64748B] bg-white border border-[#E2E8F0] rounded px-2 py-0.5 whitespace-nowrap">
            Beat {beatIndex + 1}/{totalBeats}
          </span>
        </div>
      </div>

      {/* Main Interactive Visual Canvas */}
      <div className="flex-1 min-h-0 px-5 pb-3 flex flex-col overflow-y-auto">
        {visual.kind === 'mechanism' && (
          <MechanismCanvas
            visual={visual}
            highlightSet={highlightSet}
            beatIndex={beatIndex}
            isMinimalMotion={isMinimalMotion}
            isPlaying={isPlaying}
          />
        )}

        {visual.kind === 'interactive_graph' && (
          <InteractiveGraphCanvas
            visual={visual}
            highlightSet={highlightSet}
            params={params}
            onParamChange={onParamChange}
            onResetParams={onResetParams}
          />
        )}

        {visual.kind === 'equation_walkthrough' && (
          <EquationWalkthroughCanvas
            visual={visual}
            highlightSet={highlightSet}
            beatIndex={beatIndex}
            isMinimalMotion={isMinimalMotion}
          />
        )}

        {visual.kind === 'compare_matrix' && (
          <CompareMatrixCanvas
            visual={visual}
            highlightSet={highlightSet}
            isMinimalMotion={isMinimalMotion}
          />
        )}

        {visual.kind === 'timeline_sequence' && (
          <TimelineSequenceCanvas
            visual={visual}
            highlightSet={highlightSet}
            beatIndex={beatIndex}
            isMinimalMotion={isMinimalMotion}
          />
        )}

        {visual.kind === 'layered_anatomy' && (
          <LayeredAnatomyCanvas
            visual={visual}
            highlightSet={highlightSet}
            beatIndex={beatIndex}
          />
        )}
      </div>
    </div>
  );
}
