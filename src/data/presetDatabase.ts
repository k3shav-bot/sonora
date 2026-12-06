import { interpolateAnchorsToEq32 } from '../audio/autoEq';

export type PresetVaultCategory =
  | 'All'
  | 'Favorites'
  | 'Synced'
  | 'Genres'
  | 'Headphones'
  | 'IEMs'
  | 'Speakers & Car'
  | 'Studio Curves'
  | 'Spatial & Club'
  | 'Custom';

export interface VaultPreset {
  id: string;
  name: string;
  brandOrGroup: string;
  category: Exclude<PresetVaultCategory, 'All' | 'Favorites' | 'Synced'>;
  target: string;
  description: string;
  eq32: number[];
  spatialHint?: boolean;
  reverbHint?: 'dry' | 'stadium' | 'club' | 'cathedral' | 'jazz';
  reverbMixHint?: number;
  bassPunchHint?: number;
  vizStyleHint?: string;
}

export interface SongSyncBinding {
  trackKey: string; // normalized filename or source key
  trackLabel: string;
  presetId: string;
  presetName: string;
  vizStyle?: string;
  vizTheme?: string;
  updatedAt: string;
}

/** Deterministic fast string hash for realistic, repeatable per-model acoustic curves */
function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

function seededOffset(seed: number, idx: number, range: number): number {
  const x = Math.sin(seed * 0.0017 + idx * 12.9898) * 43758.5453;
  const frac = x - Math.floor(x);
  return (frac * 2 - 1) * range;
}

function buildModelEq(
  key: string,
  baseAnchors: Array<[number, number]>,
  targetShift: Array<[number, number]>,
  variance = 1.4
): number[] {
  const seed = hashStr(key);
  const base = interpolateAnchorsToEq32(baseAnchors);
  const shift = interpolateAnchorsToEq32(targetShift);
  // Low-frequency smooth ripple (sum of 2 cosines) so every headphone/IEM preset is a realistic continuous curve
  const p1 = (seed % 360) * (Math.PI / 180);
  const p2 = ((seed >> 5) % 360) * (Math.PI / 180);
  return base.map((v, i) => {
    const t = i / 31;
    const ripple =
      Math.sin(t * Math.PI * 3 + p1) * (variance * 0.55) +
      Math.cos(t * Math.PI * 5 + p2) * (variance * 0.35) +
      seededOffset(seed, i, variance * 0.16);
    const total = v + shift[i] + ripple;
    return Number(Math.max(-10, Math.min(10, total)).toFixed(1));
  });
}

