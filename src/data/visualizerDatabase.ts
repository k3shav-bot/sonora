export type VisualizerEngineId =
  | 'aurora'
  | 'rings'
  | 'tunnel'
  | 'lissajous'
  | 'starfield'
  | 'grid'
  | 'kaleido'
  | 'ferro'
  | 'plasma'
  | 'vu'
  | 'bars'
  | 'nebula'
  | 'spiral'
  | 'dna'
  | 'matrix'
  | 'orbit'
  | 'laser'
  | 'mandala';

export type VisualizerOverlayId = 'none' | 'shockwave' | 'scope' | 'stars' | 'ring';

export type VisualizerCategory =
  | 'All'
  | 'Favorites'
  | 'Warp & Tunnels'
  | 'Kaleidoscope'
  | 'Cosmic & Space'
  | 'Fluid & Plasma'
  | 'Spectrum & Bars'
  | 'Geometric'
  | 'Analog & Scope'
  | 'Club & Lasers';

export type VisualizerItemCategory = Exclude<VisualizerCategory, 'All' | 'Favorites'>;

export interface VisualizerPreset {
  id: string;
  name: string;
  pack: string;
  category: VisualizerItemCategory;
  engine: VisualizerEngineId;
  overlay: VisualizerOverlayId;
  vibe: string;
  symmetry: number;
  density: number;
  speed: number;
  zoom: number;
  spin: number;
  lineWidth: number;
  hueOffset: number;
  hueSpread: number;
  useFeedback: boolean;
  mirrorX: boolean;
  mirrorY: boolean;
  fillAlpha: number;
  beatBoost: number;
  primaryHex: string;
  secondaryHex: string;
  rgbPrimary: [number, number, number];
  rgbSecondary: [number, number, number];
}

const FAV_VISUALS_KEY = 'sonora-fav-visuals-v1';

