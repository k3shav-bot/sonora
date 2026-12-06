import { useMemo, useState } from 'react';
import {
  Search,
  Heart,
  Link2,
  Check,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Unlink,
} from 'lucide-react';
import {
  getPresetVault,
  PresetVaultCategory,
  SongSyncBinding,
  VaultPreset,
} from '../data/presetDatabase';
import { DSPParams, EQ32_FREQUENCIES, Preset } from '../types/audio';

interface PresetVaultPanelProps {
  currentTrackKey: string;
  currentTrackLabel: string;
  activePresetName: string;
  activePresetId: string | null;
  params: DSPParams;
  customPresets: Preset[];
  favoriteIds: string[];
  songBindings: Record<string, SongSyncBinding>;
  onApplyVaultPreset: (preset: VaultPreset) => void;
  onApplyCustomPreset: (preset: Preset) => void;
  onToggleFavorite: (id: string) => void;
  onBindPresetToCurrentSong: (presetId: string, presetName: string, vizHint?: string) => void;
  onRemoveSongBinding: (trackKey: string) => void;
  onSaveCustomPreset: (name: string, params: DSPParams, desc: string) => void;
  onDeleteCustomPreset: (id: string) => void;
  onOpenNoiseLab: () => void;
}

const CATEGORIES: PresetVaultCategory[] = [
  'All',
  'Favorites',
  'Synced',
  'Headphones',
  'IEMs',
  'Genres',
  'Speakers & Car',
  'Studio Curves',
  'Spatial & Club',
  'Custom',
];

const PAGE_SIZE = 36;