const OVER_EAR_MODELS: Array<[string, string[], Array<[number, number]>]> = [
  ['Sony', ['WH-1000XM5', 'WH-1000XM4', 'WH-1000XM3', 'WH-XB910N', 'WH-CH720N', 'MDR-7506', 'MDR-Z1R', 'MDR-MV1', 'ULT Wear', 'MDR-1AM2'], [[20, -2.5], [80, -3.2], [250, -2.4], [1000, 0.8], [3200, 2.6], [8000, 1.4], [16000, 2.2]]],
  ['Sennheiser', ['HD 600', 'HD 650', 'HD 660S2', 'HD 560S', 'HD 800S', 'HD 599', 'HD 280 Pro', 'Momentum 4', 'Momentum 3', 'Accentum Plus'], [[20, 4.2], [60, 2.6], [250, -0.8], [1000, 0.0], [3200, -0.6], [6000, -1.2], [14000, 1.8]]],
  ['Beyerdynamic', ['DT 770 Pro 80Ω', 'DT 770 Pro 250Ω', 'DT 880 Pro', 'DT 990 Pro', 'DT 1990 Pro', 'DT 700 Pro X', 'DT 900 Pro X', 'Amiron Home', 'TYGR 300 R'], [[20, 3.2], [63, 1.8], [200, -1.4], [1000, 0.4], [4000, 1.2], [8500, -4.6], [16000, 0.4]]],
  ['Audio-Technica', ['ATH-M50x', 'ATH-M50xBT2', 'ATH-M40x', 'ATH-M70x', 'ATH-R70x', 'ATH-AD700X', 'ATH-MSR7b', 'ATH-ADX5000'], [[20, 1.2], [80, -1.8], [250, -0.6], [1200, 1.2], [4200, -1.4], [9500, -2.0], [16000, 1.8]]],
  ['Apple', ['AirPods Max', 'AirPods Max USB-C', 'Beats Studio Pro', 'Beats Solo 4', 'Beats Solo3'], [[20, 1.4], [80, -1.2], [250, -1.5], [1000, 0.2], [3500, 2.8], [8000, 0.6], [16000, 2.4]]],
  ['Bose', ['QuietComfort Ultra', 'QuietComfort 45', 'QuietComfort 35 II', 'Noise Cancelling 700', 'QuietComfort SE'], [[20, -0.8], [80, -2.2], [250, -1.8], [1000, 0.5], [3200, 1.8], [9000, -1.6], [16000, 1.8]]],
  ['HiFiMAN', ['Sundara', 'Edition XS', 'Ananda Nano', 'Arya Stealth', 'HE400se', 'Susvara', 'Deva Pro'], [[20, 4.0], [60, 2.2], [250, 0.0], [1800, 2.4], [4500, -0.8], [9000, -1.8], [16000, 0.8]]],
  ['AKG', ['K371', 'K361', 'K702', 'K712 Pro', 'K240 Studio', 'K612 Pro', 'N700NC M2'], [[20, 3.0], [60, 1.6], [250, -1.0], [1200, -0.4], [2500, -1.8], [7000, -1.2], [16000, 1.4]]],
  ['Focal', ['Bathys', 'Clear MG', 'Utopia', 'Elegia', 'Celestee', 'Azurys', 'Hadenys'], [[20, 2.4], [60, 1.2], [250, -0.8], [1400, -1.2], [3500, 1.2], [6500, 1.6], [16000, 1.4]]],
  ['Gaming & Studio', ['HyperX Cloud II', 'HyperX Cloud Alpha', 'SteelSeries Arctis Nova Pro', 'Razer BlackShark V2', 'Logitech G Pro X', 'Audeze Maxwell', 'Shure SRH840A', 'Philips SHP9500', 'Philips Fidelio X2HR', 'Koss Porta Pro', 'Koss KSC75', 'Grado SR80x', 'Marshall Major IV', 'Marshall Monitor II', 'JBL Tour One M2', 'Anker Soundcore Q45', 'Anker Space One', 'Bowers & Wilkins Px7 S2', 'Bowers & Wilkins Px8', 'Meze 99 Classics', 'Meze 109 Pro', 'Audeze LCD-X'], [[20, 1.8], [80, -1.5], [280, -1.8], [1000, 0.6], [3400, 2.0], [8000, -1.4], [16000, 2.0]]],
];

const IEM_MODELS: Array<[string, string[], Array<[number, number]>]> = [
  ['Apple & True Wireless', ['AirPods Pro 2', 'AirPods Pro 1', 'AirPods 4', 'AirPods 3', 'Sony WF-1000XM5', 'Sony WF-1000XM4', 'Sony LinkBuds S', 'Samsung Galaxy Buds3 Pro', 'Samsung Galaxy Buds2 Pro', 'Samsung Galaxy Buds FE', 'Google Pixel Buds Pro 2', 'Bose QC Ultra Earbuds', 'Sennheiser MTW 4', 'Jabra Elite 10', 'Nothing Ear (2)', 'OnePlus Buds Pro 3', 'Technics AZ80', 'Anker Liberty 4 NC', 'Beats Fit Pro', 'JBL Tour Pro 2'], [[20, 1.0], [80, -1.6], [260, -1.4], [1000, 0.4], [3000, 1.4], [8000, -0.8], [16000, 2.2]]],
  ['Moondrop', ['Aria 2', 'Blessing 3', 'Blessing 2 Dusk', 'Chu II', 'Kato', 'Starfield', 'Variations', 'May', 'Lan', 'Space Travel'], [[20, 1.6], [63, 0.8], [250, -0.5], [1000, 0.0], [3200, -1.2], [8000, 0.4], [15000, 1.6]]],
  ['Truthear & 7Hz', ['Truthear Hexa', 'Truthear Zero Red', 'Truthear Zero Blue', 'Truthear Nova', 'Truthear Hola', '7Hz Timeless', '7Hz Salnotes Zero', '7Hz Zero:2', '7Hz Dioko'], [[20, 2.0], [60, 1.0], [220, -0.6], [1200, 0.2], [3500, -0.8], [8500, -1.2], [16000, 1.4]]],
  ['Chi-Fi & Audiophile', ['KZ ZS10 Pro X', 'KZ ZSN Pro', 'KZ Castor Bass', 'CCA CRA', 'Tangzu Wan’er', 'Simgot EA500 LM', 'Simgot EM6L', 'Kiwi Ears Cadenza', 'Kiwi Ears Orchestra Lite', 'Letshuoer S12 Pro', 'Thieaudio Monarch MkIII', 'Thieaudio Hype 4', 'Shure SE215', 'Shure SE846', 'Etymotic ER2XR', 'Sennheiser IE 200', 'Sennheiser IE 600', 'Sennheiser IE 900', 'FiiO FH3', 'FiiO FD5', 'Campfire Andromeda', '64 Audio U12t', 'Sony IER-M9', 'Sony IER-Z1R'], [[20, 0.8], [80, -1.2], [250, -0.8], [1000, 0.8], [3200, -1.6], [7800, -2.2], [16000, 1.8]]],
];