export function loadFavoriteVisualIds(): string[] {
  try {
    const raw = localStorage.getItem(FAV_VISUALS_KEY);
    if (!raw) return ['aurora', 'tunnel', 'kaleido', 'mandala'];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveFavoriteVisualIds(ids: string[]): void {
  try {
    localStorage.setItem(FAV_VISUALS_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function seededUnit(seed: number, salt: number): number {
  const x = Math.sin(seed * 0.00213 + salt * 19.317) * 43758.5453123;
  return x - Math.floor(x);
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hn < 60) [r, g, b] = [c, x, 0];
  else if (hn < 120) [r, g, b] = [x, c, 0];
  else if (hn < 180) [r, g, b] = [0, c, x];
  else if (hn < 240) [r, g, b] = [0, x, c];
  else if (hn < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

const CORE_TWELVE: VisualizerPreset[] = [
  {
    id: 'aurora',
    name: 'Aurora Ribbon',
    pack: 'Sonora Core',
    category: 'Fluid & Plasma',
    engine: 'aurora',
    overlay: 'none',
    vibe: 'Flowing harmonic ribbons',
    symmetry: 5,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 2,
    hueOffset: 36,
    hueSpread: 90,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.05,
    beatBoost: 1,
    primaryHex: '#E5A93B',
    secondaryHex: '#6C849E',
    rgbPrimary: [229, 169, 59],
    rgbSecondary: [108, 132, 158],
  },
  {
    id: 'rings',
    name: 'Solar Spectrum Ring',
    pack: 'Sonora Core',
    category: 'Spectrum & Bars',
    engine: 'rings',
    overlay: 'none',
    vibe: '360° radial FFT core',
    symmetry: 2,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 2.4,
    hueOffset: 38,
    hueSpread: 120,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.24,
    beatBoost: 1.1,
    primaryHex: '#F2B84B',
    secondaryHex: '#4E7AA8',
    rgbPrimary: [242, 184, 75],
    rgbSecondary: [78, 122, 168],
  },
  {
    id: 'tunnel',
    name: 'Milkdrop Warp Tunnel',
    pack: 'Sonora Core',
    category: 'Warp & Tunnels',
    engine: 'tunnel',
    overlay: 'none',
    vibe: 'Zooming feedback vortex',
    symmetry: 6,
    density: 1,
    speed: 1,
    zoom: 1.036,
    spin: 0.014,
    lineWidth: 2.2,
    hueOffset: 42,
    hueSpread: 150,
    useFeedback: true,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0,
    beatBoost: 1.3,
    primaryHex: '#E5A93B',
    secondaryHex: '#4DC4E0',
    rgbPrimary: [229, 169, 59],
    rgbSecondary: [77, 196, 224],
  },
  {
    id: 'lissajous',
    name: 'Phosphor Lissajous',
    pack: 'Sonora Core',
    category: 'Analog & Scope',
    engine: 'lissajous',
    overlay: 'none',
    vibe: 'Stereo phase geometry',
    symmetry: 3,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 1.9,
    hueOffset: 150,
    hueSpread: 60,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0,
    beatBoost: 0.9,
    primaryHex: '#48B884',
    secondaryHex: '#3A7CA5',
    rgbPrimary: [72, 184, 132],
    rgbSecondary: [58, 124, 165],
  },
  {
    id: 'starfield',
    name: 'Starfield Hyperdrive',
    pack: 'Sonora Core',
    category: 'Cosmic & Space',
    engine: 'starfield',
    overlay: 'none',
    vibe: 'Kick-boosted nebula warp',
    symmetry: 4,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 1.8,
    hueOffset: 196,
    hueSpread: 80,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0,
    beatBoost: 1.4,
    primaryHex: '#4DC4E0',
    secondaryHex: '#8C9BB5',
    rgbPrimary: [77, 196, 224],
    rgbSecondary: [140, 155, 181],
  },
  {
    id: 'grid',
    name: 'Horizon Terrain',
    pack: 'Sonora Core',
    category: 'Geometric',
    engine: 'grid',
    overlay: 'none',
    vibe: 'Scrolling 3D FFT peaks',
    symmetry: 4,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 1.5,
    hueOffset: 24,
    hueSpread: 110,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0,
    beatBoost: 1,
    primaryHex: '#EE7B54',
    secondaryHex: '#E5A93B',
    rgbPrimary: [238, 123, 84],
    rgbSecondary: [229, 169, 59],
  },
  {
    id: 'kaleido',
    name: 'Prism Kaleidoscope',
    pack: 'Sonora Core',
    category: 'Kaleidoscope',
    engine: 'kaleido',
    overlay: 'none',
    vibe: '8-fold symmetric mandala',
    symmetry: 8,
    density: 1,
    speed: 1,
    zoom: 1.016,
    spin: 0.008,
    lineWidth: 1.9,
    hueOffset: 200,
    hueSpread: 180,
    useFeedback: true,
    mirrorX: true,
    mirrorY: false,
    fillAlpha: 0,
    beatBoost: 1.15,
    primaryHex: '#63D2FF',
    secondaryHex: '#E5A93B',
    rgbPrimary: [99, 210, 255],
    rgbSecondary: [229, 169, 59],
  },
  {
    id: 'ferro',
    name: 'Liquid Ferrofluid',
    pack: 'Sonora Core',
    category: 'Fluid & Plasma',
    engine: 'ferro',
    overlay: 'none',
    vibe: 'Organic bass polar blob',
    symmetry: 5,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 1.8,
    hueOffset: 40,
    hueSpread: 70,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.16,
    beatBoost: 1.25,
    primaryHex: '#DCE1EA',
    secondaryHex: '#6E7685',
    rgbPrimary: [220, 225, 234],
    rgbSecondary: [110, 118, 133],
  },
  {
    id: 'plasma',
    name: 'Harmonic Plasma',
    pack: 'Sonora Core',
    category: 'Fluid & Plasma',
    engine: 'plasma',
    overlay: 'none',
    vibe: 'Interfering sine dot field',
    symmetry: 6,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 1.5,
    hueOffset: 168,
    hueSpread: 140,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.65,
    beatBoost: 1,
    primaryHex: '#48B884',
    secondaryHex: '#E5A93B',
    rgbPrimary: [72, 184, 132],
    rgbSecondary: [229, 169, 59],
  },
  {
    id: 'vu',
    name: 'Twin VU & Vinyl',
    pack: 'Sonora Core',
    category: 'Analog & Scope',
    engine: 'vu',
    overlay: 'none',
    vibe: 'Analog needles + turntable',
    symmetry: 2,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 2,
    hueOffset: 38,
    hueSpread: 40,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.2,
    beatBoost: 1,
    primaryHex: '#E5A93B',
    secondaryHex: '#88909E',
    rgbPrimary: [229, 169, 59],
    rgbSecondary: [136, 144, 158],
  },
  {
    id: 'bars',
    name: 'Mirrored Peak Bars',
    pack: 'Sonora Core',
    category: 'Spectrum & Bars',
    engine: 'bars',
    overlay: 'none',
    vibe: 'Classic Poweramp equalizer',
    symmetry: 2,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 2,
    hueOffset: 38,
    hueSpread: 95,
    useFeedback: false,
    mirrorX: false,
    mirrorY: true,
    fillAlpha: 0.9,
    beatBoost: 1,
    primaryHex: '#E5A93B',
    secondaryHex: '#48B884',
    rgbPrimary: [229, 169, 59],
    rgbSecondary: [72, 184, 132],
  },
  {
    id: 'nebula',
    name: 'Shockwave Bloom',
    pack: 'Sonora Core',
    category: 'Cosmic & Space',
    engine: 'nebula',
    overlay: 'stars',
    vibe: 'Beat-triggered rings + orb',
    symmetry: 6,
    density: 1,
    speed: 1,
    zoom: 1,
    spin: 0,
    lineWidth: 2.2,
    hueOffset: 16,
    hueSpread: 130,
    useFeedback: false,
    mirrorX: false,
    mirrorY: false,
    fillAlpha: 0.12,
    beatBoost: 1.4,
    primaryHex: '#EE7B54',
    secondaryHex: '#4DC4E0',
    rgbPrimary: [238, 123, 84],
    rgbSecondary: [77, 196, 224],
  },
];

interface PackSpec {
  category: VisualizerItemCategory;
  pack: string;
  engines: VisualizerEngineId[];
  overlays: VisualizerOverlayId[];
  allowFeedback: boolean;
  prefixes: string[];
  nouns: string[];
  vibes: string[];
  hueCenters: number[];
}

const PACK_SPECS: PackSpec[] = [
  {
    category: 'Warp & Tunnels',
    pack: 'Vortex Milkdrop',
    engines: ['tunnel', 'spiral', 'nebula'],
    overlays: ['none', 'shockwave', 'ring', 'scope'],
    allowFeedback: true,
    prefixes: [
      'Hyper', 'Amber', 'Obsidian', 'Velvet', 'Quantum', 'Cobalt', 'Solar', 'Crimson', 'Echo', 'Slipstream', 'Zero-G', 'Ion', 'Mach', 'Chrono',
    ],
    nouns: ['Vortex', 'Corridor', 'Wormhole', 'Singularity', 'Conduit', 'Implosion'],
    vibes: ['Zoom feedback warp', 'Spinning bass tunnel', 'Inward gravity fold', 'Polygonal slipstream'],
    hueCenters: [36, 185, 16, 152, 212, 275],
  },
  {
    category: 'Kaleidoscope',
    pack: 'Prism Mandala',
    engines: ['kaleido', 'mandala'],
    overlays: ['none', 'ring', 'shockwave', 'scope'],
    allowFeedback: true,
    prefixes: [
      'Crystal', 'Cathedral', 'Lotus', 'Mirage', 'Spectral', 'Gilded', 'Mosaic', 'Stained', 'Refracted', 'Diamond', 'Opal', 'Origami', 'Fractal', 'Crown',
    ],
    nouns: ['Kaleidoscope', 'Mandala', 'Rosette', 'Prism', 'Bloom', 'Symmetry'],
    vibes: ['Multi-fold mirror burst', 'Sacred rose curves', 'Feedback glass petals', 'Beat-synced lattice'],
    hueCenters: [195, 38, 328, 155, 255, 22],
  },
  {
    category: 'Cosmic & Space',
    pack: 'Deep Cosmos',
    engines: ['starfield', 'spiral', 'orbit', 'nebula'],
    overlays: ['none', 'stars', 'shockwave', 'ring'],
    allowFeedback: false,
    prefixes: [
      'Andromeda', 'Pulsar', 'Quasar', 'Orion', 'Supernova', 'Astral', 'Lunar', 'Helios', 'Comet', 'Vela', 'Event', 'Nebula', 'Zenith', 'Kepler',
    ],
    nouns: ['Drift', 'Hyperdrive', 'Halo', 'Cluster', 'Horizon', 'Galaxy'],
    vibes: ['Kick-warped star stream', 'Logarithmic arm spin', 'Atomic orbital shell', 'Deep space shockwave'],
    hueCenters: [204, 174, 42, 224, 18, 286],
  },
  {
    category: 'Fluid & Plasma',
    pack: 'Harmonic Fluid',
    engines: ['aurora', 'ferro', 'plasma', 'dna'],
    overlays: ['none', 'scope', 'ring', 'shockwave'],
    allowFeedback: false,
    prefixes: [
      'Liquid', 'Boreal', 'Mercury', 'Molten', 'Silken', 'Tidal', 'Electric', 'Magnetic', 'Thermal', 'Glacier', 'Biolume', 'Amber', 'Vapor', 'Chroma',
    ],
    nouns: ['Aurora', 'Ferrofluid', 'Plasma', 'Current', 'Helix', 'Ribbon'],
    vibes: ['Silky sine interference', 'Polar bass membrane', 'Multi-layer FFT ribbon', 'Dual-strand wave flow'],
    hueCenters: [158, 38, 192, 14, 128, 210],
  },
  {
    category: 'Spectrum & Bars',
    pack: 'Poweramp EQ',
    engines: ['bars', 'rings', 'matrix'],
    overlays: ['none', 'scope', 'ring', 'shockwave'],
    allowFeedback: false,
    prefixes: [
      'Studio', 'Sub-Bass', 'Digital', 'Concert', 'Monolith', 'Chrome', 'Phosphor', 'Neon', 'Kinetic', 'Hi-Res', 'Peak', 'Lossless', 'Turbo',
    ],
    nouns: ['Equalizer', 'Spectrum', 'Cascade', 'Ring', 'Monolith', 'Towers'],
    vibes: ['Peak-hold mirror bars', 'Radial 360° FFT burst', 'Vertical spectral rain', 'Punchy club analyzer'],
    hueCenters: [40, 152, 195, 22, 0, 218],
  },
  {
    category: 'Geometric',
    pack: 'Wireframe Geo',
    engines: ['grid', 'mandala', 'orbit', 'dna'],
    overlays: ['none', 'stars', 'ring', 'scope'],
    allowFeedback: false,
    prefixes: [
      'Vector', 'Cyber', 'Isometric', 'Synth', 'Polygon', 'Tectonic', 'Alpine', 'Wireframe', 'Apex', 'Tensor', 'Matrix', 'Axis', 'Vertex',
    ],
    nouns: ['Terrain', 'Lattice', 'Ridge', 'Shell', 'Helix', 'Horizon'],
    vibes: ['Scrolling 3D peak mesh', 'Phase-locked polygon', 'Concentric orbital rings', 'Harmonic wireframe'],
    hueCenters: [24, 188, 42, 158, 340, 214],
  },
  {
    category: 'Analog & Scope',
    pack: 'Lab Oscilloscope',
    engines: ['lissajous', 'vu', 'dna', 'aurora'],
    overlays: ['none', 'scope', 'ring'],
    allowFeedback: false,
    prefixes: [
      'Vintage', 'CRT', 'Tube', 'Broadcast', 'Tape', 'Master', 'Reel', 'Console', 'Tek', 'Gold', 'Warm', 'Studio',
    ],
    nouns: ['Lissajous', 'Scope', 'Turntable', 'Meters', 'Trace', 'Phase'],
    vibes: ['Stereo X/Y phase trace', 'Analog ballistic needles', 'Phosphor beam decay', 'Warm mastering trace'],
    hueCenters: [146, 38, 188, 46, 26, 200],
  },
  {
    category: 'Club & Lasers',
    pack: 'Arena Laser',
    engines: ['laser', 'matrix', 'rings', 'tunnel'],
    overlays: ['none', 'shockwave', 'stars', 'ring'],
    allowFeedback: true,
    prefixes: [
      'Arena', 'Festival', 'Rave', 'Strobe', 'Midnight', 'Afterhour', 'Mainstage', 'Techno', 'Ibiza', 'Berlin', 'Warehouse', 'Ultra',
    ],
    nouns: ['Lasers', 'Beams', 'Show', 'Canopy', 'Pulse', 'Strobe'],
    vibes: ['Sweeping stage fans', 'Beat-triggered canopy', 'Club zoom trail', 'High-energy rain'],
    hueCenters: [42, 192, 12, 150, 320, 268],
  },
];

let cachedLibrary: VisualizerPreset[] | null = null;

export function getVisualizerLibrary(): VisualizerPreset[] {
  if (cachedLibrary) return cachedLibrary;

  const list: VisualizerPreset[] = [...CORE_TWELVE];
  const seenNames = new Set(list.map((p) => p.name.toLowerCase()));
  let counter = 1;

  for (const spec of PACK_SPECS) {
    for (let pi = 0; pi < spec.prefixes.length; pi++) {
      for (let ni = 0; ni < spec.nouns.length; ni++) {
        // Generate ~65-75 unique presets per category => 552+ total
        const prefix = spec.prefixes[pi];
        const noun = spec.nouns[ni];
        const baseName = `${prefix} ${noun}`;
        const name = seenNames.has(baseName.toLowerCase())
          ? `${baseName} ${['II', 'MK2', 'X', 'Pro', 'Deep'][counter % 5]}`
          : baseName;
        if (seenNames.has(name.toLowerCase())) continue;
        seenNames.add(name.toLowerCase());

        const id = `viz-${counter.toString().padStart(3, '0')}`;
        const seed = hashStr(`${spec.category}:${name}:${counter}`);
        const u = (salt: number) => seededUnit(seed, salt);

        const engine = spec.engines[(pi + ni + counter) % spec.engines.length];
        const overlay = u(1) > 0.45 ? spec.overlays[Math.floor(u(2) * spec.overlays.length)] : 'none';
        const useFeedback =
          engine === 'tunnel' ||
          engine === 'kaleido' ||
          (spec.allowFeedback && u(3) > 0.58);

        const hueBase =
          (spec.hueCenters[Math.floor(u(4) * spec.hueCenters.length)] + (u(5) - 0.5) * 34 + 360) %
          360;
        const hueSpread = Math.round(35 + u(6) * 185);
        const sat1 = 0.62 + u(7) * 0.28;
        const lit1 = 0.55 + u(8) * 0.14;
        const rgbPrimary = hslToRgb(hueBase, sat1, lit1);
        const rgbSecondary = hslToRgb(hueBase + 75 + u(9) * 120, 0.42 + u(10) * 0.34, 0.48 + u(11) * 0.14);

        const inward = useFeedback && u(12) < 0.22;
        const zoom = useFeedback
          ? inward
            ? Number((0.972 + u(13) * 0.016).toFixed(4))
            : Number((1.012 + u(13) * 0.045).toFixed(4))
          : 1;
        const spin = useFeedback
          ? Number(((u(14) - 0.5) * 0.056).toFixed(4))
          : 0;

        const symmetry =
          engine === 'kaleido' || engine === 'mandala'
            ? [4, 5, 6, 7, 8, 9, 10, 12, 14, 16][Math.floor(u(15) * 10)]
            : engine === 'tunnel' || engine === 'ferro'
              ? [3, 4, 5, 6, 7, 8, 10, 12][Math.floor(u(15) * 8)]
              : Math.max(2, Math.floor(2 + u(15) * 10));

        const variantTag = useFeedback ? (inward ? 'Inward warp' : 'Trail warp') : spec.vibes[counter % spec.vibes.length];

        list.push({
          id,
          name,
          pack: spec.pack,
          category: spec.category,
          engine,
          overlay,
          vibe: `${variantTag} · ${symmetry}×`,
          symmetry,
          density: Number((0.55 + u(16) * 1.15).toFixed(2)),
          speed: Number((0.48 + u(17) * 1.65).toFixed(2)),
          zoom,
          spin,
          lineWidth: Number((1.1 + u(18) * 2.1).toFixed(2)),
          hueOffset: Math.round(hueBase),
          hueSpread,
          useFeedback,
          mirrorX: u(19) > 0.62,
          mirrorY: engine === 'bars' ? u(20) > 0.25 : u(20) > 0.78,
          fillAlpha: Number((0.04 + u(21) * 0.24).toFixed(2)),
          beatBoost: Number((0.75 + u(22) * 1.0).toFixed(2)),
          primaryHex: rgbToHex(rgbPrimary),
          secondaryHex: rgbToHex(rgbSecondary),
          rgbPrimary,
          rgbSecondary,
        });

        counter += 1;
      }
    }
  }

  cachedLibrary = list;
  return list;
}

export function findVisualizerById(id: string): VisualizerPreset {
  const lib = getVisualizerLibrary();
  return lib.find((v) => v.id === id) || lib[0];
}

export const VISUALIZER_CATEGORIES: VisualizerCategory[] = [
  'All',
  'Favorites',
  'Warp & Tunnels',
  'Kaleidoscope',
  'Cosmic & Space',
  'Fluid & Plasma',
  'Spectrum & Bars',
  'Geometric',
  'Analog & Scope',
  'Club & Lasers',
];
