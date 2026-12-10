import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Maximize2,
  Minimize2,
  Shuffle,
  Repeat,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Link2,
  Heart,
  Search,
  Timer,
  Dices,
} from 'lucide-react';
import { SonoraDSPEngine } from '../audio/dspEngine';
import { PerformanceTierState } from '../audio/streamLock';
import {
  findVisualizerById,
  getVisualizerLibrary,
  loadFavoriteVisualIds,
  saveFavoriteVisualIds,
  VISUALIZER_CATEGORIES,
  VisualizerCategory,
  VisualizerPreset,
} from '../data/visualizerDatabase';

export type MilkdropStyleId = string;

export type MilkdropThemeId =
  | 'preset'
  | 'amber'
  | 'cyan'
  | 'emerald'
  | 'sunset'
  | 'silver'
  | 'spectrum';

export const MILKDROP_STYLES: VisualizerPreset[] = getVisualizerLibrary();

export const MILKDROP_THEMES: Array<{
  id: MilkdropThemeId;
  name: string;
  primary: string;
  secondary: string;
  rgbPrimary: [number, number, number];
  rgbSecondary: [number, number, number];
}> = [
  { id: 'preset', name: 'Preset Native', primary: '#E5A93B', secondary: '#4DC4E0', rgbPrimary: [229, 169, 59], rgbSecondary: [77, 196, 224] },
  { id: 'amber', name: 'Amber Studio', primary: '#E5A93B', secondary: '#6C849E', rgbPrimary: [229, 169, 59], rgbSecondary: [108, 132, 158] },
  { id: 'cyan', name: 'Ice Cyan', primary: '#4DC4E0', secondary: '#4A6FA5', rgbPrimary: [77, 196, 224], rgbSecondary: [74, 111, 165] },
  { id: 'emerald', name: 'Emerald Lab', primary: '#48B884', secondary: '#3A7CA5', rgbPrimary: [72, 184, 132], rgbSecondary: [58, 124, 165] },
  { id: 'sunset', name: 'Sunset Gold', primary: '#EE7B54', secondary: '#E5A93B', rgbPrimary: [238, 123, 84], rgbSecondary: [229, 169, 59] },
  { id: 'silver', name: 'Monochrome', primary: '#DCE1EA', secondary: '#6E7685', rgbPrimary: [220, 225, 234], rgbSecondary: [110, 118, 133] },
  { id: 'spectrum', name: 'Auto Spectrum', primary: '#E5A93B', secondary: '#48B884', rgbPrimary: [229, 169, 59], rgbSecondary: [72, 184, 132] },
];

const QUICK_INTERVALS = [
  { sec: 5, label: '5s' },
  { sec: 10, label: '10s' },
  { sec: 15, label: '15s' },
  { sec: 30, label: '30s' },
  { sec: 45, label: '45s' },
  { sec: 60, label: '1m' },
  { sec: 120, label: '2m' },
  { sec: 300, label: '5m' },
];

const PAGE_SIZE = 30;

function formatInterval(sec: number): string {
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const rem = sec % 60;
  return rem === 0 ? `${m}m` : `${m}m ${rem}s`;
}

interface MilkdropVisualizerProps {
  engine: SonoraDSPEngine;
  styleId: MilkdropStyleId;
  onChangeStyle: (id: MilkdropStyleId) => void;
  themeId: MilkdropThemeId;
  onChangeTheme: (id: MilkdropThemeId) => void;
  isActive: boolean;
  isBypassed: boolean;
  trackName: string;
  presetName: string;
  tempoRate: number;
  onTogglePlay: () => void;
  onPrevTrack?: () => void;
  onNextTrack?: () => void;
  onSyncVisualToSong: () => void;
  compact?: boolean;
  perfTier?: PerformanceTierState;
}

