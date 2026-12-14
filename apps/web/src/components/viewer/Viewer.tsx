import { useTranslation } from 'react-i18next';
import { Loader } from '@mantine/core';
import { useEffect, useRef, useState } from 'react';

import { buildLut, colorize } from '../../lib/palette';

export interface ViewState {
  zoom: number;
  panX: number;
  panY: number;
  brightness: number;
  contrast: number;
  invert: boolean;
}

export const DEFAULT_VIEW: ViewState = {
  zoom: 1,
  panX: 0,
  panY: 0,
  brightness: 1,
  contrast: 1,
  invert: false,
};
export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 8;

export const clampZoom = (z: number) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));

export function zoomAt(
  v: ViewState,
  nextZoom: number,
  mx: number,
  my: number,
  box: { w: number; h: number },
  nat: { w: number; h: number },
): ViewState {
  const fit = Math.min(box.w / nat.w, box.h / nat.h);
  const s0 = fit * v.zoom;
  const s1 = fit * nextZoom;
  const x0 = (box.w - nat.w * s0) / 2 + v.panX;
  const y0 = (box.h - nat.h * s0) / 2 + v.panY;
  const cx = (mx - x0) / s0;
  const cy = (my - y0) / s0;
  const x1 = mx - cx * s1;
  const y1 = my - cy * s1;
  return { ...v, zoom: nextZoom, panX: x1 - (box.w - nat.w * s1) / 2, panY: y1 - (box.h - nat.h * s1) / 2 };
}

const LUT = buildLut();

interface Props {
  src: string;
  alt: string;
  maskSrc?: string | null;
  maskOpacity?: number;
  view: ViewState;
  onView: (v: ViewState) => void;
  caption?: string;
  captionStrong?: boolean;
}

export function Viewer({ src, alt, maskSrc, maskOpacity = 0, view, onView, caption, captionStrong }: Props) {
  const { t } = useTranslation('study');
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [nat, setNat] = useState<{ w: number; h: number } | null>(null);
  const [error, setError] = useState(false);
  const [readyMask, setReadyMask] = useState<string | null>(null);
  const [maskError, setMaskError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!maskSrc) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      const c = canvas.current;
      if (cancelled || !c) return;
      c.width = img.naturalWidth;
      c.height = img.naturalHeight;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height);
      colorize(data.data, LUT);
      ctx.putImageData(data, 0, 0);
      setReadyMask(maskSrc);
      setMaskError(null);
    };
    img.onerror = () => {
      if (!cancelled) setMaskError(maskSrc);
    };
    img.src = maskSrc;
    return () => {
      cancelled = true;
    };
  }, [maskSrc]);

  useEffect(() => {
    const el = box.current;
    if (!el || !nat) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const v = viewRef.current;
      const next = clampZoom(v.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
      onView(zoomAt(v, next, e.clientX - r.left, e.clientY - r.top, { w: r.width, h: r.height }, nat));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [nat, onView]);

  const fit = nat && size.w && size.h ? Math.min(size.w / nat.w, size.h / nat.h) : 0;
  const scale = fit * view.zoom;
  const left = nat ? (size.w - nat.w * scale) / 2 + view.panX : 0;
  const top = nat ? (size.h - nat.h * scale) / 2 + view.panY : 0;
  const filter = `brightness(${view.brightness}) contrast(${view.contrast})${view.invert ? ' invert(1)' : ''}`;

  return (
    <figure
      style={{
        margin: 0,
        flex: '1 1 0',
        minWidth: 0,
        minHeight: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      }}
    >
      {caption && (
        <figcaption
          style={{
            fontSize: 13,
            color: captionStrong ? 'var(--ms-text)' : 'var(--ms-muted)',
            fontWeight: captionStrong ? 600 : 400,
          }}
        >
          {caption}
        </figcaption>
      )}
      <div
        ref={box}
        className="ms-viewer"
        role="img"
        aria-label={t('viewer.aria', { alt })}
        aria-keyshortcuts="+ - 0 I ArrowUp ArrowDown ArrowLeft ArrowRight"
        tabIndex={0}
        onKeyDown={(e) => {
          const v = viewRef.current;
          const step = 40;
          const keys: Record<string, () => ViewState> = {
            '+': () => ({ ...v, zoom: clampZoom(v.zoom * 1.25) }),
            '=': () => ({ ...v, zoom: clampZoom(v.zoom * 1.25) }),
            '-': () => ({ ...v, zoom: clampZoom(v.zoom / 1.25) }),
            '0': () => ({ ...DEFAULT_VIEW }),
            i: () => ({ ...v, invert: !v.invert }),
            I: () => ({ ...v, invert: !v.invert }),
            ArrowLeft: () => ({ ...v, panX: v.panX + step }),
            ArrowRight: () => ({ ...v, panX: v.panX - step }),
            ArrowUp: () => ({ ...v, panY: v.panY + step }),
            ArrowDown: () => ({ ...v, panY: v.panY - step }),
          };
          const f = keys[e.key];
          if (!f || e.ctrlKey || e.metaKey || e.altKey) return;
          e.preventDefault();
          onView(f());
        }}
        style={{ flex: 1, minHeight: 320, cursor: dragging ? 'grabbing' : 'grab', borderRadius: 6 }}
        onPointerDown={(e) => {
          (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, panX: view.panX, panY: view.panY };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          onView({ ...viewRef.current, panX: d.panX + e.clientX - d.x, panY: d.panY + e.clientY - d.y });
        }}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => onView({ ...view, zoom: 1, panX: 0, panY: 0 })}
      >
        <div
          className="ms-viewer-content"
          style={{
            width: nat?.w ?? 0,
            height: nat?.h ?? 0,
            transform: `translate(${left}px, ${top}px) scale(${scale || 0})`,
          }}
        >
          <img
            src={src}
            alt=""
            draggable={false}
            style={{ filter }}
            onLoad={(e) => {
              setNat({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
              setError(false);
            }}
            onError={() => setError(true)}
          />
          <canvas
            ref={canvas}
            aria-hidden
            style={{
              opacity: maskSrc && readyMask === maskSrc ? maskOpacity : 0,
              transition: 'opacity 120ms',
              pointerEvents: 'none',
            }}
          />
        </div>
        {!nat && !error && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Loader size="sm" />
          </div>
        )}
        {error && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: 'var(--ms-muted)',
            }}
          >
            {t('viewer.loadError')}
          </div>
        )}
        {maskSrc && maskError === maskSrc && (
          <span
            data-testid="mask-error"
            style={{
              position: 'absolute',
              left: 10,
              bottom: 8,
              fontSize: 12,
              color: '#FFB4A8',
              background: 'rgba(11, 15, 20, 0.8)',
              padding: '2px 8px',
              borderRadius: 6,
            }}
          >
            {t('viewer.maskError')}
          </span>
        )}
        {nat && (
          <span style={{ position: 'absolute', right: 10, bottom: 8, fontSize: 12, color: '#8C96A5' }}>
            {Math.round(view.zoom * 100)}%
          </span>
        )}
      </div>
    </figure>
  );
}