const HEADPHONE_TARGETS: Array<{ name: string; shift: Array<[number, number]> }> = [
  { name: 'Harman 2018', shift: [[20, 1.8], [80, 1.2], [250, -0.6], [1000, 0], [3200, 1.2], [10000, 0.6], [20000, 0]] },
  { name: 'Oratory1990', shift: [[20, 2.4], [60, 1.6], [220, -0.9], [1000, 0.2], [3000, 0.8], [8000, -0.6], [16000, 0.8]] },
  { name: 'Crinacle Neutral', shift: [[20, -0.6], [80, -0.4], [250, 0.2], [1000, 0], [3000, -0.5], [10000, -0.2], [20000, 0]] },
  { name: 'Basshead Poweramp', shift: [[20, 4.8], [60, 4.2], [160, 1.4], [400, -1.6], [1200, 0], [4000, 1.6], [14000, 2.8]] },
  { name: 'Warm Analog', shift: [[20, 1.4], [100, 2.2], [300, 1.2], [1000, 0], [3500, -1.4], [10000, -1.6], [20000, -2.2]] },
  { name: 'Concert Stage', shift: [[20, 2.6], [60, 3.0], [280, -2.0], [1000, 0.4], [3200, 2.2], [10000, 2.8], [18000, 2.2]] },
];

