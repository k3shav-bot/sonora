import React, { useCallback, useEffect, useState } from 'react';
import {
  Search,
  Play,
  Pause,
  Radio,
  Link2,
  Disc3,
  Loader2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { DirectMusicTrack, RadioStationInfo } from '../types/audio';

interface DirectStreamPanelProps {
  activeTrack: DirectMusicTrack | null;
  isPlaying: boolean;
  isLoadingTrack: boolean;
  onPlayTrack: (track: DirectMusicTrack, queue?: DirectMusicTrack[]) => void;
  onTogglePlayPause: () => void;
}

const HINDI_DISCOVERY_CHIPS: ReadonlyArray<{ label: string; query: string }> = [
  { label: 'Hindi', query: 'hindi bollywood' },
  { label: 'Bollywood', query: 'bollywood' },
  { label: 'Hindi Lo-Fi', query: 'hindi lofi slowed reverb' },
  { label: 'Punjabi', query: 'punjabi hits' },
  { label: 'Sufi', query: 'sufi qawwali hindi' },
  { label: 'Desi Remix', query: 'bollywood remix' },
  { label: '90s Hindi', query: '90s bollywood hindi' },
] as const;

const AUDIUS_GENRES = [
  'All',
  'Electronic',
  'Hip-Hop/Rap',
  'Pop',
  'R&B/Soul',
  'Rock',
  'Ambient',
  'Jazz',
  'Classical',
  'Soundtrack',
  'Lo-Fi',
] as const;

function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '--:--';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export function DirectStreamPanel({
  activeTrack,
  isPlaying,
  isLoadingTrack,
  onPlayTrack,
  onTogglePlayPause,
}: DirectStreamPanelProps) {
  const [subTab, setSubTab] = useState<'audius' | 'radio' | 'url'>('audius');
  const [expanded, setExpanded] = useState(true);

  // Audius catalog state
  const [query, setQuery] = useState('');
  const [genre, setGenre] = useState<string>('All');
  const [tracks, setTracks] = useState<DirectMusicTrack[]>([]);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [hasLoadedTrending, setHasLoadedTrending] = useState(false);

  // Radio state
  const [stations, setStations] = useState<RadioStationInfo[]>([]);
  const [radioFilter, setRadioFilter] = useState<'all' | 'hindi' | 'global'>('hindi');
  const [loadingRadio, setLoadingRadio] = useState(false);
  const [radioError, setRadioError] = useState<string | null>(null);

  // Custom URL state
  const [customUrl, setCustomUrl] = useState('');
  const [customTitle, setCustomTitle] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);

  const fetchTrending = useCallback(async (selectedGenre: string) => {
    setLoadingCatalog(true);
    setCatalogError(null);
    try {
      const qs =
        selectedGenre && selectedGenre !== 'All'
          ? `?genre=${encodeURIComponent(selectedGenre)}`
          : '';
      const res = await fetch(`/api/audius/trending${qs}`);
      const data = (await res.json()) as {
        tracks?: Array<Omit<DirectMusicTrack, 'sourceKind'>>;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not load trending tracks.');
      const mapped: DirectMusicTrack[] = (data.tracks || []).map((t) => ({
        ...t,
        sourceKind: 'audius',
        isLive: false,
      }));
      setTracks(mapped);
      setHasLoadedTrending(true);
    } catch (err: unknown) {
      setCatalogError(
        err instanceof Error ? err.message : 'Unable to reach Audius music catalog.'
      );
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  const runSearch = useCallback(
    async (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        await fetchTrending(genre);
        return;
      }
      setLoadingCatalog(true);
      setCatalogError(null);
      try {
        const res = await fetch(`/api/audius/search?q=${encodeURIComponent(trimmed)}`);
        const data = (await res.json()) as {
          tracks?: Array<Omit<DirectMusicTrack, 'sourceKind'>>;
          error?: string;
        };
        if (!res.ok) throw new Error(data.error || 'Search failed.');
        const mapped: DirectMusicTrack[] = (data.tracks || []).map((t) => ({
          ...t,
          sourceKind: 'audius',
          isLive: false,
        }));
        setTracks(mapped);
      } catch (err: unknown) {
        setCatalogError(err instanceof Error ? err.message : 'Unable to search music.');
      } finally {
        setLoadingCatalog(false);
      }
    },
    [fetchTrending, genre]
  );

  const fetchStations = useCallback(async () => {
    if (stations.length > 0) return;
    setLoadingRadio(true);
    setRadioError(null);
    try {
      const res = await fetch('/api/radio/stations');
      const data = (await res.json()) as { stations?: RadioStationInfo[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to load radio stations.');
      setStations(data.stations || []);
    } catch (err: unknown) {
      setRadioError(err instanceof Error ? err.message : 'Unable to load radio stations.');
    } finally {
      setLoadingRadio(false);
    }
  }, [stations.length]);

  useEffect(() => {
    if (subTab === 'audius' && !hasLoadedTrending && !loadingCatalog) {
      void fetchTrending(genre);
    } else if (subTab === 'radio' && stations.length === 0 && !loadingRadio) {
      void fetchStations();
    }
  }, [subTab, hasLoadedTrending, loadingCatalog, genre, fetchTrending, stations.length, loadingRadio, fetchStations]);

  const handleSubmitSearch = (e: React.FormEvent) => {
    e.preventDefault();
    void runSearch(query);
  };

  const handlePlayCustomUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = customUrl.trim();
    if (!isSafeHttpUrl(cleaned)) {
      setUrlError('Enter a valid https:// or http:// direct audio stream URL.');
      return;
    }
    setUrlError(null);
    let fallbackName = 'Direct Audio Stream';
    try {
      const u = new URL(cleaned);
      fallbackName = u.pathname.split('/').filter(Boolean).pop() || u.hostname;
    } catch {
      // keep default
    }
    const track: DirectMusicTrack = {
      id: `url-${Date.now()}`,
      title: customTitle.trim() || decodeURIComponent(fallbackName).slice(0, 80),
      artist: 'Custom Direct Stream',
      genre: 'Direct URL',
      duration: 0,
      artwork: null,
      streamUrl: cleaned,
      isLive: true,
      sourceKind: 'custom-url',
    };
    onPlayTrack(track, [track]);
  };

  return (
    <div className="flex flex-col gap-3 w-full">
      {/* Top Row: Sub-source selector + Active Track Summary + Collapse */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-1 p-0.5 rounded-xl glass-well overflow-x-auto no-scrollbar">
          {(
            [
              ['audius', 'Search Music', Disc3],
              ['radio', 'Hi-Res Radio', Radio],
              ['url', 'Custom URL', Link2],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSubTab(id);
                setExpanded(true);
              }}
              className={`px-3 py-1 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                subTab === id
                  ? 'bg-[#D9B36C]/[0.18] text-[#F3DAA0] border border-[#D9B36C]/40'
                  : 'text-[#9A958B] border border-transparent hover:text-[#F4F1EA]'
              }`}
            >
              <Icon className="w-3 h-3" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 min-w-0 ml-auto">
          {activeTrack ? (
            <div className="hidden sm:flex items-center gap-2 text-[11px] text-[#A49F95] min-w-0">
              <span className="text-[#48B884] font-medium shrink-0">
                {isLoadingTrack ? 'Connecting...' : 'Direct DSP'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-[#F4F1EA] font-medium truncate max-w-[240px]">
                {activeTrack.title}
              </span>
              <span className="truncate max-w-[140px]">— {activeTrack.artist}</span>
            </div>
          ) : (
            <span className="hidden sm:inline text-[11px] text-[#9A958B]">
              Zero tab sharing · Full 32-band EQ &amp; Atmos 3D
            </span>
          )}

          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="px-2.5 py-1 rounded-lg glass-chip text-[11px] text-[#C4BFB5] hover:text-[#F4F1EA] inline-flex items-center gap-1 shrink-0"
          >
            <span>{expanded ? 'Hide browser' : 'Browse music'}</span>
            {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>
      </div>

      {expanded && subTab === 'audius' && (
        <div className="flex flex-col gap-2.5">
          <form onSubmit={handleSubmitSearch} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-[#8E897F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search Hindi, Bollywood, Arijit, Punjabi, lo-fi, orchestral, jazz..."
                maxLength={120}
                className="w-full rounded-xl glass-well pl-9 pr-3 py-2 text-[12px] text-[#F4F1EA] placeholder:text-[#7D786F] focus:outline-none focus:border-[#D9B36C]/60"
              />
            </div>
            <button
              type="submit"
              disabled={loadingCatalog}
              className="gold-btn px-4 py-2 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {loadingCatalog ? 'Searching...' : 'Search'}
            </button>
          </form>

          {/* Hindi / Bollywood quick discovery + global genre chips */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {HINDI_DISCOVERY_CHIPS.map((chip) => {
              const isSelected = query.trim().toLowerCase() === chip.query;
              return (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => {
                    setQuery(chip.query);
                    void runSearch(chip.query);
                  }}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-[#D9B36C]/[0.24] border border-[#D9B36C]/70 text-[#F8E2AF]'
                      : 'bg-[#D9B36C]/[0.08] border border-[#D9B36C]/28 text-[#F1D79E] hover:bg-[#D9B36C]/[0.16]'
                  }`}
                >
                  {chip.label}
                </button>
              );
            })}
            <span aria-hidden="true" className="text-white/15 px-0.5 select-none">
              |
            </span>
            {AUDIUS_GENRES.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => {
                  setGenre(g);
                  setQuery('');
                  void fetchTrending(g);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap shrink-0 ${
                  genre === g && !query.trim()
                    ? 'bg-[#D9B36C]/[0.18] border border-[#D9B36C]/50 text-[#F3DAA0]'
                    : 'glass-chip text-[#A49F95] hover:text-[#F4F1EA]'
                }`}
              >
                {g}
              </button>
            ))}
          </div>

          {catalogError && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E05A4F]/35 bg-[#E05A4F]/10 px-3 py-2 text-[11px] text-[#F4B4AE]">
              <span>{catalogError}</span>
              <button
                type="button"
                onClick={() => (query.trim() ? void runSearch(query) : void fetchTrending(genre))}
                className="underline underline-offset-2 text-[#F4F1EA] shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {loadingCatalog && tracks.length === 0 ? (
            <div className="py-6 flex items-center justify-center gap-2 text-[12px] text-[#9A958B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#D9B36C]" />
              <span>Loading direct stream catalog...</span>
            </div>
          ) : tracks.length === 0 && !catalogError ? (
            <div className="py-5 text-center text-[12px] text-[#8E897F]">
              No tracks matched. Try another keyword or switch to Hi-Res Radio.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-[240px] overflow-y-auto pr-1">
              {tracks.map((t) => {
                const isCurrent = activeTrack?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      if (isCurrent) {
                        onTogglePlayPause();
                      } else {
                        onPlayTrack(t, tracks);
                      }
                    }}
                    className={`group flex items-center gap-2.5 p-2 rounded-xl text-left transition-all border ${
                      isCurrent
                        ? 'bg-[#D9B36C]/[0.16] border-[#D9B36C]/55 shadow-[inset_0_1px_0_rgba(255,248,225,0.18)]'
                        : 'bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.07] hover:border-[#D9B36C]/30'
                    }`}
                  >
                    <div className="relative w-10 h-10 rounded-lg overflow-hidden bg-black/40 border border-white/[0.08] shrink-0 flex items-center justify-center">
                      {t.artwork ? (
                        <img
                          src={t.artwork}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Disc3 className="w-4 h-4 text-[#D9B36C]/70" />
                      )}
                      <div
                        className={`absolute inset-0 flex items-center justify-center bg-black/45 transition-opacity ${
                          isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {isCurrent && isLoadingTrack ? (
                          <Loader2 className="w-3.5 h-3.5 text-[#F3DAA0] animate-spin" />
                        ) : isCurrent && isPlaying ? (
                          <Pause className="w-3.5 h-3.5 text-[#F3DAA0]" />
                        ) : (
                          <Play className="w-3.5 h-3.5 text-[#F4F1EA]" />
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-[12px] font-medium truncate ${
                          isCurrent ? 'text-[#F8E2AF]' : 'text-[#F4F1EA]'
                        }`}
                      >
                        {t.title}
                      </div>
                      <div className="text-[11px] text-[#9A958B] truncate">
                        {t.artist} · {t.genre}
                      </div>
                    </div>

                    <span className="font-mono text-[10px] tabular-nums text-[#8E897F] shrink-0">
                      {formatDuration(t.duration)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {expanded && subTab === 'radio' && (
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            {(
              [
                ['hindi', 'Hindi & Bollywood (8)'],
                ['global', 'Global Hi-Res (8)'],
                ['all', 'All Stations'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRadioFilter(key)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-all whitespace-nowrap shrink-0 ${
                  radioFilter === key
                    ? 'bg-[#D9B36C]/[0.18] border border-[#D9B36C]/55 text-[#F3DAA0]'
                    : 'glass-chip text-[#A49F95] hover:text-[#F4F1EA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {radioError && (
            <p className="text-[11px] text-[#E05A4F]">{radioError}</p>
          )}
          {loadingRadio ? (
            <div className="py-5 flex items-center justify-center gap-2 text-[12px] text-[#9A958B]">
              <Loader2 className="w-4 h-4 animate-spin text-[#D9B36C]" />
              <span>Loading Hi-Res stations...</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 max-h-[240px] overflow-y-auto pr-1">
              {stations
                .filter((s) => radioFilter === 'all' || (s.category || 'global') === radioFilter)
                .map((s) => {
                const isCurrent = activeTrack?.id === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      if (isCurrent) {
                        onTogglePlayPause();
                      } else {
                        const track: DirectMusicTrack = {
                          id: s.id,
                          title: s.name,
                          artist: `${s.genre} · ${s.bitrate}`,
                          genre: s.genre,
                          duration: 0,
                          artwork: null,
                          streamUrl: s.streamUrl,
                          isLive: true,
                          sourceKind: 'radio',
                        };
                        onPlayTrack(track);
                      }
                    }}
                    className={`flex flex-col gap-1 p-3 rounded-xl text-left transition-all border ${
                      isCurrent
                        ? 'bg-[#D9B36C]/[0.16] border-[#D9B36C]/55'
                        : 'bg-white/[0.03] border-white/[0.07] hover:bg-white/[0.07] hover:border-[#D9B36C]/30'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[12px] font-semibold truncate ${
                          isCurrent ? 'text-[#F8E2AF]' : 'text-[#F4F1EA]'
                        }`}
                      >
                        {s.name}
                      </span>
                      {isCurrent && isLoadingTrack ? (
                        <Loader2 className="w-3.5 h-3.5 text-[#F3DAA0] animate-spin shrink-0" />
                      ) : isCurrent && isPlaying ? (
                        <Pause className="w-3.5 h-3.5 text-[#F3DAA0] shrink-0" />
                      ) : (
                        <Play className="w-3.5 h-3.5 text-[#A49F95] shrink-0" />
                      )}
                    </div>
                    <div className="text-[10.5px] font-mono text-[#D9B36C]/90">
                      {s.bitrate} · {s.genre}
                    </div>
                    <div className="text-[11px] text-[#9A958B] line-clamp-1">{s.description}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {expanded && subTab === 'url' && (
        <form onSubmit={handlePlayCustomUrl} className="flex flex-col gap-2">
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_200px_auto] gap-2">
            <input
              type="url"
              value={customUrl}
              onChange={(e) => setCustomUrl(e.target.value)}
              placeholder="https://your-server.com/stream.mp3 or FLAC / OGG / Icecast / Navidrome URL"
              className="rounded-xl glass-well px-3 py-2 text-[12px] text-[#F4F1EA] placeholder:text-[#7D786F] focus:outline-none focus:border-[#D9B36C]/60"
            />
            <input
              type="text"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
              placeholder="Optional track label"
              maxLength={80}
              className="rounded-xl glass-well px-3 py-2 text-[12px] text-[#F4F1EA] placeholder:text-[#7D786F] focus:outline-none focus:border-[#D9B36C]/60"
            />
            <button
              type="submit"
              className="gold-btn px-4 py-2 rounded-xl text-[12px] font-semibold whitespace-nowrap shrink-0"
            >
              Connect Stream
            </button>
          </div>
          {urlError ? (
            <p className="text-[11px] text-[#E05A4F]">{urlError}</p>
          ) : (
            <p className="text-[11px] text-[#8E897F]">
              Streams connect directly from your browser into Sonora&apos;s DSP engine. The remote server must allow CORS headers (`Access-Control-Allow-Origin`) for real-time EQ processing.
            </p>
          )}
        </form>
      )}
    </div>
  );
}
