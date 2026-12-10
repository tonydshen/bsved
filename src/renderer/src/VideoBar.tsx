import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { TRANSITIONS, type Clip, type TransitionKey } from '../../engine/types';
import type { Meta } from './Editor';
import { TRANSITION_LABELS, baseName, fileUrl, fmtTime } from './lib';

const TILE_W = 168;
const GAP_W = 56;
const STRIDE = TILE_W + GAP_W;
const HOLD_MS = 280;

interface Props {
  clips: Clip[];
  meta: Record<string, Meta>;
  defaultTransition: TransitionKey;
  selected: number | null;
  onSelect: (i: number | null) => void;
  /** Sum of the clips' own lengths. */
  totalSec: number;
  /** Length of the finished video (cards and overlapping transitions included). */
  finalSec: number;
  onAdd: () => void;
  onMove: (from: number, to: number) => void;
  onRemove: (i: number) => void;
  onTransition: (i: number, key: TransitionKey | undefined) => void;
}

/**
 * The video bar: a "+" (which sits after the last clip), the clips in order,
 * and a clickable ">" between each pair for the transition. Press and hold a
 * clip, then drag it left or right to move it.
 */
export function VideoBar(p: Props) {
  const { clips, meta } = p;
  const scroller = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; dx: number } | null>(null);
  // The transition list is drawn over the whole window (a portal), so the bar's scrolling can't clip it.
  const [picker, setPicker] = useState<{ index: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const latest = useRef(p);
  latest.current = p;

  // Close the transition list when clicking anywhere else.
  useEffect(() => {
    if (picker === null) return;
    const close = () => setPicker(null);
    const t = setTimeout(() => window.addEventListener('pointerdown', close, { once: true }), 0);
    return () => {
      clearTimeout(t);
      window.removeEventListener('pointerdown', close);
    };
  }, [picker]);

  const onPointerDown = (e: React.PointerEvent, from: number) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('.tile-x')) return;
    suppressClick.current = false;
    const startX = e.clientX;
    const startY = e.clientY;
    const box = scroller.current!;
    const startScroll = box.scrollLeft;
    let armed = false;
    let lastX = startX;
    let raf = 0;
    let to = from;

    const compute = () => {
      const dx = lastX - startX + (box.scrollLeft - startScroll);
      to = Math.max(0, Math.min(latest.current.clips.length - 1, from + Math.round(dx / STRIDE)));
      setDrag({ from, to, dx });
    };
    // Scroll the bar while the clip is held near its left or right edge.
    const autoScroll = () => {
      const r = box.getBoundingClientRect();
      if (lastX > r.right - 60) box.scrollLeft += 14;
      else if (lastX < r.left + 60) box.scrollLeft -= 14;
      compute();
      raf = requestAnimationFrame(autoScroll);
    };
    const timer = window.setTimeout(() => {
      armed = true;
      suppressClick.current = true;
      compute();
      raf = requestAnimationFrame(autoScroll);
    }, HOLD_MS);

    const move = (ev: PointerEvent) => {
      lastX = ev.clientX;
      // Moving before the hold time is up is not a drag: let it be a plain click.
      if (!armed && (Math.abs(ev.clientX - startX) > 6 || Math.abs(ev.clientY - startY) > 6)) clearTimeout(timer);
    };
    const up = () => {
      clearTimeout(timer);
      cancelAnimationFrame(raf);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (armed) {
        setDrag(null);
        if (to !== from) latest.current.onMove(from, to);
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const shift = (i: number) => {
    if (!drag || i === drag.from) return 0;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -STRIDE;
    if (drag.from > drag.to && i >= drag.to && i < drag.from) return STRIDE;
    return 0;
  };

  const renderPopover = (pk: { index: number; x: number; y: number }) => {
    const i = pk.index;
    const clip = clips[i];
    const effective = clip.transitionAfter ?? p.defaultTransition;
    const left = Math.max(8, Math.min(pk.x - 170, window.innerWidth - 348));
    const top = Math.max(8, Math.min(pk.y + 6, window.innerHeight - 300));
    return (
      <div className="popover" style={{ left, top }} onPointerDown={(e) => e.stopPropagation()}>
        <div className="poptitle">Transition after clip {i + 1}</div>
        <div className="popgrid">
          {TRANSITIONS.map((key) => (
            <button
              key={key}
              className={effective === key ? 'on' : ''}
              onClick={() => { p.onTransition(i, key); setPicker(null); }}
            >
              <span className="pi">{TRANSITION_LABELS[key].icon}</span> {TRANSITION_LABELS[key].label}
            </button>
          ))}
        </div>
        {clip.transitionAfter && (
          <button className="ghost popreset" onClick={() => { p.onTransition(i, undefined); setPicker(null); }}>
            Use the project default ({TRANSITION_LABELS[p.defaultTransition].label})
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="vbar" ref={scroller}>
      {clips.map((clip, i) => {
        const m = meta[clip.path];
        const dragging = drag?.from === i;
        const effective = clip.transitionAfter ?? p.defaultTransition;
        return (
          <div
            key={`${clip.path}-${i}`}
            className={`unit${dragging ? ' dragging' : ''}`}
            style={{ transform: dragging ? `translateX(${drag!.dx}px) scale(1.04)` : `translateX(${shift(i)}px)` }}
          >
            <div
              className={`tile${p.selected === i ? ' selected' : ''}${m?.status === 'missing' ? ' missing' : ''}`}
              onPointerDown={(e) => onPointerDown(e, i)}
              onClick={() => {
                if (suppressClick.current) return;
                p.onSelect(p.selected === i ? null : i);
              }}
              title="Click to add a caption. Press and hold, then drag to move."
            >
              {m?.thumb ? <img src={fileUrl(m.thumb)} draggable={false} alt="" /> : <div className="noimg">{m?.status === 'missing' ? '⚠' : '…'}</div>}
              <span className="badge">{i + 1}</span>
              {clip.text && <span className="cap-dot" title={clip.text}>Aa</span>}
              <button className="tile-x" title="Remove this clip" onClick={(e) => { e.stopPropagation(); p.onRemove(i); }}>✕</button>
              <div className="tname" title={clip.path}>{baseName(clip.path)}</div>
              <div className="tsub">{m?.status === 'missing' ? 'File not found' : m?.durationSec ? fmtTime(m.durationSec) : ''}</div>
            </div>

            {i < clips.length - 1 && (
              <div className="gap">
                <button
                  className={`tbtn${clip.transitionAfter ? ' custom' : ''}`}
                  disabled={!!drag}
                  title={`Transition: ${TRANSITION_LABELS[effective].label}${clip.transitionAfter ? '' : ' (default)'}. Click to change.`}
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    setPicker(picker?.index === i ? null : { index: i, x: r.left + r.width / 2, y: r.bottom });
                  }}
                >
                  <span className="tglyph">{TRANSITION_LABELS[effective].icon}</span>
                  <span className="tarrow">&gt;</span>
                </button>
              </div>
            )}
          </div>
        );
      })}

      {picker && clips[picker.index] && createPortal(renderPopover(picker), document.body)}

      <div className="unit">
        <button className={`addtile${clips.length === 0 ? ' first' : ''}`} onClick={p.onAdd} title="Add video clips">
          <span className="plus">+</span>
          <span>{clips.length === 0 ? 'Add your first video' : 'Add video'}</span>
          {clips.length > 0 && (
            <span className="addtotal" title={`The finished video will be about ${fmtTime(p.finalSec)} (cover, ending and overlapping transitions included)`}>
              {clips.length} clip{clips.length === 1 ? '' : 's'} · {fmtTime(p.totalSec)} so far
            </span>
          )}
        </button>
      </div>
    </div>
  );
}
