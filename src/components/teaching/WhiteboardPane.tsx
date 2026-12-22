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
  Hand,
  Highlighter,
  Minus,
  Pencil,
  RotateCcw,
  Square,
  Trash2,
  Undo2,
  ZoomIn,
  ZoomOut,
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
  exportStrokesJson: () => string | null;
  resetView: () => void;
}

const INK_SWATCHES = [
  { id: 'ink-slate', label: 'Charcoal Ink', hex: '#0F172A' },
  { id: 'ink-cobalt', label: 'Cobalt Ink', hex: '#2563EB' },
  { id: 'ink-teal', label: 'Teal Ink', hex: '#0D9488' },
  { id: 'ink-coral', label: 'Coral Ink', hex: '#E11D48' },
];

type ToolId = 'pen' | 'highlighter' | 'line' | 'rect' | 'eraser' | 'pan';

interface WhiteboardPaneProps {
  conceptLabel?: string;
  isPrimary: boolean;
  onSwapFocus: () => void;
  strokes: WhiteboardStroke[];
  setStrokes: React.Dispatch<React.SetStateAction<WhiteboardStroke[]>>;
  statusNotice?: string | null;
}

const WORLD_W = 800;
const WORLD_H = 600;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 3.0;

function getViewportTransform(
  width: number,
  height: number,
  panX: number,
  panY: number,
  zoom: number,
) {
  // Uniform isotropic scale (identical on X and Y) so expanding/swapping NEVER stretches drawings
  const baseScale = Math.max(0.1, Math.min(width / WORLD_W, height / WORLD_H));
  const scale = baseScale * zoom;
  const offsetX = (width - WORLD_W * scale) / 2 + panX;
  const offsetY = (height - WORLD_H * scale) / 2 + panY;
  return { scale, offsetX, offsetY };
}

function drawStrokeList(
  ctx: CanvasRenderingContext2D,
  list: WhiteboardStroke[],
  scale: number,
  offsetX: number,
  offsetY: number,
) {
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
}

/**
 * Renders any WhiteboardStroke[] list offscreen into a crisp 800x600 PNG base64 string
 * (without interrupting the live UI). Used by Practice Mode to rasterize frozen 0:00
 * snapshot strokes and final submission strokes identically on submit.
 */
export function renderWhiteboardStrokesToPngBase64(
  strokes: WhiteboardStroke[],
): string | null {
  if (!strokes || strokes.length === 0) return null;
  if (typeof document === 'undefined') return null;
  const off = document.createElement('canvas');
  off.width = WORLD_W;
  off.height = WORLD_H;
  const ctx = off.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  // Subtle blueprint dot grid
  ctx.fillStyle = '#E2E8F0';
  for (let gx = 20; gx < WORLD_W; gx += 20) {
    for (let gy = 20; gy < WORLD_H; gy += 20) {
      ctx.fillRect(gx, gy, 1, 1);
    }
  }
  drawStrokeList(ctx, strokes, 1, 0, 0);
  const dataUrl = off.toDataURL('image/png');
  return dataUrl.split(',')[1] ?? null;
}