function MiniCurve({ eq32, active }: { eq32: number[]; active: boolean }) {
  const pts = eq32
    .map((db, i) => {
      const x = (i / (EQ32_FREQUENCIES.length - 1)) * 96;
      const y = ((12 - db) / 24) * 28;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    <svg viewBox="0 0 96 28" className="w-24 h-7 shrink-0 rounded bg-[#0E1014] border border-[#222630]">
      <line x1="0" y1="14" x2="96" y2="14" stroke="rgba(255,255,255,0.1)" strokeWidth="1" />
      <polyline
        points={pts}
        fill="none"
        stroke={active ? '#E5A93B' : '#8FA5BE'}
        strokeWidth="1.5"
      />
    </svg>
  );
}

export function PresetVaultPanel({
  currentTrackKey,
  currentTrackLabel,
  activePresetName,
  activePresetId,
  params,
  customPresets,
  favoriteIds,
  songBindings,
  onApplyVaultPreset,
  onApplyCustomPreset,
  onToggleFavorite,
  onBindPresetToCurrentSong,
  onRemoveSongBinding,
  onSaveCustomPreset,
  onDeleteCustomPreset,
  onOpenNoiseLab,
}: PresetVaultPanelProps) {
  const vault = useMemo(() => getPresetVault(), []);
  const favSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);

  const [category, setCategory] = useState<PresetVaultCategory>('All');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');

  const customAsVault = useMemo<VaultPreset[]>(
    () =>
      customPresets.map((p) => ({
        id: p.id,
        name: p.name,
        brandOrGroup: 'User Saved',
        category: 'Custom',
        target: 'Custom',
        description: p.description,
        eq32: p.params.eq32,
        spatialHint: p.params.spatialEnabled,
        reverbHint: p.params.reverbEnv,
        reverbMixHint: p.params.reverbMix,
        bassPunchHint: p.params.subBassPunch,
      })),
    [customPresets]
  );

  const combined = useMemo(() => [...customAsVault, ...vault], [customAsVault, vault]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return combined.filter((p) => {
      if (category === 'Favorites' && !favSet.has(p.id)) return false;
      if (
        category !== 'All' &&
        category !== 'Favorites' &&
        category !== 'Synced' &&
        p.category !== category
      ) {
        return false;
      }
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.brandOrGroup.toLowerCase().includes(q) ||
          p.target.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [combined, category, search, favSet]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const currentBinding = songBindings[currentTrackKey];
  const allBindings = Object.values(songBindings);

  return (
    <section className="rounded-2xl theater-panel p-5 sm:p-6 flex flex-col gap-5">
      {/* Header & Save Current Chain */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-[18px] font-semibold text-[#F4F1EA] tracking-wide">
              AutoEQ & Graphic Preset Vault
            </h1>
            <span className="font-mono text-[12px] tabular-nums text-[#E5A93B]">
              {combined.length.toLocaleString()} presets
            </span>
            <span aria-hidden="true" className="text-[#4F5665]">·</span>
            <button
              type="button"
              onClick={onOpenNoiseLab}
              className="text-[12px] text-[#8FA5BE] hover:text-[#ECEEF2] underline underline-offset-2"
            >
              Open Noise Lab
            </button>
          </div>
          <p className="text-[13px] text-[#9299A6] mt-1">
            Search over {vault.length.toLocaleString()} headphone, IEM, genre, car, speaker, and studio 32-band curves. Assign any preset to automatically load whenever a song plays.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newName.trim()) return;
            onSaveCustomPreset(newName, params, newDesc);
            setNewName('');
            setNewDesc('');
          }}
          className="flex flex-wrap items-center gap-2"
        >
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Save current as preset..."
            className="rounded bg-[#0E1014] border border-[#262A33] px-3 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#5B6270] focus:outline-none focus:border-[#E5A93B] w-48"
          />
          <input
            type="text"
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="Note (optional)"
            className="rounded bg-[#0E1014] border border-[#262A33] px-3 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#5B6270] focus:outline-none focus:border-[#E5A93B] w-36"
          />
          <button
            type="submit"
            disabled={!newName.trim()}
            className="px-3.5 py-1.5 rounded bg-[#E5A93B] hover:bg-[#EEB852] disabled:opacity-45 text-[#0C0D0F] text-[12px] font-semibold whitespace-nowrap shrink-0"
          >
            Save
          </button>
        </form>
      </div>

      {/* Active Song Auto-Sync Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded bg-[#0E1014] border border-[#222630] text-[12px]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Link2 className="w-3.5 h-3.5 text-[#E5A93B] shrink-0" />
          <span className="text-[#88909E]">Current song:</span>
          <span className="font-medium text-[#ECEEF2] truncate max-w-[280px]">
            {currentTrackLabel}
          </span>
          <span aria-hidden="true" className="text-[#4F5665]">·</span>
          {currentBinding ? (
            <span className="text-[#48B884]">
              Auto-synced to <strong className="font-semibold">{currentBinding.presetName}</strong>
              {currentBinding.vizStyle ? ` + ${currentBinding.vizStyle} visual` : ''}
            </span>
          ) : (
            <span className="text-[#7A8291]">No preset assigned yet</span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {currentBinding && (
            <button
              type="button"
              onClick={() => onRemoveSongBinding(currentTrackKey)}
              className="px-2.5 py-1 rounded border border-[#2C313D] hover:border-[#E05A4F]/60 text-[11px] text-[#9299A6] hover:text-[#F4B4AE] inline-flex items-center gap-1 transition-colors"
            >
              <Unlink className="w-3 h-3" />
              Unlink
            </button>
          )}
          {activePresetId && (
            <button
              type="button"
              onClick={() => onBindPresetToCurrentSong(activePresetId, activePresetName)}
              className="px-3 py-1 rounded bg-[#1F232C] hover:bg-[#2A2F3B] border border-[#323846] text-[11px] font-medium text-[#ECEEF2] transition-colors whitespace-nowrap"
            >
              Sync active preset to song
            </button>
          )}
        </div>
      </div>

      {/* Category Filter Bar & Instant Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded bg-[#0E1014] border border-[#222630] overflow-x-auto max-w-full">
          {CATEGORIES.map((cat) => {
            const countLabel =
              cat === 'Favorites'
                ? favoriteIds.length
                : cat === 'Synced'
                  ? allBindings.length
                  : cat === 'Custom'
                    ? customPresets.length
                    : null;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => {
                  setCategory(cat);
                  setPage(0);
                }}
                className={`px-2.5 py-1 rounded text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  category === cat
                    ? 'bg-[#222631] text-[#ECEEF2]'
                    : 'text-[#88909E] hover:text-[#ECEEF2]'
                }`}
              >
                {cat}
                {countLabel !== null && countLabel > 0 && (
                  <span className="ml-1 font-mono text-[10px] text-[#E5A93B] tabular-nums">
                    {countLabel}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {category !== 'Synced' && (
          <div className="relative min-w-[260px] flex-1 max-w-[360px]">
            <Search className="w-3.5 h-3.5 text-[#636A78] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              placeholder="Search Sony XM5, AirPods, HD 650, EDM, Car..."
              className="w-full rounded bg-[#0E1014] border border-[#262A33] pl-8 pr-3 py-1.5 text-[12px] text-[#ECEEF2] placeholder:text-[#5B6270] focus:outline-none focus:border-[#E5A93B]"
            />
          </div>
        )}
      </div>

      {/* Synced Songs Manager View */}
      {category === 'Synced' ? (
        allBindings.length === 0 ? (
          <div className="py-12 text-center text-[13px] text-[#7A8291]">
            No songs have synced presets yet. Load a track or demo loop and click{' '}
            <span className="text-[#ECEEF2] font-medium">Sync</span> on any preset to remember it automatically.
          </div>
        ) : (
          <div className="divide-y divide-[#1D2027] border-t border-b border-[#1D2027]">
            {allBindings.map((b) => (
              <div key={b.trackKey} className="py-3 flex flex-wrap items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#ECEEF2] truncate">{b.trackLabel}</div>
                  <div className="text-[12px] text-[#9299A6] mt-0.5">
                    Preset: <span className="text-[#E5A93B]">{b.presetName}</span>
                    {b.vizStyle ? ` · Visualizer: ${b.vizStyle}` : ''}
                    {b.vizTheme ? ` (${b.vizTheme})` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveSongBinding(b.trackKey)}
                  className="px-3 py-1.5 rounded border border-[#2C313D] hover:border-[#E05A4F]/60 text-[11px] text-[#9299A6] hover:text-[#F4B4AE] inline-flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Remove
                </button>
              </div>
            ))}
          </div>
        )
      ) : (
        <>
          {/* Result count & Pagination Header */}
          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#7A8291]">
            <span>
              Showing {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–
              {Math.min(filtered.length, (safePage + 1) * PAGE_SIZE)} of{' '}
              {filtered.length.toLocaleString()} matching presets
            </span>
            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage === 0}
                  onClick={() => setPage((p) => Math.max(0, p - 1))}
                  className="p-1 rounded border border-[#262A33] hover:bg-[#1E222A] disabled:opacity-35 text-[#ECEEF2]"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span>
                  Page {safePage + 1} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages - 1}
                  onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                  className="p-1 rounded border border-[#262A33] hover:bg-[#1E222A] disabled:opacity-35 text-[#ECEEF2]"
                  aria-label="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {pageItems.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-[#7A8291]">
              No presets match &ldquo;{search}&rdquo;. Try another headphone brand, genre, or clear the filter.
            </div>
          ) : (
            <div className="divide-y divide-[#1D2027] border-t border-b border-[#1D2027]">
              {pageItems.map((preset) => {
                const isSelected = activePresetId === preset.id || activePresetName === preset.name;
                const isFav = favSet.has(preset.id);
                const isBoundHere = currentBinding?.presetId === preset.id;

                return (
                  <div
                    key={preset.id}
                    className="py-2.5 px-2 -mx-2 flex flex-wrap items-center justify-between gap-3 hover:bg-[#171A20] rounded transition-colors"
                  >
                    <div className="flex items-center gap-3.5 min-w-0 flex-1">
                      <MiniCurve eq32={preset.eq32} active={isSelected} />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 text-[13px]">
                          <span className="font-semibold text-[#ECEEF2] truncate">{preset.name}</span>
                          <span aria-hidden="true" className="text-[#4F5665]">·</span>
                          <span className="text-[11px] text-[#8FA5BE]">{preset.brandOrGroup}</span>
                          {preset.vizStyleHint && (
                            <>
                              <span aria-hidden="true" className="text-[#4F5665]">·</span>
                              <span className="text-[10px] font-mono text-[#7A8291]">
                                viz: {preset.vizStyleHint}
                              </span>
                            </>
                          )}
                        </div>
                        <p className="text-[11px] text-[#88909E] truncate">{preset.description}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onToggleFavorite(preset.id)}
                        aria-label={isFav ? `Unfavorite ${preset.name}` : `Favorite ${preset.name}`}
                        className={`p-1.5 rounded transition-colors ${
                          isFav
                            ? 'text-[#E5A93B]'
                            : 'text-[#5E6573] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <Heart className={`w-3.5 h-3.5 ${isFav ? 'fill-current' : ''}`} />
                      </button>

                      {preset.category === 'Custom' && (
                        <button
                          type="button"
                          onClick={() => onDeleteCustomPreset(preset.id)}
                          aria-label={`Delete custom preset ${preset.name}`}
                          className="p-1.5 rounded text-[#5E6573] hover:text-[#E05A4F] transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          if (preset.category === 'Custom') {
                            const found = customPresets.find((c) => c.id === preset.id);
                            if (found) onApplyCustomPreset(found);
                          } else {
                            onApplyVaultPreset(preset);
                          }
                          onBindPresetToCurrentSong(preset.id, preset.name, preset.vizStyleHint);
                        }}
                        title="Apply and auto-sync to the current song"
                        className={`px-2.5 py-1 rounded border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                          isBoundHere
                            ? 'bg-[#48B884]/15 border-[#48B884]/60 text-[#48B884]'
                            : 'bg-[#0E1014] border-[#262A33] text-[#9299A6] hover:text-[#ECEEF2]'
                        }`}
                      >
                        <Link2 className="w-3 h-3" />
                        <span>{isBoundHere ? 'Synced' : 'Sync'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (preset.category === 'Custom') {
                            const found = customPresets.find((c) => c.id === preset.id);
                            if (found) onApplyCustomPreset(found);
                          } else {
                            onApplyVaultPreset(preset);
                          }
                        }}
                        className={`px-3 py-1 rounded text-[11px] font-medium transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                          isSelected
                            ? 'bg-[#E5A93B] text-[#0C0D0F] font-semibold'
                            : 'bg-[#1F232C] hover:bg-[#2A2F3B] border border-[#323846] text-[#ECEEF2]'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3" />}
                        <span>{isSelected ? 'Active' : 'Load'}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-1 font-mono text-[11px] tabular-nums text-[#9299A6]">
              <button
                type="button"
                disabled={safePage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="px-3 py-1 rounded border border-[#262A33] hover:bg-[#1E222A] disabled:opacity-35 text-[#ECEEF2]"
              >
                Prev
              </button>
              <span>
                {safePage + 1} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                className="px-3 py-1 rounded border border-[#262A33] hover:bg-[#1E222A] disabled:opacity-35 text-[#ECEEF2]"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
