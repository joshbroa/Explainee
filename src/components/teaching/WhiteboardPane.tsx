import {
  forwardRef,
  MouseEvent,
  TouchEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeftRight,
  Eraser,
  Highlighter,
  Minus,
  Pencil,
  Square,
  Trash2,
  Undo2,
} from 'lucide-react';
import { sfx } from '../../audio/sfx';
import { NORDIC } from '../../theme/nordic';

export interface WhiteboardPoint {
  x: number;
  y: number;
}

export interface WhiteboardStroke {
  tool: 'pen' | 'highlighter' | 'eraser' | 'line' | 'rect';
  color: string;
  width: number;
  points: WhiteboardPoint[];
}

export interface WhiteboardHandle {
  exportSnapshotPngBase64: () => string | null;
}

const INK_SWATCHES = [
  { id: 'ink-slate', label: 'Charcoal Ink', hex: '#0F172A' },
  { id: 'ink-cobalt', label: 'Cobalt Ink', hex: '#2563EB' },
  { id: 'ink-teal', label: 'Teal Ink', hex: '#0D9488' },
  { id: 'ink-coral', label: 'Coral Ink', hex: '#E11D48' },
];

interface WhiteboardPaneProps {
  conceptLabel?: string;
  isPrimary: boolean;
  onSwapFocus: () => void;
  strokes: WhiteboardStroke[];
  setStrokes: React.Dispatch<React.SetStateAction<WhiteboardStroke[]>>;
}

const WORLD_W = 800;
const WORLD_H = 600;

function getViewportTransform(width: number, height: number) {
  // Uniform isotropic scale (identical on X and Y) so expanding/swapping NEVER stretches drawings
  const scale = Math.max(0.1, Math.min(width / WORLD_W, height / WORLD_H));
  const offsetX = (width - WORLD_W * scale) / 2;
  const offsetY = (height - WORLD_H * scale) / 2;
  return { scale, offsetX, offsetY };
}