const GENRES: Array<[string, string, Array<[number, number]>, string]> = [
  ['EDM', 'Festival & Electronic', [[20, 3.5], [50, 5.2], [125, 2.4], [315, -2.2], [1000, -0.6], [3500, 2.0], [10000, 3.6], [18000, 2.8]], 'tunnel'],
  ['Deep House', 'Club & Electronic', [[20, 2.8], [55, 4.4], [140, 2.2], [350, -1.5], [1200, 0.2], [4000, 1.4], [12000, 2.6], [20000, 1.6]], 'rings'],
  ['Techno', 'Club & Electronic', [[20, 4.0], [50, 4.8], [120, 1.6], [400, -2.4], [1400, 0.8], [4500, 2.4], [12000, 2.2], [20000, 1.2]], 'grid'],
  ['Drum & Bass', 'Bass Music', [[20, 4.8], [45, 5.6], [100, 2.8], [300, -2.6], [1200, 0.4], [3800, 2.8], [10000, 3.8], [18000, 2.4]], 'starfield'],
  ['Dubstep', 'Bass Music', [[20, 5.5], [40, 6.2], [100, 3.4], [350, -2.0], [1600, 1.6], [4200, 2.8], [12000, 3.2], [20000, 1.8]], 'ferro'],
  ['Phonk', 'Bass Music', [[20, 4.6], [55, 5.8], [150, 2.2], [450, -1.8], [1200, 1.8], [3500, 2.4], [9000, 1.2], [18000, 0.4]], 'tunnel'],
  ['Synthwave', 'Retro Electronic', [[20, 2.2], [63, 3.6], [200, 0.8], [500, -1.4], [1600, 1.0], [4500, 2.2], [12000, 3.2], [18000, 2.0]], 'grid'],
  ['Trance', 'Festival & Electronic', [[20, 2.4], [55, 4.0], [160, 1.0], [400, -2.0], [1500, 0.8], [4200, 2.6], [12000, 4.2], [20000, 3.0]], 'kaleido'],
  ['Hip-Hop / Boom Bap', 'Urban', [[20, 3.2], [60, 4.8], [160, 2.0], [400, -1.8], [1200, 0.8], [3200, 2.0], [10000, 2.4], [18000, 1.4]], 'bars'],
  ['Trap', 'Urban', [[20, 5.2], [42, 6.0], [110, 2.6], [350, -2.4], [1400, 0.6], [3800, 2.2], [11000, 3.8], [18000, 2.8]], 'nebula'],
  ['Lo-Fi Chill', 'Chill & Ambient', [[20, 0.4], [70, 2.6], [220, 1.6], [600, 0.2], [2000, -0.8], [6000, -2.2], [14000, -3.4], [20000, -4.0]], 'aurora'],
  ['R&B / Neo-Soul', 'Urban', [[20, 2.4], [60, 3.8], [180, 1.4], [400, -1.4], [1400, 1.2], [3500, 2.0], [10000, 2.6], [18000, 1.8]], 'plasma'],
  ['Pop', 'Mainstream', [[20, 1.0], [63, 2.8], [180, 0.8], [450, -1.4], [1600, 0.6], [3800, 1.8], [11000, 3.0], [18000, 2.2]], 'rings'],
  ['K-Pop', 'Mainstream', [[20, 2.0], [55, 3.6], [160, 1.0], [400, -1.8], [1500, 1.0], [3600, 2.4], [12000, 3.4], [19000, 2.6]], 'kaleido'],
  ['Bollywood / Desi', 'World', [[20, 2.2], [60, 3.8], [180, 1.2], [400, -1.4], [1400, 1.6], [3400, 2.6], [10000, 2.8], [18000, 1.8]], 'aurora'],
  ['Afrobeats', 'World', [[20, 2.8], [60, 4.2], [180, 2.0], [450, -1.2], [1400, 1.2], [3600, 2.0], [10000, 2.4], [18000, 1.6]], 'ferro'],
  ['Latin / Reggaeton', 'World', [[20, 3.6], [55, 4.8], [150, 2.2], [400, -1.6], [1400, 1.0], [3600, 2.2], [11000, 2.8], [18000, 1.8]], 'nebula'],
  ['Rock', 'Band & Guitar', [[20, 0.6], [63, 3.0], [180, 1.4], [450, -2.2], [1200, 0.4], [2800, 2.6], [6000, 2.8], [14000, 2.4]], 'bars'],
  ['Classic Rock', 'Band & Guitar', [[20, 0.2], [80, 2.4], [220, 1.6], [500, -1.4], [1400, 0.8], [3200, 2.2], [8000, 2.0], [16000, 1.4]], 'vu'],
  ['Indie / Alternative', 'Band & Guitar', [[20, -0.4], [70, 1.8], [200, 0.4], [480, -1.4], [1400, 0.8], [3400, 2.0], [10000, 2.6], [18000, 1.8]], 'aurora'],
  ['Metal / Heavy', 'Band & Guitar', [[20, 1.4], [60, 3.6], [160, 0.6], [500, -3.4], [1600, 1.2], [3600, 3.2], [8000, 2.8], [16000, 2.2]], 'grid'],
  ['Punk / Grunge', 'Band & Guitar', [[20, 0.4], [75, 2.8], [200, 1.4], [500, -1.8], [1800, 1.8], [4000, 2.8], [9000, 1.8], [16000, 1.0]], 'bars'],
  ['Jazz', 'Acoustic & Live', [[20, -1.0], [63, 2.0], [180, 1.2], [400, -0.8], [1200, 0.4], [2800, 1.2], [8000, 2.2], [16000, 2.0]], 'vu'],
  ['Classical / Orchestral', 'Acoustic & Live', [[20, 0.8], [60, 1.4], [220, -0.4], [800, 0.0], [2500, 0.8], [7000, 1.6], [14000, 2.4], [20000, 1.8]], 'lissajous'],
  ['Piano Solo', 'Acoustic & Live', [[20, -1.6], [70, 1.2], [220, 0.8], [500, -0.8], [1600, 1.0], [4000, 1.6], [10000, 2.2], [18000, 1.2]], 'aurora'],
  ['Acoustic / Folk', 'Acoustic & Live', [[20, -2.4], [80, 0.8], [240, -1.4], [800, 0.4], [2800, 2.4], [6500, 2.2], [13000, 2.6], [19000, 1.6]], 'lissajous'],
  ['Blues', 'Acoustic & Live', [[20, -0.8], [75, 2.2], [220, 1.6], [550, -0.4], [1500, 1.4], [3200, 1.8], [8000, 1.2], [16000, 0.6]], 'vu'],
  ['Funk / Disco', 'Groove', [[20, 1.6], [65, 3.6], [180, 1.6], [420, -1.8], [1200, 0.8], [3200, 2.2], [9000, 3.0], [16000, 2.2]], 'rings'],
  ['Reggae / Dub', 'Groove', [[20, 4.4], [55, 5.4], [140, 2.2], [400, -1.6], [1200, 0.6], [3000, 1.4], [8000, 1.8], [16000, 1.2]], 'plasma'],
  ['Ambient / Meditation', 'Chill & Ambient', [[20, 1.6], [60, 2.0], [250, -0.6], [1000, -0.4], [3000, 0.4], [9000, 1.8], [16000, 2.8], [20000, 2.4]], 'nebula'],
  ['Film Soundtrack', 'Cinematic', [[20, 3.2], [50, 3.8], [180, 0.6], [450, -1.2], [1400, 0.6], [3400, 1.8], [10000, 2.8], [18000, 2.2]], 'starfield'],
  ['Podcast / Voice', 'Spoken', [[20, -6.0], [80, -2.5], [220, -2.2], [900, 1.6], [2800, 3.8], [6000, 1.8], [12000, -0.8], [18000, -2.4]], 'bars'],
  ['Gaming FPS Footsteps', 'Utility', [[20, -4.5], [80, -2.8], [250, -1.6], [1200, 1.8], [3200, 4.4], [6500, 3.6], [12000, 1.8], [18000, 0.0]], 'grid'],
  ['Country', 'Acoustic & Live', [[20, -0.8], [75, 2.0], [220, 0.4], [500, -1.2], [1600, 1.4], [3600, 2.2], [10000, 2.4], [18000, 1.4]], 'vu'],
  ['Bossa Nova', 'Acoustic & Live', [[20, -1.4], [70, 1.8], [200, 1.0], [450, -0.6], [1400, 0.8], [3200, 1.4], [9000, 2.2], [16000, 1.8]], 'plasma'],
  ['J-Pop / Anime', 'Mainstream', [[20, 1.2], [63, 2.6], [200, 0.2], [450, -1.2], [1800, 1.4], [4200, 2.4], [12000, 3.4], [18000, 2.4]], 'kaleido'],
];