export const WhiteboardPane = forwardRef<WhiteboardHandle, WhiteboardPaneProps>(
  function WhiteboardPane(
    { conceptLabel, isPrimary, onSwapFocus, strokes, setStrokes, statusNotice },
    ref,
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);

    const [tool, setTool] = useState<ToolId>('pen');
    const [inkColor, setInkColor] = useState(INK_SWATCHES[0].hex);
    const [canvasSize, setCanvasSize] = useState({ width: 520, height: 320 });
    const [pan, setPan] = useState({ x: 0, y: 0 });
    const [zoom, setZoom] = useState(1);
    const [spaceHeld, setSpaceHeld] = useState(false);
    const [isPanning, setIsPanning] = useState(false);

    const isDrawingRef = useRef(false);
    const isPanningRef = useRef(false);
    const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(
      null,
    );
    const currentStrokeRef = useRef<WhiteboardStroke | null>(null);

    // Spacebar temporary pan shortcut (ignored while typing in an input/textarea)
    useEffect(() => {
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.code !== 'Space') return;
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        setSpaceHeld(true);
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.code === 'Space') setSpaceHeld(false);
      };
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      return () => {
        window.removeEventListener('keydown', onKeyDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, []);

    // Expose bounding-box-aware PNG snapshot + vector strokes JSON + resetView
    useImperativeHandle(
      ref,
      () => ({
        exportSnapshotPngBase64: () => {
          if (strokes.length === 0) return null;

          // Compute bounding box of all strokes so panned content is NEVER cropped
          let minX = 0;
          let minY = 0;
          let maxX = WORLD_W;
          let maxY = WORLD_H;

          let hasVisiblePts = false;
          for (const s of strokes) {
            if (s.tool === 'eraser') continue;
            for (const pt of s.points) {
              if (!hasVisiblePts) {
                minX = Math.min(0, pt.x - 40);
                minY = Math.min(0, pt.y - 40);
                maxX = Math.max(WORLD_W, pt.x + 40);
                maxY = Math.max(WORLD_H, pt.y + 40);
                hasVisiblePts = true;
              } else {
                minX = Math.min(minX, pt.x - 40);
                minY = Math.min(minY, pt.y - 40);
                maxX = Math.max(maxX, pt.x + 40);
                maxY = Math.max(maxY, pt.y + 40);
              }
            }
          }

          const worldSpanW = Math.max(200, maxX - minX);
          const worldSpanH = Math.max(150, maxY - minY);
          const maxOutDim = 1100;
          const exportScale = Math.min(
            1.4,
            maxOutDim / Math.max(worldSpanW, worldSpanH),
          );
          const outW = Math.max(320, Math.round(worldSpanW * exportScale));
          const outH = Math.max(240, Math.round(worldSpanH * exportScale));

          const merged = document.createElement('canvas');
          merged.width = outW;
          merged.height = outH;
          const ctx = merged.getContext('2d');
          if (!ctx) return null;

          // Crisp Nordic white background + subtle dot grid
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, outW, outH);
          ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
          const step = 24;
          for (let x = step; x < outW; x += step) {
            for (let y = step; y < outH; y += step) {
              ctx.beginPath();
              ctx.arc(x, y, 0.9, 0, Math.PI * 2);
              ctx.fill();
            }
          }

          // Render strokes onto an isolated layer so eraser doesn't punch through white background
          const fgLayer = document.createElement('canvas');
          fgLayer.width = outW;
          fgLayer.height = outH;
          const fgCtx = fgLayer.getContext('2d');
          if (!fgCtx) return null;

          drawStrokeList(
            fgCtx,
            strokes,
            exportScale,
            -minX * exportScale,
            -minY * exportScale,
          );
          ctx.drawImage(fgLayer, 0, 0);
          return merged.toDataURL('image/png');
        },
        exportStrokesJson: () => {
          if (strokes.length === 0) return null;
          return JSON.stringify(strokes);
        },
        resetView: () => {
          setPan({ x: 0, y: 0 });
          setZoom(1);
        },
      }),
      [strokes],
    );

    // Clean spoiler-free Nordic dotted whiteboard grid that pans & scales with zoom
    const renderBackdrop = useCallback(
      (
        ctx: CanvasRenderingContext2D,
        width: number,
        height: number,
        panX: number,
        panY: number,
        z: number,
      ) => {
        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);

        ctx.fillStyle = 'rgba(148, 163, 184, 0.30)';
        const spacing = Math.max(10, Math.min(48, 20 * z));
        const startX = ((panX % spacing) + spacing) % spacing;
        const startY = ((panY % spacing) + spacing) % spacing;
        for (let x = startX; x < width; x += spacing) {
          for (let y = startY; y < height; y += spacing) {
            ctx.beginPath();
            ctx.arc(x, y, 0.85, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      },
      [],
    );

    const renderStrokes = useCallback(
      (
        ctx: CanvasRenderingContext2D,
        width: number,
        height: number,
        list: WhiteboardStroke[],
        panX: number,
        panY: number,
        z: number,
      ) => {
        ctx.clearRect(0, 0, width, height);
        const { scale, offsetX, offsetY } = getViewportTransform(
          width,
          height,
          panX,
          panY,
          z,
        );
        drawStrokeList(ctx, list, scale, offsetX, offsetY);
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
        renderBackdrop(bgCtx, width, height, pan.x, pan.y, zoom);
      }

      const drawCtx = drawCanvasRef.current?.getContext('2d');
      if (drawCtx) {
        drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderStrokes(drawCtx, width, height, strokes, pan.x, pan.y, zoom);
      }
    }, [canvasSize, strokes, pan, zoom, renderBackdrop, renderStrokes]);

    const applyZoomAtPoint = useCallback(
      (nextZoomRaw: number, focusX: number, focusY: number) => {
        const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoomRaw));
        const { width, height } = canvasSize;
        const oldT = getViewportTransform(width, height, pan.x, pan.y, zoom);
        const worldX = (focusX - oldT.offsetX) / oldT.scale;
        const worldY = (focusY - oldT.offsetY) / oldT.scale;

        const baseScale = Math.max(0.1, Math.min(width / WORLD_W, height / WORLD_H));
        const newScale = baseScale * clamped;
        const centeredX = (width - WORLD_W * newScale) / 2;
        const centeredY = (height - WORLD_H * newScale) / 2;

        setZoom(clamped);
        setPan({
          x: focusX - worldX * newScale - centeredX,
          y: focusY - worldY * newScale - centeredY,
        });
      },
      [canvasSize, pan.x, pan.y, zoom],
    );

    const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const focusX = e.clientX - rect.left;
      const focusY = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      applyZoomAtPoint(zoom * factor, focusX, focusY);
    };

    const getClientCoords = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ): { clientX: number; clientY: number } | null => {
      const clientX = 'touches' in e ? e.touches[0]?.clientX : e.clientX;
      const clientY = 'touches' in e ? e.touches[0]?.clientY : e.clientY;
      if (clientX === undefined || clientY === undefined) return null;
      return { clientX, clientY };
    };

    const getWorldPoint = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ): WhiteboardPoint | null => {
      const canvas = drawCanvasRef.current;
      if (!canvas) return null;
      const coords = getClientCoords(e);
      if (!coords) return null;
      const rect = canvas.getBoundingClientRect();
      const { scale, offsetX, offsetY } = getViewportTransform(
        rect.width,
        rect.height,
        pan.x,
        pan.y,
        zoom,
      );
      return {
        x: (coords.clientX - rect.left - offsetX) / scale,
        y: (coords.clientY - rect.top - offsetY) / scale,
      };
    };

    const handleStart = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ) => {
      const isMiddleClick = !('touches' in e) && e.button === 1;
      const shouldPan = tool === 'pan' || spaceHeld || isMiddleClick;

      if (shouldPan) {
        const coords = getClientCoords(e);
        if (!coords) return;
        if (isMiddleClick) e.preventDefault();
        isPanningRef.current = true;
        setIsPanning(true);
        panStartRef.current = {
          clientX: coords.clientX,
          clientY: coords.clientY,
          panX: pan.x,
          panY: pan.y,
        };
        return;
      }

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
      if (ctx) {
        renderStrokes(
          ctx,
          canvasSize.width,
          canvasSize.height,
          [...strokes, next],
          pan.x,
          pan.y,
          zoom,
        );
      }
    };

    const handleMove = (
      e: MouseEvent<HTMLCanvasElement> | TouchEvent<HTMLCanvasElement>,
    ) => {
      if (isPanningRef.current && panStartRef.current) {
        const coords = getClientCoords(e);
        if (!coords) return;
        const dx = coords.clientX - panStartRef.current.clientX;
        const dy = coords.clientY - panStartRef.current.clientY;
        setPan({
          x: panStartRef.current.panX + dx,
          y: panStartRef.current.panY + dy,
        });
        return;
      }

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
        renderStrokes(
          ctx,
          canvasSize.width,
          canvasSize.height,
          [...strokes, currentStrokeRef.current],
          pan.x,
          pan.y,
          zoom,
        );
      }
    };

    const handleEnd = () => {
      if (isPanningRef.current) {
        isPanningRef.current = false;
        setIsPanning(false);
        panStartRef.current = null;
        return;
      }
      if (!isDrawingRef.current || !currentStrokeRef.current) return;
      isDrawingRef.current = false;
      const finished = currentStrokeRef.current;
      currentStrokeRef.current = null;
      setStrokes((prev) => [...prev, finished]);
    };

    const isViewModified =
      Math.abs(pan.x) > 1 || Math.abs(pan.y) > 1 || Math.abs(zoom - 1) > 0.01;
    const cursorClass =
      tool === 'pan' || spaceHeld
        ? isPanning
          ? 'cursor-grabbing'
          : 'cursor-grab'
        : tool === 'eraser'
          ? 'cursor-cell'
          : 'cursor-crosshair';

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
            {statusNotice && (
              <span className="text-[11px] font-medium text-[#2563EB] truncate">
                {statusNotice}
              </span>
            )}
          </div>

          {!isPrimary && (
            <button
              type="button"
              onClick={() => {
                sfx.play('ui_click');
                onSwapFocus();
              }}
              className={`h-7 px-2.5 inline-flex items-center gap-1.5 text-[12px] font-medium shrink-0 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Expand Whiteboard to primary focus"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Expand Board</span>
            </button>
          )}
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
            onWheel={handleWheel}
            onTouchStart={handleStart}
            onTouchMove={handleMove}
            onTouchEnd={handleEnd}
            onAuxClick={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            className={`absolute inset-0 block touch-none ${cursorClass}`}
          />
        </div>

        {/* Docked Bottom Toolbar (ZERO manual attach/detach buttons; wraps cleanly in narrow panes) */}
        <div
          className={`min-h-10 py-1.5 px-2.5 flex flex-wrap items-center justify-between gap-1.5 shrink-0 select-none ${NORDIC.toolbarSurface}`}
        >
          <div className="flex flex-wrap items-center gap-0.5">
            {(
              [
                { id: 'pen', icon: Pencil, title: 'Pen' },
                { id: 'highlighter', icon: Highlighter, title: 'Highlighter' },
                { id: 'line', icon: Minus, title: 'Straight Line' },
                { id: 'rect', icon: Square, title: 'Rectangle' },
                { id: 'eraser', icon: Eraser, title: 'Eraser' },
                { id: 'pan', icon: Hand, title: 'Pan Canvas (or hold Space / Middle-click drag)' },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    sfx.play('ui_click');
                    setTool(item.id);
                  }}
                  className={`h-7 w-7 inline-flex items-center justify-center rounded-md transition-colors cursor-pointer ${
                    active ? NORDIC.toolbarActive : NORDIC.ghostBtn
                  }`}
                  title={item.title}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}

            <div className="w-[1px] h-4 bg-[#E2E8F0] mx-1" />

            <div className="flex items-center gap-1">
              {INK_SWATCHES.map((swatch) => {
                const selected = inkColor === swatch.hex && tool !== 'eraser' && tool !== 'pan';
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    onClick={() => {
                      sfx.play('ui_click');
                      setInkColor(swatch.hex);
                      if (tool === 'eraser' || tool === 'pan') setTool('pen');
                    }}
                    className={`w-3.5 h-3.5 rounded-full transition-transform cursor-pointer ${
                      selected
                        ? 'ring-2 ring-offset-1 ring-[#0F172A] scale-110'
                        : 'hover:scale-110'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                    title={swatch.label}
                  />
                );
              })}
            </div>

            <div className="w-[1px] h-4 bg-[#E2E8F0] mx-1" />

            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => {
                sfx.play('ui_click');
                setStrokes((prev) => prev.slice(0, -1));
              }}
              className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Undo stroke"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={strokes.length === 0}
              onClick={() => {
                sfx.play('ui_click');
                setStrokes([]);
                setPan({ x: 0, y: 0 });
                setZoom(1);
              }}
              className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Clear board"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            <div className="w-[1px] h-4 bg-[#E2E8F0] mx-1" />

            <button
              type="button"
              disabled={zoom <= MIN_ZOOM + 0.01}
              onClick={() => {
                sfx.play('ui_click');
                applyZoomAtPoint(
                  zoom / 1.25,
                  canvasSize.width / 2,
                  canvasSize.height / 2,
                );
              }}
              className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Zoom out (or scroll wheel down)"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <span
              className="text-[10px] font-mono-tabular text-[#475569] min-w-[32px] text-center"
              title="Whiteboard zoom level"
            >
              {Math.round(zoom * 100)}%
            </span>

            <button
              type="button"
              disabled={zoom >= MAX_ZOOM - 0.01}
              onClick={() => {
                sfx.play('ui_click');
                applyZoomAtPoint(
                  zoom * 1.25,
                  canvasSize.width / 2,
                  canvasSize.height / 2,
                );
              }}
              className={`h-7 w-7 inline-flex items-center justify-center disabled:opacity-35 cursor-pointer ${NORDIC.ghostBtn}`}
              title="Zoom in (or scroll wheel up)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {isViewModified && (
              <button
                type="button"
                onClick={() => {
                  sfx.play('ui_click');
                  setPan({ x: 0, y: 0 });
                  setZoom(1);
                }}
                className={`h-7 w-7 inline-flex items-center justify-center cursor-pointer ${NORDIC.ghostBtn}`}
                title="Reset pan and zoom"
                aria-label="Reset pan and zoom"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {isPrimary && (
            <span
              className={`text-[11px] font-medium truncate ${
                strokes.length > 0 ? 'text-[#2563EB]' : 'text-[#94A3B8]'
              }`}
              title="Whiteboard edits are automatically included when you send a reply"
            >
              {strokes.length > 0 ? 'Board included' : 'Draw to auto-include'}
            </span>
          )}
        </div>
      </section>
    );
  },
);