export const WhiteboardPane = forwardRef<WhiteboardHandle, WhiteboardPaneProps>(
  function WhiteboardPane(
    { conceptLabel, isPrimary, onSwapFocus, strokes, setStrokes },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);

    const [tool, setTool] = useState<'pen' | 'highlighter' | 'line' | 'rect' | 'eraser'>('pen');
    const [inkColor, setInkColor] = useState(INK_SWATCHES[0].hex);
    const [canvasSize, setCanvasSize] = useState({ width: 520, height: 320 });

    const isDrawingRef = useRef(false);
    const currentStrokeRef = useRef<WhiteboardStroke | null>(null);

    // Expose automatic PNG snapshot capture (returns null when board is unedited/empty)
    useImperativeHandle(
      ref,
      () => ({
        exportSnapshotPngBase64: () => {
          if (strokes.length === 0) return null;
          const bg = bgCanvasRef.current;
          const fg = drawCanvasRef.current;
          if (!bg || !fg) return null;
          const merged = document.createElement('canvas');
          merged.width = bg.width;
          merged.height = bg.height;
          const ctx = merged.getContext('2d');
          if (!ctx) return null;
          ctx.drawImage(bg, 0, 0);
          ctx.drawImage(fg, 0, 0);
          return merged.toDataURL('image/png');
        },
      }),
      [strokes.length],
    );

    // Clean spoiler-free Nordic dotted whiteboard grid background
    const renderBackdrop = useCallback((ctx: CanvasRenderingContext2D, width: number, height: number) => {
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, width, height);

      ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
      const spacing = 20;
      for (let x = spacing; x < width; x += spacing) {
        for (let y = spacing; y < height; y += spacing) {
          ctx.beginPath();
          ctx.arc(x, y, 0.85, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }, []);

    const renderStrokes = useCallback(
      (ctx: CanvasRenderingContext2D, width: number, height: number, list: WhiteboardStroke[]) => {
        ctx.clearRect(0, 0, width, height);
        const { scale, offsetX, offsetY } = getViewportTransform(width, height);

        for (const stroke of list) {
          if (!stroke.points.length) continue;
          ctx.save();
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';

          if (stroke.tool === 'eraser') {
            ctx.globalCompositeOperation = 'destination-out';
            ctx.lineWidth = 22 * scale;
          } else if (stroke.tool === 'highlighter') {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = stroke.color;
            ctx.globalAlpha = 0.28;
            ctx.lineWidth = 18 * scale;
          } else {
            ctx.globalCompositeOperation = 'source-over';
            ctx.strokeStyle = stroke.color;
            ctx.lineWidth = Math.max(1.5, (stroke.width || 3) * scale);
          }

          if (stroke.tool === 'line' && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            ctx.beginPath();
            ctx.moveTo(offsetX + p0.x * scale, offsetY + p0.y * scale);
            ctx.lineTo(offsetX + p1.x * scale, offsetY + p1.y * scale);
            ctx.stroke();
          } else if (stroke.tool === 'rect' && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            ctx.strokeRect(
              offsetX + p0.x * scale,
              offsetY + p0.y * scale,
              (p1.x - p0.x) * scale,
              (p1.y - p0.y) * scale,
            );
          } else {
            ctx.beginPath();
            stroke.points.forEach((pt, idx) => {
              const x = offsetX + pt.x * scale;
              const y = offsetY + pt.y * scale;
              if (idx === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            });
            if (stroke.points.length === 1) {
              const x = offsetX + stroke.points[0].x * scale;
              const y = offsetY + stroke.points[0].y * scale;
              ctx.lineTo(x + 0.1, y + 0.1);
            }
            ctx.stroke();
          }

          ctx.restore();
        }
      },
      [],
    );

    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const { width, height } = entry.contentRect;
          if (width > 10 && height > 10) {
            setCanvasSize({ width: Math.floor(width), height: Math.floor(height) });
          }
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    useEffect(() => {
      const dpr = window.devicePixelRatio || 1;
      const { width, height } = canvasSize;

      [bgCanvasRef.current, drawCanvasRef.current].forEach((canvas) => {
        if (!canvas) return;
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      });

      const bgCtx = bgCanvasRef.current?.getContext('2d');
      if (bgCtx) {
        bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderBackdrop(bgCtx, width, height);
      }

      const drawCtx = drawCanvasRef.current?.getContext('2d');
      if (drawCtx) {
        drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderStrokes(drawCtx, width, height, strokes);
      }
    }, [canvasSize, strokes, renderBackdrop, renderStrokes]);

    const getWorldPoint = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ): WhiteboardPoint | null => {
      const canvas = drawCanvasRef.current;
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      const clientX = 'touches' in e ? e.touches[0]?.clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0]?.clientY : e.clientY;
      if (clientX === undefined || clientY === undefined) return null;
      const { scale, offsetX, offsetY } = getViewportTransform(rect.width, rect.height);
      return {
        x: (clientX - rect.left - offsetX) / scale,
        y: (clientY - rect.top - offsetY) / scale,
      };
    };

    const handleStart = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ) => {
      const pt = getWorldPoint(e);
      if (!pt) return;
      isDrawingRef.current = true;
      const next: WhiteboardStroke = {
        tool,
        color: inkColor,
        width: 3,
        points: [pt],
      };
      currentStrokeRef.current = next;
      const ctx = drawCanvasRef.current?.getContext('2d');
      if (ctx) renderStrokes(ctx, canvasSize.width, canvasSize.height, [...strokes, next]);
    };

    const handleMove = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ) => {
      if (!isDrawingRef.current || !currentStrokeRef.current) return;
      const pt = getWorldPoint(e);
      if (!pt) return;
      if (tool === 'line' || tool === 'rect') {
        currentStrokeRef.current.points = [currentStrokeRef.current.points[0], pt];
      } else {
        currentStrokeRef.current.points.push(pt);
      }
      const ctx = drawCanvasRef.current?.getContext('2d');
      if (ctx) {
        renderStrokes(ctx, canvasSize.width, canvasSize.height, [
          ...strokes,
          currentStrokeRef.current,
        ]);
      }
    };

    const handleEnd = () => {
      if (!isDrawingRef.current || !currentStrokeRef.current) return;
      isDrawingRef.current = false;
      const finished = currentStrokeRef.current;
      currentStrokeRef.current = null;
      setStrokes((prev) => [...prev, finished]);
    };

    return (
      <section className={`flex flex-col h-full w-full overflow-hidden ${NORDIC.pane}`}>
        {/* Compact Whiteboard Header (Spoiler-Free) */}
        <header
          className={`h-11 px-3.5 flex items-center justify-between shrink-0 ${NORDIC.paneHeader}`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <h2 className={`truncate ${NORDIC.paneHeadingClass}`}>Whiteboard</h2>
            {conceptLabel && (
              <span
                className={`px-2 py-0.5 text-[11px] font-medium whitespace-nowrap truncate max-w-[160px] font-mono-tabular ${NORDIC.equationTag}`}
              >
                {conceptLabel}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              sfx.play('ui_click');
              onSwapFocus();
            }}
            className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
            title={
              isPrimary
                ? 'Return Whiteboard to side pane'
                : 'Expand Whiteboard to primary focus'
            }
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{isPrimary ? 'Swap with Chat' : 'Expand Board'}</span>
          </button>
        </header>

        {/* Interactive Dual-Layer Canvas Surface */}
        <div
          ref={containerRef}
          className="relative flex-1 min-h-0 w-full bg-white overflow-hidden select-none"
        >
          <canvas
            ref={bgCanvasRef}
            className="absolute inset-0 block pointer-events-none"
          />
          <canvas
            ref={drawCanvasRef}
            onMouseDown={handleStart}
            onMouseMove={handleMove}
            onMouseUp={handleEnd}
            onMouseLeave={handleEnd}
            onTouchStart={handleStart}
            onTouchMove={handleMove}
            onTouchEnd={handleEnd}
            className={`absolute inset-0 block touch-none ${
              tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
            }`}
          />
        </div>

        {/* Docked Bottom Toolbar (ZERO manual attach/detach buttons) */}
        <div
          className={`h-10 px-3 flex items-center justify-between gap-2 shrink-0 ${NORDIC.toolbarSurface}`}
        >
          <div className="flex items-center gap-1">
            {(
              [
                { id: 'pen' as const, icon: Pencil, title: 'Freehand Pen' },
                { id: 'highlighter' as const, icon: Highlighter, title: 'Highlighter' },
                { id: 'line' as const, icon: Minus, title: 'Straight Line' },
                { id: 'rect' as const, icon: Square, title: 'Rectangle' },
                { id: 'eraser' as const, icon: Eraser, title: 'Eraser' },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTool(item.id)}
                  className={`h-7 w-7 inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                    tool === item.id ? NORDIC.toolbarActive : NORDIC.ghostBtn
                  }`}
                  title={item.title}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}

            <div className="w-[1px] h-4 bg-slate-300/80 mx-1" />

            <div className="flex items-center gap-1.5 px-0.5">
              {INK_SWATCHES.map((swatch) => {
                const active = tool !== 'eraser' && inkColor === swatch.hex;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => {
                      if (tool === 'eraser') setTool('pen');
                      setInkColor(swatch.hex);
                    }}
                    title={swatch.label}
                    className={`w-4 h-4 rounded-full transition-transform cursor-pointer ${
                      active ? 'scale-115 ring-2 ring-offset-2 ring-slate-500' : 'hover:scale-110'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  />
                );
              })}
            </div>

            <div className="w-[1px] h-4 bg-slate-300/80 mx-1" />

            <button
              type="button"
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
              disabled={strokes.length === 0}
              className={`h-7 w-7 inline-flex items-center justify-center rounded-md disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Undo last stroke"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setStrokes([])}
              disabled={strokes.length === 0}
              className={`h-7 w-7 inline-flex items-center justify-center rounded-md disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Clear board"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <span
            className={`text-[11px] truncate ${
              strokes.length > 0 ? 'text-[#2563EB] font-medium' : 'text-[#94A3B8]'
            }`}
          >
            {strokes.length > 0 ? 'Board included' : 'Draw to auto-include'}
          </span>
        </div>
      </section>
    );
  },
);