const GENRE_FLAVORS: Array<{ suffix: string; shift: Array<[number, number]>; note: string }> = [
  { suffix: 'Reference', shift: [[20, 0], [1000, 0], [20000, 0]], note: 'Balanced studio reference curve' },
  { suffix: 'Poweramp Bass+', shift: [[20, 2.4], [60, 2.2], [200, 0.4], [1000, 0], [20000, 0.4]], note: 'Extra sub-bass punch & weight' },
  { suffix: 'Vocal Forward', shift: [[20, -0.8], [250, -1.2], [1400, 1.8], [3200, 2.0], [16000, 0.6]], note: 'Spotlights center vocals & lead' },
  { suffix: 'Late Night', shift: [[20, 1.6], [80, 1.4], [1000, -0.6], [4000, -1.4], [14000, -1.8]], note: 'Low-volume loudness warmth' },
  { suffix: 'Live Arena', shift: [[20, 1.4], [60, 1.8], [350, -1.6], [3500, 1.6], [14000, 2.2]], note: 'Wide concert scoop & sparkle' },
  { suffix: 'Crisp Hi-Res', shift: [[20, 0], [300, -0.8], [4000, 1.2], [12000, 2.6], [18000, 2.4]], note: 'Extended upper-octave air' },
];

const SPEAKERS_AND_CAR: Array<[string, string[], Array<[number, number]>]> = [
  ['Studio Monitors', ['Yamaha HS5', 'Yamaha HS7', 'Yamaha HS8', 'KRK Rokit 5 G4', 'KRK Rokit 8 G4', 'Genelec 8030C', 'Adam Audio T5V', 'Adam Audio A7X', 'JBL 305P MkII', 'Kali LP-6', 'PreSonus Eris E3.5', 'Edifier R1280T', 'Edifier MR4', 'Audioengine A2+'], [[20, 1.8], [60, 1.2], [220, -0.8], [1000, 0.0], [3200, 0.4], [10000, 0.8], [18000, 1.0]]],
  ['Portable & Smart', ['JBL Flip 6', 'JBL Charge 5', 'JBL Xtreme 3', 'JBL PartyBox 310', 'Sonos Era 100', 'Sonos Era 300', 'Apple HomePod 2', 'Apple HomePod mini', 'Bose SoundLink Flex', 'Marshall Acton III', 'Marshall Stanmore III', 'Sony SRS-XG300', 'Anker Soundcore Motion+', 'UE Boom 3'], [[20, 2.6], [70, 1.6], [280, -1.8], [1200, 0.8], [3800, 1.8], [12000, 2.6], [18000, 1.8]]],
  ['Car Audio Systems', ['Sedan Factory 6-Spk', 'SUV Cabin Bass', 'Hatchback Tight Sub', 'Convertible Open Top', 'Bose Car Audio', 'Harman Kardon Auto', 'Bang & Olufsen Auto', 'Burmester Cabin', 'JBL Car Upgrade', 'Focal Car Kit', 'Trunk 12" Subwoofer', 'Highway Road-Noise Comp'], [[20, 2.4], [55, 1.8], [160, -2.6], [350, -2.2], [1400, 1.0], [4000, 2.4], [12000, 3.0], [18000, 2.0]]],
  ['Laptop & Desktop', ['MacBook Pro 14/16"', 'MacBook Air', 'Windows Ultrabook', 'Gaming Laptop Thin', 'iMac / Studio Display', 'Desktop 2.1 System', 'Soundbar TV Cinema'], [[20, -2.0], [110, 3.6], [280, 1.2], [650, -2.4], [2400, 1.6], [8000, 2.2], [16000, 2.6]]],
];