export function MilkdropVisualizer({
  engine,
  styleId,
  onChangeStyle,
  themeId,
  onChangeTheme,
  isActive,
  isBypassed,
  trackName,
  presetName,
  tempoRate,
  onTogglePlay,
  onPrevTrack,
  onNextTrack,
  onSyncVisualToSong,
  compact = false,
  perfTier,
}: MilkdropVisualizerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const feedbackRef = useRef<HTMLCanvasElement | null>(null);

  const library = useMemo(() => getVisualizerLibrary(), []);
  const currentPreset = useMemo(() => findVisualizerById(styleId), [styleId]);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [sensitivity, setSensitivity] = useState(1.2);
  const [trailFade, setTrailFade] = useState(0.15);

  // Auto-cycle state with user-selectable timer (seconds)
  const [autoCycle, setAutoCycle] = useState(false);
  const [cycleSeconds, setCycleSeconds] = useState(15);
  const [shuffleCycle, setShuffleCycle] = useState(true);
  const [cyclePool, setCyclePool] = useState<'filtered' | 'all'>('filtered');
  const [countdownSec, setCountdownSec] = useState(15);

  // Browser state
  const [category, setCategory] = useState<VisualizerCategory>('All');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [favoriteIds, setFavoriteIds] = useState<string[]>(() => loadFavoriteVisualIds());
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const filteredPresets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return library.filter((p) => {
      if (category === 'Favorites' && !favSet.has(p.id)) return false;
      if (category !== 'All' && category !== 'Favorites' && p.category !== category) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.engine.toLowerCase().includes(q) ||
          p.pack.toLowerCase().includes(q) ||
          p.vibe.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [library, category, favSet, search]);

  const totalPages = Math.max(1, Math.ceil(filteredPresets.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = useMemo(
    () => filteredPresets.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE),
    [filteredPresets, safePage]
  );

  // Refs for smooth 60fps canvas access without recreating RAF loop
  const presetRef = useRef<VisualizerPreset>(currentPreset);
  presetRef.current = currentPreset;
  const themeRef = useRef(themeId);
  themeRef.current = themeId;
  const sensRef = useRef(sensitivity);
  sensRef.current = sensitivity;
  const fadeRef = useRef(trailFade);
  fadeRef.current = trailFade;
  const bypassRef = useRef(isBypassed);
  bypassRef.current = isBypassed;
  const tempoRef = useRef(tempoRate);
  tempoRef.current = tempoRate;
  const perfTierRef = useRef(perfTier);
  perfTierRef.current = perfTier;

  const poolRef = useRef<VisualizerPreset[]>(filteredPresets);
  poolRef.current = cyclePool === 'filtered' && filteredPresets.length > 0 ? filteredPresets : library;
  const styleIdRef = useRef(styleId);
  styleIdRef.current = styleId;
  const shuffleRef = useRef(shuffleCycle);
  shuffleRef.current = shuffleCycle;

  const toggleFavorite = useCallback((id: string) => {
    setFavoriteIds((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev];
      saveFavoriteVisualIds(next);
      return next;
    });
  }, []);

  const pickRandomPreset = useCallback(() => {
    const pool = poolRef.current;
    if (pool.length === 0) return;
    if (pool.length === 1) {
      onChangeStyle(pool[0].id);
      return;
    }
    let next = pool[Math.floor(Math.random() * pool.length)];
    let guard = 0;
    while (next.id === styleIdRef.current && guard < 6) {
      next = pool[Math.floor(Math.random() * pool.length)];
      guard++;
    }
    onChangeStyle(next.id);
    setCountdownSec(cycleSeconds);
  }, [onChangeStyle, cycleSeconds]);

  const stepStyle = useCallback(
    (delta: number) => {
      const pool = poolRef.current;
      if (pool.length === 0) return;
      const idx = pool.findIndex((p) => p.id === styleIdRef.current);
      const base = idx === -1 ? 0 : idx;
      const next = pool[(base + delta + pool.length) % pool.length];
      onChangeStyle(next.id);
      setCountdownSec(cycleSeconds);
    },
    [onChangeStyle, cycleSeconds]
  );

  // Reset countdown when cycleSeconds changes
  useEffect(() => {
    setCountdownSec(cycleSeconds);
  }, [cycleSeconds]);

  // High-precision Auto-Cycle countdown timer
  useEffect(() => {
    if (!autoCycle) return;
    setCountdownSec(cycleSeconds);
    const id = window.setInterval(() => {
      setCountdownSec((prev) => {
        if (prev <= 1) {
          if (shuffleRef.current) {
            const pool = poolRef.current;
            if (pool.length > 1) {
              let pick = pool[Math.floor(Math.random() * pool.length)];
              let guard = 0;
              while (pick.id === styleIdRef.current && guard < 6) {
                pick = pool[Math.floor(Math.random() * pool.length)];
                guard++;
              }
              onChangeStyle(pick.id);
            }
          } else {
            const pool = poolRef.current;
            if (pool.length > 0) {
              const idx = pool.findIndex((p) => p.id === styleIdRef.current);
              const next = pool[((idx === -1 ? 0 : idx) + 1) % pool.length];
              onChangeStyle(next.id);
            }
          }
          return cycleSeconds;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [autoCycle, cycleSeconds, onChangeStyle]);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const toggleFullscreen = async () => {
    const el = containerRef.current;
    if (!el) return;
    if (!document.fullscreenElement) {
      try {
        await el.requestFullscreen();
      } catch {
        // ignore if blocked in iframe
      }
    } else {
      await document.exitFullscreen();
    }
  };

  // Clear feedback canvas when switching preset so trails don't bleed strangely
  useEffect(() => {
    const fb = feedbackRef.current;
    if (fb) {
      const fctx = fb.getContext('2d');
      fctx?.clearRect(0, 0, fb.width, fb.height);
    }
  }, [styleId]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (!feedbackRef.current) {
      const fb = document.createElement('canvas');
      fb.width = 640;
      fb.height = 360;
      feedbackRef.current = fb;
    }

    const freqData = new Uint8Array(1024);
    const timeData = new Float32Array(1024);
    const peakCaps = new Float32Array(128);
    const horizonRows: number[][] = Array.from({ length: 24 }, () => new Array(48).fill(0));
    const shockwaves: Array<{ r: number; alpha: number; hue: number }> = [];
    const stars = Array.from({ length: 240 }, (_, i) => {
      const a = (i * 2.39996) % (Math.PI * 2);
      const d = ((i * 37) % 100) / 100 + 0.04;
      return { x: Math.cos(a) * d, y: Math.sin(a) * d, z: ((i * 17) % 100) / 100 + 0.05 };
    });
    const rainDrops = Array.from({ length: 84 }, (_, i) => ({
      y: ((i * 29) % 100) / 100,
      speed: 0.005 + ((i * 13) % 10) * 0.0014,
      len: 0.12 + ((i * 7) % 10) * 0.025,
    }));

    let rafId = 0;
    let frameCount = 0;
    let phase = 0;
    let bassAvg = 0.12;
    let beatImpulse = 0;
    let vuLeft = 0;
    let vuRight = 0;
    let vinylAngle = 0;
    let lastHorizonPush = 0;

    const getColor = (norm: number, alpha = 1, hueShift = 0): string => {
      const p = presetRef.current;
      const tId = themeRef.current;
      if (tId === 'spectrum') {
        const h = Math.round((p.hueOffset + norm * p.hueSpread + phase * 34 + hueShift) % 360);
        return `hsla(${h < 0 ? h + 360 : h}, 82%, 62%, ${alpha})`;
      }
      let r1: number, g1: number, b1: number, r2: number, g2: number, b2: number;
      if (tId === 'preset') {
        [r1, g1, b1] = p.rgbPrimary;
        [r2, g2, b2] = p.rgbSecondary;
      } else {
        const theme = MILKDROP_THEMES.find((t) => t.id === tId) || MILKDROP_THEMES[1];
        [r1, g1, b1] = theme.rgbPrimary;
        [r2, g2, b2] = theme.rgbSecondary;
      }
      const t = Math.max(0, Math.min(1, norm));
      const r = Math.round(r2 + (r1 - r2) * t);
      const g = Math.round(g2 + (g1 - g2) * t);
      const b = Math.round(b2 + (b1 - b2) * t);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    };

    const drawEngine = (
      p: VisualizerPreset,
      w: number,
      h: number,
      cx: number,
      cy: number,
      bEff: number,
      mEff: number,
      hEff: number,
      idle: boolean,
      sens: number,
      nowMs: number
    ) => {
      const minDim = Math.min(w, h);
      const ph = phase * p.speed;
      const beat = beatImpulse * p.beatBoost;

      switch (p.engine) {
        case 'tunnel': {
          const sides = Math.max(3, p.symmetry);
          const rings = Math.max(1, Math.min(3, Math.round(p.density * 1.4)));
          for (let rg = 0; rg < rings; rg++) {
            const rad = minDim * (0.11 + rg * 0.085 + bEff * 0.16 + beat * 0.05);
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(ph * (rg % 2 === 0 ? 0.8 : -0.6));
            ctx.beginPath();
            const steps = 64;
            for (let i = 0; i <= steps; i++) {
              const ang = (i / steps) * Math.PI * 2;
              const bin = Math.floor((i / steps) * 140);
              const fv = idle ? 0.08 * Math.sin(ang * 3 + ph) : (freqData[bin] / 255) * sens;
              const poly = 1 + 0.18 * Math.cos(ang * sides);
              const r = rad * poly + fv * minDim * 0.11;
              const x = Math.cos(ang) * r;
              const y = Math.sin(ang) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.strokeStyle = getColor(0.3 + (rg / rings) * 0.65 + beat * 0.2, 0.92, rg * 55);
            ctx.lineWidth = p.lineWidth + beat * 1.6;
            ctx.stroke();
            ctx.restore();
          }
          break;
        }

        case 'kaleido': {
          const folds = Math.max(4, p.symmetry);
          const pts = Math.max(16, Math.round(26 * p.density));
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(ph * 0.35);
          for (let k = 0; k < folds; k++) {
            ctx.save();
            ctx.rotate((k / folds) * Math.PI * 2);
            if (k % 2 === 1) ctx.scale(1, -1);
            ctx.beginPath();
            for (let i = 0; i < pts; i++) {
              const t = i / (pts - 1);
              const fv = idle
                ? Math.sin(ph * 2 + t * 5) * 0.12 + 0.14
                : (freqData[Math.min(511, i * 4 + 2)] / 255) * sens;
              const x = t * minDim * 0.44;
              const y = Math.sin(t * Math.PI * (1.5 + (p.symmetry % 3)) + ph * 1.6) * (14 + fv * 72);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = getColor(k / folds, 0.8, k * (p.hueSpread / folds));
            ctx.lineWidth = p.lineWidth * (0.85 + bEff * 0.5);
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();
          break;
        }

        case 'aurora': {
          const layers = Math.max(3, Math.min(9, Math.round(4 * p.density + (p.symmetry % 3))));
          for (let l = 0; l < layers; l++) {
            const frac = l / Math.max(1, layers - 1);
            ctx.beginPath();
            const pts = 84;
            for (let i = 0; i <= pts; i++) {
              const x = (i / pts) * w;
              const bin = Math.floor(Math.pow(i / pts, 1.45) * 260) + 1;
              const amp = idle
                ? Math.sin(i * 0.14 + ph + l) * 14
                : (freqData[bin] / 255) * sens * (h * 0.28) * (0.45 + frac * 0.55);
              const wave =
                Math.sin((i / pts) * Math.PI * (1.8 + l * 0.55) + ph * (0.85 + l * 0.2)) *
                (18 + bEff * 40);
              const y = cy + (frac - 0.5) * (h * 0.28) + wave - amp * (l % 2 === 0 ? 0.82 : -0.58);
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = getColor(frac, 0.52 + frac * 0.44, l * 32);
            ctx.lineWidth = p.lineWidth * (0.7 + frac * 0.7) + beat * 0.8;
            ctx.stroke();
            if (p.fillAlpha > 0.02) {
              ctx.lineTo(w, h);
              ctx.lineTo(0, h);
              ctx.closePath();
              ctx.fillStyle = getColor(frac, p.fillAlpha * 0.35);
              ctx.fill();
            }
          }
          break;
        }

        case 'rings': {
          const bars = Math.max(40, Math.min(144, Math.round(88 * p.density)));
          const baseR = minDim * (0.18 + bEff * 0.065 + beat * 0.035);
          const grad = ctx.createRadialGradient(cx, cy, 4, cx, cy, baseR * 1.7);
          grad.addColorStop(0, getColor(1, 0.22 + beat * 0.18));
          grad.addColorStop(1, 'rgba(11,13,17,0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, baseR * 1.7, 0, Math.PI * 2);
          ctx.fill();

          const sym = Math.max(1, p.symmetry % 5 || 2);
          for (let i = 0; i < bars; i++) {
            const ang = (i / bars) * Math.PI * 2 - Math.PI / 2 + ph * 0.16;
            const seg = Math.floor(bars / sym);
            const local = i % seg;
            const mirrorIdx = local < seg / 2 ? local : seg - local;
            const bin = Math.floor(Math.pow(mirrorIdx / Math.max(1, seg / 2), 1.35) * 260) + 2;
            const v = idle
              ? 0.08 + 0.06 * Math.sin(i * 0.35 + ph * 2)
              : Math.min(1.25, (freqData[bin] / 255) * sens);
            const barLen = v * minDim * 0.25;
            const inner = p.mirrorY ? baseR - barLen * 0.35 : baseR;
            ctx.strokeStyle = getColor(v, 0.9, (i / bars) * p.hueSpread);
            ctx.lineWidth = Math.max(1.5, p.lineWidth * (minDim / 360));
            ctx.lineCap = 'round';
            ctx.beginPath();
            ctx.moveTo(cx + Math.cos(ang) * inner, cy + Math.sin(ang) * inner);
            ctx.lineTo(cx + Math.cos(ang) * (baseR + barLen), cy + Math.sin(ang) * (baseR + barLen));
            ctx.stroke();
          }
          ctx.strokeStyle = getColor(0.55, 0.45);
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(cx, cy, baseR - 6, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }

        case 'lissajous': {
          const { left, right } = engine.getStereoTimeData();
          const scale = minDim * (0.37 + beat * 0.06);
          const ratioA = Math.max(2, (p.symmetry % 5) + 2);
          const ratioB = ratioA + 1 + (p.symmetry % 2);
          ctx.beginPath();
          for (let i = 0; i < left.length; i++) {
            const t = i / left.length;
            const l = idle ? Math.sin(t * Math.PI * ratioA * 2 + ph) * 0.48 : left[i] * sens;
            const r = idle ? Math.sin(t * Math.PI * ratioB * 2 + ph * 1.25) * 0.48 : right[i] * sens;
            const x = cx + (r - l) * scale * 0.85 + Math.sin(ph) * l * 24;
            const y = cy - (l + r) * scale * 0.65;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = getColor(0.88, 0.94);
          ctx.lineWidth = p.lineWidth;
          ctx.stroke();
          break;
        }

        case 'starfield': {
          const count = Math.min(stars.length, Math.max(80, Math.round(150 * p.density)));
          const speed = (0.004 + bEff * 0.032 + beat * 0.025) * p.speed;
          const twist = p.mirrorX ? Math.sin(ph * 0.4) * 0.02 : 0;
          for (let i = 0; i < count; i++) {
            const s = stars[i];
            const prevZ = s.z;
            s.z -= speed;
            if (twist !== 0) {
              const nx = s.x * Math.cos(twist) - s.y * Math.sin(twist);
              const ny = s.x * Math.sin(twist) + s.y * Math.cos(twist);
              s.x = nx;
              s.y = ny;
            }
            if (s.z <= 0.02) {
              s.z = 1;
              const ang = Math.random() * Math.PI * 2;
              const dist = 0.08 + Math.random() * 0.92;
              s.x = Math.cos(ang) * dist;
              s.y = Math.sin(ang) * dist;
              continue;
            }
            const sx = cx + (s.x / s.z) * (w * 0.46);
            const sy = cy + (s.y / s.z) * (h * 0.46);
            const px = cx + (s.x / prevZ) * (w * 0.46);
            const py = cy + (s.y / prevZ) * (h * 0.46);
            const bright = 1 - s.z;
            ctx.strokeStyle = getColor(bright, 0.24 + bright * 0.76, i * 3);
            ctx.lineWidth = 0.7 + bright * p.lineWidth * 1.25;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(sx, sy);
            ctx.stroke();
          }
          break;
        }

        case 'grid': {
          const cols = Math.max(24, Math.min(48, Math.round(36 * p.density)));
          if (nowMs - lastHorizonPush > Math.max(32, 62 / p.speed)) {
            lastHorizonPush = nowMs;
            const row = horizonRows.pop() ?? new Array<number>(cols).fill(0);
            if (row.length !== cols) row.length = cols;
            for (let i = 0; i < cols; i++) {
              const norm = p.mirrorX ? Math.abs((i / (cols - 1)) * 2 - 1) : i / (cols - 1);
              const bin = Math.floor(Math.pow(norm, 1.35) * 240) + 1;
              row[i] = idle
                ? (Math.sin(i * 0.42 + ph) * 0.5 + 0.5) * 0.18
                : Math.min(1, (freqData[bin] / 255) * sens);
            }
            horizonRows.unshift(row);
          }
          const horizonY = h * 0.24;
          for (let r = horizonRows.length - 1; r >= 0; r--) {
            const depth = (r + 1) / horizonRows.length;
            const persp = Math.pow(depth, 1.55);
            const yBase = horizonY + persp * (h - horizonY + 12);
            const rowW = w * (0.34 + persp * 0.98);
            const xStart = cx - rowW / 2;
            const row = horizonRows[r];
            ctx.beginPath();
            for (let c = 0; c < row.length; c++) {
              const x = xStart + (c / Math.max(1, row.length - 1)) * rowW;
              const elev = row[c] * persp * (h * 0.3);
              const y = yBase - elev;
              if (c === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = getColor(1 - depth * 0.65, 0.18 + persp * 0.78, r * 6);
            ctx.lineWidth = 0.75 + persp * (p.lineWidth * 0.8);
            ctx.stroke();
          }
          break;
        }

        case 'ferro': {
          const rings = Math.max(2, Math.min(5, Math.round(2.5 * p.density)));
          const lobes = Math.max(3, p.symmetry);
          for (let k = rings - 1; k >= 0; k--) {
            const baseR = minDim * (0.14 + k * 0.07 + bEff * 0.09);
            ctx.beginPath();
            const steps = 120;
            for (let i = 0; i <= steps; i++) {
              const ang = (i / steps) * Math.PI * 2;
              const bin = Math.floor(((i % 60) / 60) * 110) + 1;
              const fv = idle ? 0.1 : (freqData[bin] / 255) * sens;
              const wobble =
                Math.sin(ang * (lobes + k * 2) + ph * (1.6 - k * 0.25)) * (11 + bEff * 28) +
                Math.cos(ang * (lobes + 4) - ph * 1.3) * (6 + hEff * 24) +
                fv * 32;
              const r = baseR + wobble;
              const x = cx + Math.cos(ang) * r;
              const y = cy + Math.sin(ang) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.fillStyle = getColor(1 - k / rings, Math.min(0.32, p.fillAlpha + 0.04));
            ctx.fill();
            ctx.strokeStyle = getColor(1 - k / (rings + 0.5), 0.88, k * 35);
            ctx.lineWidth = p.lineWidth;
            ctx.stroke();
          }
          break;
        }

        case 'plasma': {
          const cols = Math.max(24, Math.min(58, Math.round(42 * p.density)));
          const rows = Math.max(12, Math.min(26, Math.round(18 * p.density)));
          const cellW = w / cols;
          const cellH = h / rows;
          const freqScale = 4 + (p.symmetry % 6);
          for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
              const nx = c / cols;
              const ny = r / rows;
              const v =
                Math.sin(nx * freqScale + ph) +
                Math.cos(ny * (freqScale - 1) - ph * 0.8) +
                Math.sin((nx + ny) * freqScale + ph * (1 + mEff));
              const norm = (v + 3) / 6;
              const bin = Math.floor(nx * 160);
              const fv = (freqData[bin] / 255) * sens;
              const radius = Math.max(1.4, (norm * 0.48 + fv * 0.68) * Math.min(cellW, cellH) * 0.56);
              ctx.fillStyle = getColor(norm, 0.24 + Math.min(0.76, fv * 0.85 + 0.16), r * 10);
              ctx.beginPath();
              ctx.arc(c * cellW + cellW / 2, r * cellH + cellH / 2, radius, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          break;
        }

        case 'vu': {
          const { left, right } = engine.getStereoTimeData();
          let sumL = 0;
          let sumR = 0;
          for (let i = 0; i < left.length; i++) {
            sumL += left[i] * left[i];
            sumR += right[i] * right[i];
          }
          const rmsL = idle ? 0.08 : Math.min(1, Math.sqrt(sumL / left.length) * 3.2 * sens);
          const rmsR = idle ? 0.08 : Math.min(1, Math.sqrt(sumR / right.length) * 3.2 * sens);
          vuLeft += (rmsL - vuLeft) * (rmsL > vuLeft ? 0.32 : 0.1);
          vuRight += (rmsR - vuRight) * (rmsR > vuRight ? 0.32 : 0.1);
          if (!idle) vinylAngle += 0.032 * tempoRef.current * p.speed;

          const discR = Math.min(w * 0.17, h * 0.36);
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(vinylAngle);
          ctx.fillStyle = '#15181E';
          ctx.beginPath();
          ctx.arc(0, 0, discR, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255,255,255,0.08)';
          for (const gf of [0.45, 0.62, 0.78, 0.92]) {
            ctx.beginPath();
            ctx.arc(0, 0, discR * gf, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.fillStyle = getColor(0.9, 0.95);
          ctx.beginPath();
          ctx.arc(0, 0, discR * 0.28, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0C0D0F';
          ctx.fillRect(-2, -discR * 0.24, 4, discR * 0.14);
          ctx.beginPath();
          ctx.arc(0, 0, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();

          const drawGauge = (gx: number, label: string, val: number) => {
            const gw = Math.min(w * 0.28, 220);
            const gh = Math.min(h * 0.52, 130);
            const top = cy - gh / 2;
            ctx.fillStyle = '#12151B';
            ctx.strokeStyle = '#2A303B';
            ctx.lineWidth = 1.2;
            ctx.fillRect(gx - gw / 2, top, gw, gh);
            ctx.strokeRect(gx - gw / 2, top, gw, gh);

            const pivotY = top + gh * 0.88;
            const arcR = Math.min(gw * 0.44, gh * 0.72);
            ctx.strokeStyle = '#4B5363';
            ctx.beginPath();
            ctx.arc(gx, pivotY, arcR, Math.PI * 1.18, Math.PI * 1.66);
            ctx.stroke();
            ctx.strokeStyle = '#E05A4F';
            ctx.beginPath();
            ctx.arc(gx, pivotY, arcR, Math.PI * 1.66, Math.PI * 1.82);
            ctx.stroke();

            const angle = Math.PI * (1.18 + Math.min(1, val) * 0.64);
            ctx.strokeStyle = val > 0.78 ? '#E05A4F' : getColor(0.9, 1);
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(gx, pivotY);
            ctx.lineTo(gx + Math.cos(angle) * arcR, pivotY + Math.sin(angle) * arcR);
            ctx.stroke();

            ctx.fillStyle = '#7A8291';
            ctx.font = '11px "IBM Plex Mono", monospace';
            ctx.textAlign = 'center';
            ctx.fillText(`VU ${label}`, gx, top + 20);
          };

          if (w > 460) {
            drawGauge(cx - discR - Math.min(w * 0.19, 145), 'L', vuLeft);
            drawGauge(cx + discR + Math.min(w * 0.19, 145), 'R', vuRight);
          }
          break;
        }

        case 'bars': {
          const count = Math.max(24, Math.min(96, Math.round(58 * p.density)));
          const padX = 24;
          const barW = (w - padX * 2) / count;
          for (let i = 0; i < count; i++) {
            const normIdx = p.mirrorX ? Math.abs((i / (count - 1)) * 2 - 1) : i / count;
            const bin = Math.floor(Math.pow(normIdx, 1.5) * 340) + 1;
            const v = idle
              ? (Math.sin(i * 0.25 + ph * 1.8) * 0.5 + 0.5) * 0.13
              : Math.min(1, (freqData[bin] / 255) * sens);
            if (v > peakCaps[i]) peakCaps[i] = v;
            else peakCaps[i] = Math.max(0, peakCaps[i] - 0.012);

            const x = padX + i * barW;
            const bw = Math.max(2, barW - 2.5);
            if (p.mirrorY) {
              const barH = v * (h * 0.42);
              ctx.fillStyle = getColor(i / count, 0.92, (i / count) * p.hueSpread);
              ctx.fillRect(x + 1, cy - barH, bw, barH);
              ctx.fillStyle = getColor(i / count, 0.34, (i / count) * p.hueSpread);
              ctx.fillRect(x + 1, cy + 2, bw, barH * 0.72);
              const capY = cy - peakCaps[i] * (h * 0.42) - 4;
              ctx.fillStyle = '#ECEEF2';
              ctx.fillRect(x + 1, capY, bw, 2);
            } else {
              const base = h - 22;
              const barH = v * (h * 0.76);
              ctx.fillStyle = getColor(v, 0.92, (i / count) * p.hueSpread);
              ctx.fillRect(x + 1, base - barH, bw, barH);
              const capY = base - peakCaps[i] * (h * 0.76) - 4;
              ctx.fillStyle = '#ECEEF2';
              ctx.fillRect(x + 1, capY, bw, 2);
            }
          }
          break;
        }

        case 'nebula': {
          const orbR = minDim * (0.14 + bEff * 0.16);
          const layers = Math.max(1, Math.min(3, Math.round(p.density * 1.5)));
          for (let l = 0; l < layers; l++) {
            ctx.beginPath();
            for (let i = 0; i <= 128; i++) {
              const ang = (i / 128) * Math.PI * 2 + ph * (l % 2 === 0 ? 0.3 : -0.25);
              const s = timeData[(i * 4 + l * 16) % timeData.length] || 0;
              const r = orbR * (0.72 + l * 0.28) + s * 65 * sens;
              const x = cx + Math.cos(ang) * r;
              const y = cy + Math.sin(ang) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.strokeStyle = getColor(0.95 - l * 0.25, 0.9, l * 45);
            ctx.lineWidth = p.lineWidth;
            ctx.stroke();
          }
          break;
        }

        case 'spiral': {
          const arms = Math.max(2, Math.min(9, p.symmetry));
          const pts = Math.max(36, Math.round(64 * p.density));
          ctx.save();
          ctx.translate(cx, cy);
          ctx.rotate(ph * 0.42);
          for (let a = 0; a < arms; a++) {
            ctx.beginPath();
            const baseAng = (a / arms) * Math.PI * 2;
            for (let i = 0; i < pts; i++) {
              const t = i / (pts - 1);
              const bin = Math.floor(t * 220) + 1;
              const fv = idle ? 0.1 * Math.sin(t * 8 + ph) : (freqData[bin] / 255) * sens;
              const ang = baseAng + t * Math.PI * (2.6 + (p.symmetry % 3) * 0.7);
              const r = t * minDim * 0.46 + fv * 28;
              const x = Math.cos(ang) * r;
              const y = Math.sin(ang) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.strokeStyle = getColor(a / arms, 0.85, a * (p.hueSpread / arms));
            ctx.lineWidth = p.lineWidth + beat * 0.9;
            ctx.stroke();
          }
          ctx.restore();
          break;
        }

        case 'dna': {
          const count = Math.max(28, Math.round(48 * p.density));
          const strands = p.symmetry % 2 === 0 ? 2 : 3;
          const amp = h * (0.2 + bEff * 0.12);
          for (let i = 0; i < count; i++) {
            const t = i / (count - 1);
            const x = 32 + t * (w - 64);
            const bin = Math.floor(t * 180) + 1;
            const fv = idle ? 0.08 : (freqData[bin] / 255) * sens;
            const y1 = cy + Math.sin(t * Math.PI * 4 + ph * 1.4) * (amp + fv * 36);
            const y2 = cy + Math.sin(t * Math.PI * 4 + ph * 1.4 + Math.PI) * (amp + fv * 36);
            ctx.strokeStyle = getColor(t, 0.35 + fv * 0.55, t * p.hueSpread);
            ctx.lineWidth = 1.1;
            ctx.beginPath();
            ctx.moveTo(x, y1);
            ctx.lineTo(x, y2);
            ctx.stroke();

            for (let s = 0; s < strands; s++) {
              const ys = cy + Math.sin(t * Math.PI * 4 + ph * 1.4 + (s * Math.PI * 2) / strands) * (amp + fv * 36);
              ctx.fillStyle = getColor(s / strands, 0.95, t * 90);
              ctx.beginPath();
              ctx.arc(x, ys, 2.2 + fv * 3.8 + beat * 1.5, 0, Math.PI * 2);
              ctx.fill();
            }
          }
          break;
        }

        case 'matrix': {
          const cols = Math.min(rainDrops.length, Math.max(28, Math.round(52 * p.density)));
          const colW = w / cols;
          for (let i = 0; i < cols; i++) {
            const drop = rainDrops[i];
            const bin = Math.floor((i / cols) * 240) + 1;
            const fv = idle ? 0.12 : (freqData[bin] / 255) * sens;
            drop.y += drop.speed * p.speed * (0.7 + bEff * 2.2 + fv * 1.4);
            if (drop.y - drop.len > 1) drop.y = -0.05;
            const headY = drop.y * h;
            const tailY = headY - drop.len * h * (0.8 + fv * 1.4);
            const grad = ctx.createLinearGradient(0, tailY, 0, headY);
            grad.addColorStop(0, 'rgba(11,13,17,0)');
            grad.addColorStop(0.75, getColor(i / cols, 0.55 + fv * 0.4, i * 4));
            grad.addColorStop(1, '#ECEEF2');
            ctx.fillStyle = grad;
            ctx.fillRect(i * colW + 2, tailY, Math.max(2, colW - 4), Math.max(8, headY - tailY));
          }
          break;
        }

        case 'orbit': {
          const shells = Math.max(3, Math.min(8, Math.round(4.5 * p.density)));
          for (let s = 0; s < shells; s++) {
            const frac = (s + 1) / shells;
            const rx = minDim * (0.1 + frac * 0.36) * (1 + bEff * 0.08);
            const ry = rx * (0.38 + 0.55 * Math.abs(Math.cos(ph * 0.25 + s)));
            const tilt = (s / shells) * Math.PI + ph * (s % 2 === 0 ? 0.22 : -0.18);
            ctx.save();
            ctx.translate(cx, cy);
            ctx.rotate(tilt);
            ctx.strokeStyle = getColor(frac, 0.42 + mEff * 0.35, s * 36);
            ctx.lineWidth = Math.max(1, p.lineWidth * 0.75);
            ctx.beginPath();
            ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();

            const nodes = Math.max(2, p.symmetry % 6 || 3);
            for (let n = 0; n < nodes; n++) {
              const a = ph * (1.2 + s * 0.2) + (n / nodes) * Math.PI * 2;
              const px = Math.cos(a) * rx;
              const py = Math.sin(a) * ry;
              ctx.fillStyle = getColor(1 - frac * 0.5, 0.95);
              ctx.beginPath();
              ctx.arc(px, py, 2.5 + hEff * 3 + beat * 2, 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
          }
          break;
        }

        case 'laser': {
          const emitters = Math.max(2, Math.min(5, (p.symmetry % 4) + 2));
          const raysPerEmitter = Math.max(5, Math.round(9 * p.density));
          for (let e = 0; e < emitters; e++) {
            const ex = ((e + 0.5) / emitters) * w;
            const ey = p.mirrorY && e % 2 === 1 ? h : 0;
            const dir = ey === 0 ? 1 : -1;
            const sweep = Math.sin(ph * (0.9 + e * 0.22)) * 0.58;
            for (let r = 0; r < raysPerEmitter; r++) {
              const frac = r / Math.max(1, raysPerEmitter - 1) - 0.5;
              const bin = Math.floor(((e * raysPerEmitter + r) / (emitters * raysPerEmitter)) * 220) + 1;
              const fv = idle ? 0.16 : (freqData[bin] / 255) * sens;
              const ang = Math.PI / 2 + sweep + frac * (1.05 + bEff * 0.45);
              const len = Math.max(w, h) * (0.65 + fv * 0.5);
              const tx = ex + Math.cos(ang) * len;
              const ty = ey + dir * Math.sin(ang) * len;
              ctx.strokeStyle = getColor((e + r * 0.12) / emitters, 0.14 + fv * 0.58, r * 18);
              ctx.lineWidth = p.lineWidth * (0.7 + fv * 1.4 + beat * 0.6);
              ctx.beginPath();
              ctx.moveTo(ex, ey);
              ctx.lineTo(tx, ty);
              ctx.stroke();
            }
          }
          break;
        }

        case 'mandala': {
          const petals = Math.max(4, p.symmetry);
          const layers = Math.max(2, Math.min(4, Math.round(2.4 * p.density)));
          ctx.save();
          ctx.translate(cx, cy);
          for (let l = 0; l < layers; l++) {
            ctx.save();
            ctx.rotate(ph * (l % 2 === 0 ? 0.28 : -0.22));
            const maxR = minDim * (0.18 + l * 0.1 + bEff * 0.08 + beat * 0.03);
            ctx.beginPath();
            const steps = 180;
            for (let i = 0; i <= steps; i++) {
              const ang = (i / steps) * Math.PI * 2;
              const bin = Math.floor(((i % 45) / 45) * 160) + 2;
              const fv = idle ? 0.08 : (freqData[bin] / 255) * sens;
              const rose = Math.cos(ang * (petals + l));
              const r = maxR * (0.45 + 0.55 * Math.abs(rose)) + fv * 28;
              const x = Math.cos(ang) * r;
              const y = Math.sin(ang) * r;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.closePath();
            ctx.fillStyle = getColor(l / layers, p.fillAlpha * 0.45);
            ctx.fill();
            ctx.strokeStyle = getColor(1 - l / layers, 0.88, l * 50);
            ctx.lineWidth = p.lineWidth;
            ctx.stroke();
            ctx.restore();
          }
          ctx.restore();
          break;
        }
      }

      // Secondary layered overlay pass for Milkdrop-style depth
      if (p.overlay === 'shockwave' || p.engine === 'nebula') {
        for (let i = shockwaves.length - 1; i >= 0; i--) {
          const sw = shockwaves[i];
          sw.r += 3 + bEff * 7.5;
          sw.alpha *= 0.965;
          if (sw.alpha < 0.02 || sw.r > Math.max(w, h)) {
            shockwaves.splice(i, 1);
            continue;
          }
          ctx.strokeStyle = getColor(sw.alpha, sw.alpha * (p.engine === 'nebula' ? 1 : 0.65), sw.hue);
          ctx.lineWidth = p.engine === 'nebula' ? 2.4 : 1.5;
          ctx.beginPath();
          ctx.arc(cx, cy, sw.r, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else if (p.overlay === 'ring' && p.engine !== 'rings') {
        const r = minDim * (0.28 + bEff * 0.09 + beat * 0.04);
        ctx.strokeStyle = getColor(0.85, 0.35);
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (p.overlay === 'scope' && p.engine !== 'lissajous') {
        ctx.beginPath();
        const step = 4;
        for (let i = 0; i < timeData.length; i += step) {
          const x = (i / timeData.length) * w;
          const y = cy + (timeData[i] || 0) * h * 0.2 * sens;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = getColor(0.95, 0.38);
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else if (p.overlay === 'stars' && p.engine !== 'starfield') {
        for (let i = 0; i < 48; i++) {
          const s = stars[i];
          const sx = cx + s.x * w * 0.5;
          const sy = cy + s.y * h * 0.5;
          const alpha = 0.16 + Math.abs(Math.sin(phase * 1.4 + i)) * (0.3 + hEff * 0.4);
          ctx.fillStyle = getColor(0.8, alpha, i * 10);
          ctx.fillRect(sx, sy, 2, 2);
        }
      }
    };

    const render = (nowMs: number) => {
      rafId = requestAnimationFrame(render);
      if (document.hidden) return;
      const tier = perfTierRef.current;
      const skip = Math.max(1, tier?.visualizerFrameSkip ?? 1);
      frameCount += 1;
      if (frameCount % skip !== 0) return;

      const rect = canvas.getBoundingClientRect();
      const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 2) * (tier?.visualizerScale ?? 1));
      const w = Math.max(1, rect.width);
      const h = Math.max(1, rect.height);
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const analyser = bypassRef.current ? engine.rawAnalyser : engine.enhancedAnalyser;
      if (analyser) {
        analyser.getByteFrequencyData(freqData);
        analyser.getFloatTimeDomainData(timeData);
      } else {
        freqData.fill(0);
        timeData.fill(0);
      }

      const sens = sensRef.current;
      let bassSum = 0;
      for (let i = 1; i < 16; i++) bassSum += freqData[i];
      const bass = Math.min(1.4, (bassSum / (15 * 255)) * sens);

      let midSum = 0;
      for (let i = 16; i < 110; i++) midSum += freqData[i];
      const mid = Math.min(1.4, (midSum / (94 * 255)) * sens);

      let highSum = 0;
      for (let i = 110; i < 360; i++) highSum += freqData[i];
      const high = Math.min(1.4, (highSum / (250 * 255)) * sens);

      const idle = bass < 0.01 && mid < 0.01;
      const bEff = idle ? 0.08 + 0.04 * Math.sin(phase * 1.4) : bass;
      const mEff = idle ? 0.06 + 0.03 * Math.cos(phase * 1.1) : mid;
      const hEff = idle ? 0.05 : high;

      bassAvg = bassAvg * 0.94 + bass * 0.06;
      if (!idle && bass > bassAvg * 1.3 && bass > 0.22) {
        beatImpulse = Math.min(1, beatImpulse + 0.55);
        if (shockwaves.length < 10) {
          shockwaves.push({ r: 16, alpha: 0.85, hue: (phase * 40) % 360 });
        }
      }
      beatImpulse *= 0.88;
      phase += 0.016 + bEff * 0.025;

      const p = presetRef.current;
      const cx = w / 2;
      const cy = h / 2;

      if (p.useFeedback) {
        const fb = feedbackRef.current!;
        if (fb.width !== Math.floor(w) || fb.height !== Math.floor(h)) {
          fb.width = Math.max(1, Math.floor(w));
          fb.height = Math.max(1, Math.floor(h));
        }
        const fctx = fb.getContext('2d')!;
        fctx.clearRect(0, 0, fb.width, fb.height);
        fctx.drawImage(canvas, 0, 0, fb.width, fb.height);

        ctx.fillStyle = `rgba(10, 11, 14, ${Math.max(0.05, fadeRef.current)})`;
        ctx.fillRect(0, 0, w, h);

        ctx.save();
        ctx.translate(cx, cy);
        const zDelta = p.zoom >= 1 ? bEff * 0.026 + beatImpulse * 0.018 : -bEff * 0.018;
        ctx.scale(p.zoom + zDelta, p.zoom + zDelta);
        ctx.rotate(p.spin + (p.spin >= 0 ? 1 : -1) * mEff * 0.01);
        ctx.globalAlpha = 0.89 - fadeRef.current * 0.36;
        ctx.drawImage(fb, -cx, -cy, w, h);
        ctx.restore();
      } else {
        const softTrail =
          p.engine === 'lissajous' ||
          p.engine === 'starfield' ||
          p.engine === 'nebula' ||
          p.engine === 'laser' ||
          p.engine === 'spiral';
        ctx.fillStyle = softTrail
          ? `rgba(11, 13, 17, ${Math.max(0.12, fadeRef.current * 1.25)})`
          : '#0B0D11';
        ctx.fillRect(0, 0, w, h);
      }

      drawEngine(p, w, h, cx, cy, bEff, mEff, hEff, idle, sens, nowMs);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [engine]);

  const activeNumber = useMemo(
    () => library.findIndex((p) => p.id === currentPreset.id) + 1,
    [library, currentPreset.id]
  );

  const cycleProgressPct = autoCycle
    ? Math.max(0, Math.min(100, ((cycleSeconds - countdownSec) / Math.max(1, cycleSeconds)) * 100))
    : 0;

  return (
    <section
      ref={containerRef}
      className={`rounded-md border border-[#262A33] bg-[#0B0D11] flex flex-col overflow-hidden ${
        isFullscreen ? 'fixed inset-0 z-50 rounded-none border-0' : ''
      }`}
    >
      {/* Interactive Canvas Stage */}
      <div
        className={`relative w-full ${
          isFullscreen ? 'flex-1' : compact ? 'h-[260px] sm:h-[300px]' : 'h-[290px] sm:h-[400px] lg:h-[460px]'
        }`}
      >
        <canvas ref={canvasRef} className="block w-full h-full" />

        {/* Thin Auto-Cycle Countdown Progress Bar */}
        {autoCycle && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] bg-white/10">
            <div
              className="h-full bg-[#E5A93B] transition-[width] duration-1000 ease-linear"
              style={{ width: `${cycleProgressPct}%` }}
            />
          </div>
        )}

        {/* Minimal Floating HUD Overlay */}
        <div className="pointer-events-none absolute inset-x-0 top-0 p-3 sm:p-4 flex items-start justify-between gap-2 sm:gap-4 bg-gradient-to-b from-black/75 to-transparent">
          <div className="min-w-0">
            <p className="text-[13px] sm:text-[14px] font-semibold text-[#ECEEF2] truncate">{trackName}</p>
            <p className="text-[10px] sm:text-[11px] font-mono text-[#B0B7C3] truncate tabular-nums">
              #{activeNumber}/{library.length} · {currentPreset.name}
              <span className="hidden sm:inline"> · {currentPreset.category} · EQ: {presetName}</span>
              {autoCycle ? ` · ${formatInterval(countdownSec)}` : ''}
            </p>
          </div>
          <div className="pointer-events-auto flex items-center gap-1 sm:gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => stepStyle(-1)}
              title="Previous visualizer"
              aria-label="Previous visualizer"
              className="p-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[#ECEEF2] transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={pickRandomPreset}
              title="Random visualizer"
              aria-label="Random visualizer"
              className="p-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[#ECEEF2] transition-colors"
            >
              <Dices className="w-3.5 h-3.5 text-[#E5A93B]" />
            </button>
            <button
              type="button"
              onClick={() => stepStyle(1)}
              title="Next visualizer"
              aria-label="Next visualizer"
              className="p-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[#ECEEF2] transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => toggleFavorite(currentPreset.id)}
              title={favSet.has(currentPreset.id) ? 'Remove from favorites' : 'Favorite this visualizer'}
              aria-label="Favorite visualizer"
              className="p-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[#ECEEF2] transition-colors"
            >
              <Heart
                className={`w-3.5 h-3.5 ${
                  favSet.has(currentPreset.id) ? 'fill-[#E5A93B] text-[#E5A93B]' : 'text-[#C5CBD6]'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={onSyncVisualToSong}
              title="Sync this visualizer & color theme to the current song"
              className="px-2.5 py-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[11px] font-medium text-[#ECEEF2] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Link2 className="w-3.5 h-3.5 text-[#E5A93B]" />
              <span className="hidden sm:inline">Sync to song</span>
            </button>
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen visualizer'}
              className="p-1.5 rounded bg-black/55 hover:bg-black/80 border border-white/15 text-[#ECEEF2] transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Bottom quick transport overlay when in fullscreen */}
        {isFullscreen && (
          <div className="absolute inset-x-0 bottom-0 p-5 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-t from-black/85 to-transparent">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => stepStyle(-1)}
                className="p-2 rounded bg-black/60 hover:bg-black/85 border border-white/15 text-[#ECEEF2]"
                aria-label="Previous visual style"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="text-[12px] font-medium text-[#ECEEF2] min-w-[160px] text-center truncate">
                {currentPreset.name}
              </span>
              <button
                type="button"
                onClick={() => stepStyle(1)}
                className="p-2 rounded bg-black/60 hover:bg-black/85 border border-white/15 text-[#ECEEF2]"
                aria-label="Next visual style"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setAutoCycle(!autoCycle)}
                className={`ml-2 px-3 py-1.5 rounded text-[11px] font-medium border inline-flex items-center gap-1.5 ${
                  autoCycle
                    ? 'bg-[#E5A93B] border-[#E5A93B] text-[#0C0D0F] font-semibold'
                    : 'bg-black/60 border-white/15 text-[#ECEEF2]'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                <span className="font-mono tabular-nums">
                  {autoCycle ? `${formatInterval(countdownSec)}` : `Cycle ${formatInterval(cycleSeconds)}`}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {onPrevTrack && (
                <button
                  type="button"
                  onClick={onPrevTrack}
                  className="p-2 rounded bg-black/60 hover:bg-black/85 border border-white/15 text-[#ECEEF2]"
                  aria-label="Previous track"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onTogglePlay}
                className="px-4 py-2 rounded bg-[#E5A93B] text-[#0C0D0F] text-[12px] font-semibold inline-flex items-center gap-1.5"
              >
                {isActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{isActive ? 'Pause' : 'Play'}</span>
              </button>
              {onNextTrack && (
                <button
                  type="button"
                  onClick={onNextTrack}
                  className="p-2 rounded bg-black/60 hover:bg-black/85 border border-white/15 text-[#ECEEF2]"
                  aria-label="Next track"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Controls, Auto-Cycle Timer & 640+ Searchable Visualizer Browser */}
      {!isFullscreen && (
        <div className="glass-strip backdrop-blur-md border-t border-white/[0.08] p-3.5 sm:p-5 flex flex-col gap-3.5 sm:gap-4">
          {/* Row 1: Auto-Cycle Timer Controls */}
          <div className="pb-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={autoCycle}
                onClick={() => setAutoCycle(!autoCycle)}
                className={`px-3 py-1.5 rounded-xl text-[12px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
                  autoCycle
                    ? 'gold-btn font-semibold'
                    : 'glass-chip text-[#D0CBBF] hover:text-[#F4F1EA]'
                }`}
              >
                <Timer className="w-3.5 h-3.5" />
                <span className="font-mono tabular-nums">
                  {autoCycle
                    ? `Auto-cycle: ${formatInterval(countdownSec)}`
                    : `Auto-cycle (${formatInterval(cycleSeconds)})`}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={shuffleCycle}
                onClick={() => setShuffleCycle(!shuffleCycle)}
                title={shuffleCycle ? 'Shuffle order (click for sequential)' : 'Sequential order (click for shuffle)'}
                className={`px-2.5 py-1.5 rounded text-[11px] font-medium border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  shuffleCycle
                    ? 'bg-[#222631] border-[#384052] text-[#ECEEF2]'
                    : 'bg-[#0E1014] border-[#222630] text-[#88909E] hover:text-[#ECEEF2]'
                }`}
              >
                {shuffleCycle ? <Shuffle className="w-3.5 h-3.5" /> : <Repeat className="w-3.5 h-3.5" />}
                <span>{shuffleCycle ? 'Shuffle' : 'Order'}</span>
              </button>

              <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0E1014] border border-[#222630]">
                {(
                  [
                    ['filtered', 'Current filter'],
                    ['all', `All ${library.length}`],
                  ] as const
                ).map(([pool, label]) => (
                  <button
                    key={pool}
                    type="button"
                    onClick={() => setCyclePool(pool)}
                    className={`px-2 py-1 rounded text-[11px] transition-colors whitespace-nowrap ${
                      cyclePool === pool
                        ? 'bg-[#222631] text-[#ECEEF2]'
                        : 'text-[#88909E] hover:text-[#ECEEF2]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Quick Interval Selector + Custom Seconds Slider */}
            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 w-full lg:w-auto">
              <div className="flex items-center gap-0.5 p-0.5 rounded bg-[#0E1014] border border-[#222630] overflow-x-auto no-scrollbar max-w-full">
                {QUICK_INTERVALS.map((opt) => (
                  <button
                    key={opt.sec}
                    type="button"
                    onClick={() => setCycleSeconds(opt.sec)}
                    className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums transition-colors whitespace-nowrap shrink-0 ${
                      cycleSeconds === opt.sec
                        ? 'bg-[#222631] text-[#E5A93B] font-semibold'
                        : 'text-[#88909E] hover:text-[#ECEEF2]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2 flex-1 sm:flex-none sm:w-40 min-w-[150px] text-[11px]">
                <span className="text-[#88909E] shrink-0">Custom</span>
                <input
                  type="range"
                  aria-label="Custom auto-cycle seconds"
                  min={3}
                  max={300}
                  step={1}
                  value={cycleSeconds}
                  onChange={(e) => setCycleSeconds(Number(e.target.value))}
                  className="studio-fader"
                  style={
                    {
                      '--fader-pct': `${((cycleSeconds - 3) / 297) * 100}%`,
                      '--fader-color': '#E5A93B',
                    } as React.CSSProperties
                  }
                />
                <span className="font-mono tabular-nums text-[#ECEEF2] w-10 text-right">
                  {formatInterval(cycleSeconds)}
                </span>
              </div>
            </div>
          </div>

          {/* Row 2: Color Theme Swatches + React / Trails Sliders */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-1 p-1 rounded bg-[#0E1014] border border-[#222630] overflow-x-auto max-w-full">
              {MILKDROP_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onChangeTheme(t.id)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    themeId === t.id
                      ? 'bg-[#222631] text-[#ECEEF2]'
                      : 'text-[#88909E] hover:text-[#ECEEF2]'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{
                      background:
                        t.id === 'preset'
                          ? `linear-gradient(135deg, ${currentPreset.primaryHex}, ${currentPreset.secondaryHex})`
                          : t.id === 'spectrum'
                            ? 'linear-gradient(135deg, #E5A93B, #48B884, #4DC4E0)'
                            : t.primary,
                    }}
                  />
                  <span>{t.name}</span>
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-5 text-[11px]">
              <div className="flex items-center gap-2 w-36">
                <span className="text-[#88909E] shrink-0">React</span>
                <input
                  type="range"
                  min={0.5}
                  max={2.4}
                  step={0.1}
                  value={sensitivity}
                  onChange={(e) => setSensitivity(parseFloat(e.target.value))}
                  className="studio-fader"
                  style={
                    {
                      '--fader-pct': `${((sensitivity - 0.5) / 1.9) * 100}%`,
                      '--fader-color': '#E5A93B',
                    } as React.CSSProperties
                  }
                />
                <span className="font-mono tabular-nums text-[#ECEEF2] w-7 text-right">
                  {sensitivity.toFixed(1)}x
                </span>
              </div>
              <div className="flex items-center gap-2 w-36">
                <span className="text-[#88909E] shrink-0">Trails</span>
                <input
                  type="range"
                  min={0.05}
                  max={0.4}
                  step={0.01}
                  value={0.45 - trailFade}
                  onChange={(e) =>
                    setTrailFade(Number((0.45 - parseFloat(e.target.value)).toFixed(2)))
                  }
                  className="studio-fader"
                  style={
                    {
                      '--fader-pct': `${((0.45 - trailFade - 0.05) / 0.35) * 100}%`,
                      '--fader-color': '#6C849E',
                    } as React.CSSProperties
                  }
                />
              </div>
            </div>
          </div>

          {/* Row 3: Category Filter Tabs & Search across 640+ Presets */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 pt-1">
            <div className="flex items-center gap-1 p-1 rounded bg-[#0E1014] border border-[#222630] overflow-x-auto no-scrollbar max-w-full">
              {VISUALIZER_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setPage(0);
                  }}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                    category === cat
                      ? 'bg-[#222631] text-[#ECEEF2]'
                      : 'text-[#88909E] hover:text-[#ECEEF2]'
                  }`}
                >
                  {cat}
                  {cat === 'Favorites' ? ` (${favoriteIds.length})` : ''}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:flex-none sm:min-w-[210px]">
                <Search className="w-3.5 h-3.5 text-[#636A78] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(0);
                  }}
                  placeholder={`Search ${library.length} visualizers...`}
                  className="w-full rounded bg-[#0E1014] border border-[#262A33] pl-8 pr-3 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#5B6270] focus:outline-none focus:border-[#E5A93B]"
                />
              </div>
              <button
                type="button"
                onClick={pickRandomPreset}
                className="px-2.5 py-1.5 rounded bg-[#1A1D23] hover:bg-[#242934] border border-[#2C313D] text-[12px] text-[#ECEEF2] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Dices className="w-3.5 h-3.5 text-[#E5A93B]" />
                <span>Random</span>
              </button>
            </div>
          </div>

          {/* Paginated Visualizer Grid */}
          {pageItems.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[#7A8291]">
              No animated visualizers match your filter. Try another category or clear the search.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 xl:grid-cols-6 gap-2">
              {pageItems.map((s) => {
                const active = s.id === currentPreset.id;
                const isFav = favSet.has(s.id);
                return (
                  <div
                    key={s.id}
                    className={`group relative rounded border transition-colors flex flex-col ${
                      active
                        ? 'bg-[#1F232C] border-[#E5A93B]/75'
                        : 'bg-[#0E1014] border-[#222630] hover:border-[#353C4A]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onChangeStyle(s.id);
                        setCountdownSec(cycleSeconds);
                      }}
                      className="px-2.5 pt-2.5 pb-2 text-left flex-1 min-w-0"
                    >
                      <div
                        className="h-[3px] w-full rounded-full mb-2 opacity-85"
                        style={{
                          background: `linear-gradient(90deg, ${s.primaryHex}, ${s.secondaryHex})`,
                        }}
                      />
                      <div
                        className={`text-[12px] font-semibold truncate pr-5 ${
                          active ? 'text-[#E5A93B]' : 'text-[#ECEEF2]'
                        }`}
                      >
                        {s.name}
                      </div>
                      <div className="text-[10px] text-[#7A8291] truncate mt-0.5">{s.vibe}</div>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleFavorite(s.id)}
                      aria-label={isFav ? `Unfavorite ${s.name}` : `Favorite ${s.name}`}
                      className={`absolute top-4 right-1.5 p-1 rounded transition-opacity ${
                        isFav
                          ? 'opacity-100 text-[#E5A93B]'
                          : 'opacity-70 sm:opacity-0 sm:group-hover:opacity-100 text-[#7A8291] hover:text-[#ECEEF2]'
                      }`}
                    >
                      <Heart className={`w-3 h-3 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1D2027] text-[11px] text-[#88909E] font-mono tabular-nums">
            <span>
              Showing {filteredPresets.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
              {Math.min(filteredPresets.length, (safePage + 1) * PAGE_SIZE)} of{' '}
              {filteredPresets.length} visualizers ({library.length} total)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-2.5 py-1 rounded border border-[#262A33] bg-[#0E1014] text-[#ECEEF2] disabled:opacity-35 hover:bg-[#1A1D23] inline-flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev</span>
              </button>
              <span className="px-2">
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="px-2.5 py-1 rounded border border-[#262A33] bg-[#0E1014] text-[#ECEEF2] disabled:opacity-35 hover:bg-[#1A1D23] inline-flex items-center gap-1"
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
