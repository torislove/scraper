/**
 * hud/SectorRadar.jsx
 * Lightweight HTML5 canvas sector grid. Each tile is a zone:
 *  slate (queued) -> pulsing cyan (scanning) -> emerald (captured)
 *  -> amber (retry/empty). Hover shows zone name + leads extracted.
 * Redraws are throttled to ~10fps and only when props change, so the
 * 60fps budget stays intact even during heavy lead streaming.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const COLORS = {
  queued: '#cbd5e1',
  scanning: '#0891b2',
  captured: '#059669',
  retry: '#d97706'
};

/** Build a deterministic tile state array from live progress numbers. */
function buildTiles(total, done, activeName, recentZones) {
  const zones = [];
  const recent = Array.isArray(recentZones) ? recentZones : [];
  const recentMap = new Map(recent.map((z) => [String(z.name || z.zone || z), z]));
  for (let i = 0; i < total; i += 1) {
    let state = 'queued';
    if (i < done) state = 'captured';
    zones.push({ i, state, name: `Sector ${String(i + 1).padStart(3, '0')}`, leads: 0 });
  }
  if (activeName) {
    const idx = zones.findIndex((z) => z.state === 'queued');
    if (idx >= 0) {
      zones[idx] = { ...zones[idx], state: 'scanning', name: activeName };
    }
  }
  for (const [name, z] of recentMap) {
    const tile = zones.find((t) => t.name === name || String(t.i) === name);
    if (tile) tile.leads = Number(z.leads || z.count || 0);
  }
  return zones;
}

export default function SectorRadar({ total, done, activeName, recentZones }) {
  const canvasRef = useRef(null);
  const [tip, setTip] = useState(null);
  const tilesRef = useRef([]);
  const phaseRef = useRef(0);

  const totalSafe = Math.max(0, Number(total || 0));
  const doneSafe = Math.min(totalSafe, Math.max(0, Number(done || 0)));
  const cols = useMemo(() => {
    if (totalSafe <= 0) return 1;
    return Math.min(24, Math.max(8, Math.ceil(Math.sqrt(totalSafe))));
  }, [totalSafe]);

  const tiles = useMemo(
    () => buildTiles(totalSafe, doneSafe, activeName, recentZones),
    [totalSafe, doneSafe, activeName, recentZones]
  );
  tilesRef.current = tiles;

  const draw = useCallback((phase) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const tilesNow = tilesRef.current;
    const rows = Math.max(1, Math.ceil(tilesNow.length / cols));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = canvas.clientWidth || 280;
    const cssH = rows * 16 + 4;
    if (canvas.width !== cssW * dpr || canvas.height !== cssH * dpr) {
      canvas.width = cssW * dpr;
      canvas.height = cssH * dpr;
      canvas.style.height = `${cssH}px`;
    }
    const g = canvas.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, cssW, cssH);
    const gap = 3;
    const tw = (cssW - gap * (cols - 1)) / cols;
    for (let i = 0; i < tilesNow.length; i += 1) {
      const t = tilesNow[i];
      const x = (i % cols) * (tw + gap);
      const y = Math.floor(i / cols) * 16;
      let color = COLORS[t.state];
      if (t.state === 'scanning') {
        const pulse = 0.55 + 0.45 * Math.sin(phase * 2.2 + i);
        g.globalAlpha = 0.55 + pulse * 0.45;
      }
      g.fillStyle = color;
      g.fillRect(x, y, tw, 13);
      g.globalAlpha = 1;
      if (t.state === 'captured') {
        g.fillStyle = 'rgba(255,255,255,0.35)';
        g.fillRect(x, y, tw, 4);
      }
    }
  }, [cols]);

  useEffect(() => {
    let raf = 0;
    let last = 0;
    const loop = (t) => {
      raf = requestAnimationFrame(loop);
      if (t - last < 100) return; // 10fps is plenty for a tile radar
      last = t;
      phaseRef.current += 0.25;
      draw(phaseRef.current);
    };
    raf = requestAnimationFrame(loop);
    const onResize = () => draw(phaseRef.current);
    window.addEventListener('resize', onResize);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); };
  }, [draw]);

  useEffect(() => { draw(phaseRef.current); }, [tiles, draw]);

  const onMove = useCallback((e) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const gap = 3;
    const tw = (rect.width - gap * (cols - 1)) / cols;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const col = Math.floor(x / (tw + gap));
    const row = Math.floor(y / 16);
    const idx = row * cols + col;
    const t = tilesRef.current[idx];
    if (!t || x - col * (tw + gap) > tw) { setTip(null); return; }
    setTip({ x: Math.min(x, rect.width - 180), y: y + 14, tile: t });
  }, [cols]);

  const pct = totalSafe > 0 ? ((doneSafe / totalSafe) * 100).toFixed(1) : '0.0';

  return (
    <div className="hud-radar">
      {totalSafe <= 0 ? (
        <div className="hud-empty" style={{ padding: '22px 12px' }}>
          NO ACTIVE OPERATION — deploy a sweep to light up the sector grid.
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          onMouseMove={onMove}
          onMouseLeave={() => setTip(null)}
          aria-label={`Sector radar: ${doneSafe} of ${totalSafe} captured`}
        />
      )}
      <div className="hud-radar__legend">
        <span><i style={{ background: COLORS.queued }} /> Queued</span>
        <span><i style={{ background: COLORS.scanning }} /> Scanning</span>
        <span><i style={{ background: COLORS.captured }} /> Captured</span>
        <span><i style={{ background: COLORS.retry }} /> Retry</span>
      </div>
      {totalSafe > 0 && (
        <div className="hud-mono" style={{ fontSize: 10.5, color: 'var(--hud-muted)', marginTop: 8 }}>
          {doneSafe}/{totalSafe} SECTORS — {pct}%
        </div>
      )}
      {tip && (
        <div className="hud-radar__tooltip" style={{ left: tip.x, top: tip.y }}>
          <b>{tip.tile.name}</b>
          {tip.tile.state.toUpperCase()}
          {tip.tile.leads ? ` · +${tip.tile.leads} leads` : ''}
        </div>
      )}
    </div>
  );
}