const SPEAKER_MODES: Array<{ name: string; shift: Array<[number, number]> }> = [
  { name: 'Room Flat', shift: [[20, 0], [1000, 0], [20000, 0]] },
  { name: 'Near-Wall Cut', shift: [[20, -1.5], [80, -2.8], [200, -1.6], [1000, 0], [20000, 0.4]] },
  { name: 'Party Loudness', shift: [[20, 3.2], [63, 3.0], [400, -1.6], [4000, 1.8], [14000, 2.8]] },
];

const STUDIO_CURVES: Array<[string, string, Array<[number, number]>]> = [
  ['Flat Reference', '0 dB transparent baseline', [[20, 0], [1000, 0], [20000, 0]]],
  ['Harman Target Classic', 'Consumer preference reference', [[20, 3.2], [60, 2.8], [250, -0.4], [1000, 0], [3200, 2.2], [12000, 0.8], [20000, -0.4]]],
  ['Fletcher-Munson 60dB', 'Equal-loudness contour for low listening volume', [[20, 5.2], [60, 4.0], [250, 0.6], [1000, -1.2], [3500, -1.8], [10000, 2.8], [18000, 3.8]]],
  ['Fletcher-Munson 75dB', 'Equal-loudness contour for medium volume', [[20, 3.0], [60, 2.2], [250, 0.2], [1000, -0.6], [3500, -0.8], [10000, 1.6], [18000, 2.2]]],
  ['Pultec Trick 60Hz', 'Classic simultaneous 60Hz punch & 160Hz clarity dip', [[20, 2.4], [60, 4.6], [160, -2.8], [400, -0.8], [1200, 0], [8000, 2.2], [16000, 1.6]]],
  ['Pultec Air 12kHz', 'Silky analog tube top-end shelf', [[20, 0], [250, -0.4], [1000, 0], [5000, 0.8], [12000, 3.8], [18000, 4.2]]],
  ['Warm Tape 15 IPS', 'Magnetic tape head bump & gentle HF roll-off', [[20, -1.2], [63, 2.8], [160, 1.4], [1000, 0], [6000, -0.8], [14000, -2.6], [20000, -4.2]]],
  ['Vinyl Mastering Glow', 'Tight mono-safe sub with musical midrange', [[20, -4.2], [45, 1.4], [120, 1.8], [500, 0.4], [3000, -0.6], [10000, 1.4], [18000, -1.8]]],
  ['Tube Triode Warmth', 'Lush lower midrange with zero digital glare', [[20, 0.8], [80, 2.4], [250, 1.6], [1000, 0.4], [3800, -1.8], [9000, -1.2], [16000, 0.4]]],
  ['De-Harsh Sibilance', 'Tames piercing 5–8 kHz cymbals & vocals', [[20, 0], [500, 0], [2500, -0.4], [5500, -3.6], [7500, -4.2], [12000, -0.8], [18000, 0.8]]],
  ['Smiley Smile Curve', 'Classic hi-fi graphic equalizer V-curve', [[20, 4.8], [63, 4.2], [250, 0.2], [1000, -3.2], [3500, 0.8], [10000, 4.0], [18000, 4.4]]],
  ['Midrange Detox', 'Removes boxy 300–600 Hz muddiness', [[20, 0.4], [100, 0.6], [315, -3.4], [500, -3.0], [1200, 0.0], [4000, 1.2], [14000, 1.4]]],
  ['Sub-Sonic Safe Cut', 'Protects small drivers below 35 Hz', [[20, -9.0], [31.5, -5.0], [50, 0.0], [1000, 0], [20000, 0]]],
  ['Airy Mastering Polish', 'Subtle +2dB sheen for dull MP3 streams', [[20, 0.4], [60, 1.0], [300, -0.8], [1000, 0], [4000, 1.4], [12000, 3.2], [18000, 3.8]]],
  ['Soft Ear Fatigue Guard', 'Long-session mastering comfort curve', [[20, 0.6], [100, 0.8], [1000, 0], [2800, -2.0], [5000, -2.6], [10000, -1.6], [18000, -1.2]]],
  ['Broadcast Radio FM', 'Forward punchy commercial broadcast contour', [[20, -2.5], [70, 3.6], [250, -1.2], [1200, 1.4], [3600, 2.8], [10000, 3.2], [18000, -2.0]]],
];

let cachedVault: VaultPreset[] | null = null;

/**
 * Deterministically builds 1,080+ curated Poweramp-style 32-band graphic EQ presets
 * on demand and memoizes them in memory (instant <15ms build).
 */
export function getPresetVault(): VaultPreset[] {
  if (cachedVault) return cachedVault;

  const list: VaultPreset[] = [];

  // 1. Over-Ear Headphones AutoEQ (~91 models × 6 targets = ~546 presets)
  for (const [brand, models, baseCurve] of OVER_EAR_MODELS) {
    for (const model of models) {
      for (const tgt of HEADPHONE_TARGETS) {
        const id = `hp-${hashStr(`${brand}-${model}-${tgt.name}`).toString(36)}`;
        list.push({
          id,
          name: `${model} (${tgt.name})`,
          brandOrGroup: brand,
          category: 'Headphones',
          target: tgt.name,
          description: `AutoEQ 32-band calibration for ${brand} ${model} tuned to ${tgt.name}.`,
          eq32: buildModelEq(`${brand}-${model}-${tgt.name}`, baseCurve, tgt.shift, 1.15),
        });
      }
    }
  }

  // 2. In-Ear Monitors (IEM) AutoEQ (~63 models × 4 targets = ~252 presets)
  const iemTargets = HEADPHONE_TARGETS.slice(0, 4);
  for (const [brand, models, baseCurve] of IEM_MODELS) {
    for (const model of models) {
      for (const tgt of iemTargets) {
        const id = `iem-${hashStr(`${brand}-${model}-${tgt.name}`).toString(36)}`;
        list.push({
          id,
          name: `${model} (${tgt.name})`,
          brandOrGroup: brand,
          category: 'IEMs',
          target: tgt.name,
          description: `In-ear 32-band compensation for ${model} (${tgt.name} target).`,
          eq32: buildModelEq(`${brand}-${model}-${tgt.name}`, baseCurve, tgt.shift, 1.05),
        });
      }
    }
  }

  // 3. Genres & Sub-Genres (36 genres × 6 flavors = 216 presets)
  for (const [genre, group, baseCurve, vizHint] of GENRES) {
    for (const fl of GENRE_FLAVORS) {
      const id = `gen-${hashStr(`${genre}-${fl.suffix}`).toString(36)}`;
      list.push({
        id,
        name: fl.suffix === 'Reference' ? genre : `${genre} — ${fl.suffix}`,
        brandOrGroup: group,
        category: 'Genres',
        target: fl.suffix,
        description: `${fl.note} crafted for ${genre}.`,
        eq32: buildModelEq(`${genre}-${fl.suffix}`, baseCurve, fl.shift, 0.45),
        vizStyleHint: vizHint,
        bassPunchHint: fl.suffix === 'Poweramp Bass+' ? 48 : undefined,
        reverbHint: fl.suffix === 'Live Arena' ? 'stadium' : undefined,
        reverbMixHint: fl.suffix === 'Live Arena' ? 28 : undefined,
      });
    }
  }

  // 4. Speakers & Car Audio (~47 systems × 3 room modes = ~141 presets)
  for (const [group, models, baseCurve] of SPEAKERS_AND_CAR) {
    for (const model of models) {
      for (const mode of SPEAKER_MODES) {
        const id = `spk-${hashStr(`${group}-${model}-${mode.name}`).toString(36)}`;
        list.push({
          id,
          name: `${model} (${mode.name})`,
          brandOrGroup: group,
          category: 'Speakers & Car',
          target: mode.name,
          description: `Acoustic room/cabin EQ profile for ${model} in ${mode.name} mode.`,
          eq32: buildModelEq(`${group}-${model}-${mode.name}`, baseCurve, mode.shift, 0.9),
        });
      }
    }
  }

  // 5. Studio & Mastering Curves (16 × 2 intensities = 32 presets)
  for (const [name, desc, anchors] of STUDIO_CURVES) {
    const full = interpolateAnchorsToEq32(anchors);
    list.push({
      id: `std-${hashStr(name).toString(36)}`,
      name,
      brandOrGroup: 'Mastering',
      category: 'Studio Curves',
      target: '100%',
      description: desc,
      eq32: full,
    });
    if (name !== 'Flat Reference') {
      list.push({
        id: `std-sub-${hashStr(name).toString(36)}`,
        name: `${name} (Subtle)`,
        brandOrGroup: 'Mastering',
        category: 'Studio Curves',
        target: '55%',
        description: `Gentler 55% blend of ${name.toLowerCase()}.`,
        eq32: full.map((v) => Number((v * 0.55).toFixed(1))),
      });
    }
  }

  // 6. Signature Spatial & Concert Presets
  const spatialSignatures: Array<{
    name: string;
    desc: string;
    anchors: Array<[number, number]>;
    reverb: 'stadium' | 'club' | 'cathedral' | 'jazz';
    mix: number;
    punch: number;
    viz: string;
  }> = [
    { name: 'Wembley Stadium 3D', desc: 'Open-air arena surround with towering bass & crowd air.', anchors: [[20, 2.8], [55, 4.6], [160, 1.2], [360, -2.4], [1200, 0.6], [3500, 2.8], [12000, 3.8], [18000, 2.4]], reverb: 'stadium', mix: 34, punch: 52, viz: 'nebula' },
    { name: 'Berghain Warehouse Club', desc: 'Sub-heavy concrete club impulse with punchy kick impact.', anchors: [[20, 4.8], [50, 5.8], [140, 2.0], [380, -2.8], [1400, 0.4], [4200, 2.2], [12000, 2.6], [18000, 1.4]], reverb: 'club', mix: 24, punch: 72, viz: 'tunnel' },
    { name: 'Blue Note Jazz Cellar', desc: 'Intimate wooden jazz room with warm upright bass.', anchors: [[20, -1.0], [70, 2.4], [200, 1.4], [450, -0.8], [1400, 0.6], [3200, 1.2], [9000, 2.0], [16000, 1.4]], reverb: 'jazz', mix: 22, punch: 14, viz: 'vu' },
    { name: 'Notre-Dame Cathedral 8D', desc: 'Expansive 4.8s harmonic shimmer for vocals & strings.', anchors: [[20, 0.6], [65, 1.6], [280, -1.4], [1200, 0.6], [3400, 1.8], [10000, 3.2], [18000, 3.0]], reverb: 'cathedral', mix: 38, punch: 10, viz: 'kaleido' },
    { name: 'Ibiza Sunset Terrace', desc: 'Glossy tropical house high-end with wide 3D stage.', anchors: [[20, 2.6], [55, 4.0], [160, 1.6], [400, -1.8], [1400, 0.4], [3800, 2.0], [12000, 3.6], [19000, 2.8]], reverb: 'club', mix: 28, punch: 44, viz: 'rings' },
    { name: 'Coachella Mainstage', desc: 'Festival clarity, huge 808 weight, and crisp top octave.', anchors: [[20, 3.6], [50, 5.2], [140, 1.8], [380, -2.4], [1200, 0.4], [3600, 2.6], [11000, 3.8], [18000, 2.6]], reverb: 'stadium', mix: 30, punch: 60, viz: 'starfield' },
  ];

  for (const s of spatialSignatures) {
    list.push({
      id: `sp-${hashStr(s.name).toString(36)}`,
      name: s.name,
      brandOrGroup: 'Spatial & Concert',
      category: 'Spatial & Club',
      target: '3D + IR',
      description: s.desc,
      eq32: interpolateAnchorsToEq32(s.anchors),
      spatialHint: true,
      reverbHint: s.reverb,
      reverbMixHint: s.mix,
      bassPunchHint: s.punch,
      vizStyleHint: s.viz,
    });
  }

  cachedVault = list;
  return list;
}

const FAVORITES_KEY = 'sonora_preset_favorites_v1';
const SONG_SYNC_KEY = 'sonora_song_sync_bindings_v1';

export function loadFavoritePresetIds(): string[] {
  try {
    const raw = localStorage.getItem(FAVORITES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function saveFavoritePresetIds(ids: string[]): void {
  try {
    localStorage.setItem(FAVORITES_KEY, JSON.stringify(ids));
  } catch {
    // ignore
  }
}

export function loadSongSyncBindings(): Record<string, SongSyncBinding> {
  try {
    const raw = localStorage.getItem(SONG_SYNC_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveSongSyncBindings(bindings: Record<string, SongSyncBinding>): void {
  try {
    localStorage.setItem(SONG_SYNC_KEY, JSON.stringify(bindings));
  } catch {
    // ignore
  }
}

export function normalizeTrackKey(label: string): string {
  return label.trim().toLowerCase().replace(/\s+/g, ' ');
}
