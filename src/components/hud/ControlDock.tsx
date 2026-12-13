import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ChevronUp,
  Crosshair,
  Navigation,
  Plane,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import {
  AEROSPACE_PRESETS,
  CATEGORY_COLORS,
  CATEGORY_LABELS,
  type BalloonSublayerState,
  type DroneSublayerState,
  type FeedHealthStatus,
  type FeedKey,
  type FeedTelemetryState,
  type FlightEntity,
  type SatelliteGroup,
  type SkyCategory,
} from '../../types/sky-contracts';
import {
  isLikelyFlightQuery,
  type FlightSearchResult,
} from '../../services/flightsService';
import { useSkyStore } from '../../store/useSkyStore';
import {
  formatAltitude,
  formatCoords,
  formatDistance,
  formatSpeed,
} from '../inspector/unitFormatters';

export interface LocationSearchResult {
  lat: number;
  lon: number;
  label: string;
  subtitle: string;
  altM?: number;
}

export interface ControlDockProps {
  onLocateGps: () => void;
  onSearchLocation: (query: string) => Promise<LocationSearchResult[]>;
  onSearchFlights?: (query: string, signal?: AbortSignal) => Promise<FlightSearchResult>;
  onTrackFlight?: (entity: FlightEntity, searchAlias?: string) => void;
  onManualSweep: () => void;
  gpsBusy?: boolean;
  gpsError?: string | null;
}

type ExpandableCategory = 'satellite' | 'balloon' | 'drone';

interface CategoryChipSpec {
  category: SkyCategory;
  shortLabel: string;
  feedKey: FeedKey;
  expandable?: ExpandableCategory;
}

const CATEGORY_CHIPS: CategoryChipSpec[] = [
  { category: 'flight', shortLabel: 'FLIGHTS', feedKey: 'flights' },
  { category: 'military', shortLabel: 'MILITARY', feedKey: 'military' },
  { category: 'satellite', shortLabel: 'ORBITAL', feedKey: 'satellites', expandable: 'satellite' },
  { category: 'balloon', shortLabel: 'BALLOONS', feedKey: 'balloons', expandable: 'balloon' },
  { category: 'drone', shortLabel: 'UAS', feedKey: 'drones', expandable: 'drone' },
];

const SAT_GROUP_CHIPS: Array<{ group: SatelliteGroup; label: string }> = [
  { group: 'stations', label: 'Stations' },
  { group: 'visual', label: 'Visual' },
  { group: 'starlink', label: 'Starlink' },
];

const BALLOON_SUB_CHIPS: Array<{ key: keyof BalloonSublayerState; label: string }> = [
  { key: 'windborne', label: 'WindBorne' },
  { key: 'sondehub', label: 'SondeHub' },
  { key: 'adsbLta', label: 'ADS-B LTA' },
];

const DRONE_SUB_CHIPS: Array<{ key: keyof DroneSublayerState; label: string }> = [
  { key: 'liveUas', label: 'Live UAS' },
  { key: 'airspace', label: 'Airspace' },
  { key: 'simOdid', label: 'Sim' },
];

export const STATUS_LABEL: Record<FeedHealthStatus, string> = {
  idle: 'IDLE',
  loading: 'SYNCING',
  live: 'LIVE',
  delayed: 'DELAYED',
  'rate-limited': 'RATE-LIMITED',
  offline: 'OFFLINE',
  cached: 'CACHED',
  fallback: 'SEEDED',
  error: 'ERROR',
};

function computeRefreshProgressPct(feed: FeedTelemetryState): number {
  if (feed.status === 'loading') return 100;
  if (feed.intervalSec <= 0) return 100;
  const ratio = (feed.intervalSec - feed.nextRefreshSec) / feed.intervalSec;
  return Math.round(Math.max(0, Math.min(1, ratio)) * 100);
}

function getDegradedFeedSummary(status: FeedHealthStatus, errorMsg?: string): string {
  if (errorMsg) {
    const first = errorMsg.split(' | ')[0]?.trim();
    if (first) return `${STATUS_LABEL[status]} · ${first}`;
  }
  switch (status) {
    case 'rate-limited':
      return 'RATE-LIMITED · Upstream ADS-B cooldown active';
    case 'delayed':
      return 'DELAYED · Live ADS-B refresh delayed';
    default:
      return 'ADS-B ERROR · Live flight feed unavailable';
  }
}

function CategoryGlyph({ category }: { category: SkyCategory }) {
  switch (category) {
    case 'flight':
      return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2.5L14.2 9.2L21.5 13.5V15.5L14.2 13.4V18.3L17 20.5V22L12 20.6L7 22V20.5L9.8 18.3V13.4L2.5 15.5V13.5L9.8 9.2L12 2.5Z"
            fill="currentColor"
          />
        </svg>
      );
    case 'military':
      return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2L14.3 8.5L21 15L19.2 16.4L14 14.2L13.5 19L16 21.3L12 20.2L8 21.3L10.5 19L10 14.2L4.8 16.4L3 15L9.7 8.5L12 2Z"
            fill="currentColor"
          />
        </svg>
      );
    case 'satellite':
      return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <rect x="9.5" y="9.5" width="5" height="5" rx="1" fill="currentColor" />
          <path
            d="M3.5 6.5L7.5 2.5L10.5 5.5L6.5 9.5L3.5 6.5ZM13.5 18.5L17.5 14.5L20.5 17.5L16.5 21.5L13.5 18.5Z"
            fill="currentColor"
            opacity="0.88"
          />
          <path d="M15.5 8.5L19.5 4.5M8.5 15.5L4.5 19.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        </svg>
      );
    case 'balloon':
      return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d="M12 2.5C8.1 2.5 5.5 5.3 5.5 9C5.5 12.6 9.3 15.6 11 17.3H13C14.7 15.6 18.5 12.6 18.5 9C18.5 5.3 15.9 2.5 12 2.5Z"
            fill="currentColor"
          />
          <path d="M10.5 17.3L10.9 20H13.1L13.5 17.3" stroke="currentColor" strokeWidth="1.4" />
          <rect x="10.2" y="20" width="3.6" height="2.2" rx="0.5" fill="currentColor" />
        </svg>
      );
    case 'drone':
      return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="5.5" cy="5.5" r="2.6" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="18.5" cy="5.5" r="2.6" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="5.5" cy="18.5" r="2.6" stroke="currentColor" strokeWidth="1.6" />
          <circle cx="18.5" cy="18.5" r="2.6" stroke="currentColor" strokeWidth="1.6" />
          <path d="M7.5 7.5L16.5 16.5M16.5 7.5L7.5 16.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
          <rect x="10" y="10" width="4" height="4" rx="1" fill="currentColor" />
        </svg>
      );
  }
}

export function ControlDock({
  onLocateGps,
  onSearchLocation,
  onSearchFlights,
  onTrackFlight,
  onManualSweep,
  gpsBusy = false,
  gpsError = null,
}: ControlDockProps) {
  const observer = useSkyStore((s) => s.observer);
  const locationStatus = useSkyStore((s) => s.locationStatus);
  const setObserver = useSkyStore((s) => s.setObserver);
  const radiusKm = useSkyStore((s) => s.radiusKm);
  const setRadiusKm = useSkyStore((s) => s.setRadiusKm);
  const atmosphericScope = useSkyStore((s) => s.atmosphericScope);
  const units = useSkyStore((s) => s.units);
  const trackedFlight = useSkyStore((s) => s.trackedFlight);
  const focusTrackedFlight = useSkyStore((s) => s.focusTrackedFlight);
  const stopTrackingFlight = useSkyStore((s) => s.stopTrackingFlight);
  const layers = useSkyStore((s) => s.layers);
  const toggleLayer = useSkyStore((s) => s.toggleLayer);
  const satGroups = useSkyStore((s) => s.satGroups);
  const toggleSatGroup = useSkyStore((s) => s.toggleSatGroup);
  const balloonSublayers = useSkyStore((s) => s.balloonSublayers);
  const toggleBalloonSublayer = useSkyStore((s) => s.toggleBalloonSublayer);
  const droneSublayers = useSkyStore((s) => s.droneSublayers);
  const toggleDroneSublayer = useSkyStore((s) => s.toggleDroneSublayer);
  const fullConstellation = useSkyStore((s) => s.fullConstellation);
  const setFullConstellation = useSkyStore((s) => s.setFullConstellation);
  const feeds = useSkyStore((s) => s.feeds);
  const counts = useSkyStore((s) => s.counts);
  const airspace = useSkyStore((s) => s.airspace);
  const nearestSondeHint = useSkyStore((s) => s.nearestSondeHint);
  const commandPaletteOpen = useSkyStore((s) => s.commandPaletteOpen);
  const setCommandPaletteOpen = useSkyStore((s) => s.setCommandPaletteOpen);
  const activeTrayCategory = useSkyStore((s) => s.activeDockTray);
  const setActiveTrayCategory = useSkyStore((s) => s.setActiveDockTray);

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<LocationSearchResult[]>([]);
  const [flightResults, setFlightResults] = useState<FlightEntity[]>([]);
  const [flightSearchMeta, setFlightSearchMeta] = useState<{
    status: FlightSearchResult['status'] | null;
    checkedQueries: string[];
    translatedCallsign?: string;
    searchAlias?: string;
    errorMsg?: string;
  }>({ status: null, checkedQueries: [] });
  const [searching, setSearching] = useState(false);
  const [searchingFlight, setSearchingFlight] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const dockWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<number | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);
  const suppressNextSearchRef = useRef<string | null>(null);
  const lastResolvedQueryRef = useRef<string>('');

  // Dismiss sub-filter tray on outside click
  useEffect(() => {
    if (activeTrayCategory === null) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        dockWrapRef.current &&
        event.target instanceof Node &&
        !dockWrapRef.current.contains(event.target)
      ) {
        setActiveTrayCategory(null);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [activeTrayCategory, setActiveTrayCategory]);

  // Auto-focus search input when Command Palette opens
  useEffect(() => {
    if (commandPaletteOpen) {
      const id = window.requestAnimationFrame(() => {
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      });
      return () => window.cancelAnimationFrame(id);
    }
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    abortRef.current?.abort();
    abortRef.current = null;
    return undefined;
  }, [commandPaletteOpen]);

  const runSearch = useCallback(
    async (
      rawQuery: string
    ): Promise<{
      flights: FlightEntity[];
      locations: LocationSearchResult[];
      searchAlias?: string;
    } | null> => {
      const trimmed = rawQuery.trim();
      abortRef.current?.abort();
      if (!trimmed) {
        requestSeqRef.current += 1;
        lastResolvedQueryRef.current = '';
        setResults([]);
        setFlightResults([]);
        setFlightSearchMeta({ status: null, checkedQueries: [] });
        setDropdownOpen(false);
        setActiveIndex(-1);
        setSearching(false);
        setSearchingFlight(false);
        return { flights: [], locations: [] };
      }

      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;
      const flightLike = Boolean(onSearchFlights) && isLikelyFlightQuery(trimmed);
      setSearching(true);
      setSearchingFlight(flightLike);

      try {
        const flightPromise: Promise<FlightSearchResult | null> = onSearchFlights
          ? onSearchFlights(trimmed, controller.signal).catch(() => null)
          : Promise.resolve(null);
        const locationPromise: Promise<LocationSearchResult[]> = flightLike
          ? Promise.resolve([])
          : onSearchLocation(trimmed).catch(() => []);

        const [flightRes, nextLocations] = await Promise.all([flightPromise, locationPromise]);
        if (controller.signal.aborted || seq !== requestSeqRef.current) return null;

        const nextFlights = flightRes?.entities ?? [];
        const totalMatches = nextFlights.length + nextLocations.length;
        lastResolvedQueryRef.current = trimmed;
        setFlightResults(nextFlights);
        setFlightSearchMeta(
          flightLike && flightRes
            ? {
                status: flightRes.status,
                checkedQueries: flightRes.checkedQueries,
                translatedCallsign: flightRes.translatedCallsign,
                searchAlias: flightRes.searchAlias,
                errorMsg: flightRes.errorMsg,
              }
            : {
                status: nextFlights.length > 0 ? 'live' : null,
                checkedQueries: flightRes?.checkedQueries ?? [],
                translatedCallsign: flightRes?.translatedCallsign,
                searchAlias: flightRes?.searchAlias,
              }
        );
        setResults(nextLocations);
        setDropdownOpen(totalMatches > 0);
        setActiveIndex(totalMatches > 0 ? 0 : -1);
        return {
          flights: nextFlights,
          locations: nextLocations,
          searchAlias: flightRes?.searchAlias,
        };
      } catch {
        if (controller.signal.aborted || seq !== requestSeqRef.current) return null;
        lastResolvedQueryRef.current = '';
        setResults([]);
        setFlightResults([]);
        setFlightSearchMeta({ status: null, checkedQueries: [] });
        setDropdownOpen(false);
        setActiveIndex(-1);
        return { flights: [], locations: [] };
      } finally {
        if (!controller.signal.aborted && seq === requestSeqRef.current) {
          setSearching(false);
          setSearchingFlight(false);
        }
      }
    },
    [onSearchLocation, onSearchFlights],
  );

  // 250ms debounced flight & location/coordinate search
  useEffect(() => {
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }

    const trimmed = query.trim();
    if (suppressNextSearchRef.current !== null && suppressNextSearchRef.current === trimmed) {
      suppressNextSearchRef.current = null;
      return;
    }
    if (!trimmed) {
      abortRef.current?.abort();
      requestSeqRef.current += 1;
      lastResolvedQueryRef.current = '';
      setResults([]);
      setFlightResults([]);
      setFlightSearchMeta({ status: null, checkedQueries: [] });
      setDropdownOpen(false);
      setActiveIndex(-1);
      setSearching(false);
      setSearchingFlight(false);
      return;
    }

    debounceRef.current = window.setTimeout(() => {
      void runSearch(trimmed);
    }, 250);

    return () => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [query, runSearch]);

  const selectFlightResult = (entity: FlightEntity, explicitAlias?: string) => {
    const alias = explicitAlias ?? flightSearchMeta.searchAlias;
    suppressNextSearchRef.current = entity.callsign.trim();
    lastResolvedQueryRef.current = '';
    if (onTrackFlight) {
      onTrackFlight(entity, alias);
    } else {
      useSkyStore.getState().startTrackingFlight(entity, alias);
    }
    setQuery(alias || entity.callsign);
    setDropdownOpen(false);
    setActiveIndex(-1);
    setCommandPaletteOpen(false);
  };

  const selectSearchResult = (item: LocationSearchResult) => {
    suppressNextSearchRef.current = item.label.trim();
    lastResolvedQueryRef.current = '';
    setObserver({
      lat: item.lat,
      lon: item.lon,
      altM: item.altM ?? 15,
      label: item.label,
      source: 'search',
    });
    setQuery(item.label);
    setDropdownOpen(false);
    setActiveIndex(-1);
    setCommandPaletteOpen(false);
  };

  const totalResultCount = flightResults.length + results.length;

  const submitQuerySearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (totalResultCount > 0 && lastResolvedQueryRef.current === trimmed) {
      const idx = activeIndex >= 0 ? activeIndex : 0;
      if (idx < flightResults.length) {
        selectFlightResult(flightResults[idx]);
        return;
      }
      const locChosen = results[idx - flightResults.length];
      if (locChosen) {
        selectSearchResult(locChosen);
        return;
      }
    }
    const nextOutcome = await runSearch(trimmed);
    if (!nextOutcome) return;
    if (nextOutcome.flights.length > 0) {
      selectFlightResult(nextOutcome.flights[0], nextOutcome.searchAlias);
      return;
    }
    if (nextOutcome.locations.length > 0) {
      selectSearchResult(nextOutcome.locations[0]);
    }
  };

  const handleSearchFormSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void submitQuerySearch();
  };

  const handleSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!dropdownOpen && totalResultCount > 0) {
        setDropdownOpen(true);
        setActiveIndex(0);
      } else if (totalResultCount > 0) {
        setActiveIndex((prev) => (prev + 1) % totalResultCount);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (totalResultCount > 0) {
        setDropdownOpen(true);
        setActiveIndex((prev) => (prev <= 0 ? totalResultCount - 1 : prev - 1));
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      void submitQuerySearch();
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDropdownOpen(false);
      setActiveIndex(-1);
      setCommandPaletteOpen(false);
    }
  };

  const matchedPresetId = useMemo(() => {
    if (observer.source === 'pending') return '';
    const match = AEROSPACE_PRESETS.find(
      (p) => Math.abs(p.lat - observer.lat) < 0.002 && Math.abs(p.lon - observer.lon) < 0.002,
    );
    return match?.id ?? '';
  }, [observer.lat, observer.lon, observer.source]);

  const handlePresetSelect = (presetId: string) => {
    const preset = AEROSPACE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setObserver({
      lat: preset.lat,
      lon: preset.lon,
      altM: preset.altM,
      label: preset.name,
      source: 'preset',
    });
    setRadiusKm(preset.defaultRadiusKm);
    setCommandPaletteOpen(false);
  };

  const commandPaletteModal = commandPaletteOpen ? (
    <div
      className="cockpit-modal-backdrop"
      data-testid="command-palette-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          setCommandPaletteOpen(false);
        }
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setCommandPaletteOpen(false);
        }
      }}
    >
      <div
        className="command-palette"
        data-testid="command-palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Flight and Location Search Command Palette"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="command-palette__search-header">
          <form className="command-palette__search-form" onSubmit={handleSearchFormSubmit}>
            <div className="command-palette__input-wrap">
              <Search size={14} className="command-palette__search-icon" aria-hidden="true" />
              <input
                ref={searchInputRef}
                type="text"
                className="command-palette__input"
                data-testid="command-palette-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onFocus={() => {
                  if (totalResultCount > 0) setDropdownOpen(true);
                }}
                onKeyDown={handleSearchKeyDown}
                placeholder="Flight (DL2058, DAL2058, N846DN), city, or lat, lon..."
                aria-label="Search live flight number, callsign, tail, city, airport, or coordinates"
                aria-expanded={dropdownOpen}
                aria-autocomplete="list"
                role="combobox"
              />
              {query && (
                <button
                  type="button"
                  className="dock-clear-btn"
                  onClick={() => {
                    lastResolvedQueryRef.current = '';
                    setQuery('');
                    setResults([]);
                    setFlightResults([]);
                    setFlightSearchMeta({ status: null, checkedQueries: [] });
                    setDropdownOpen(false);
                    setActiveIndex(-1);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                >
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <button
              type="submit"
              className="command-palette__submit-btn"
              data-testid="command-palette-submit"
              disabled={!query.trim()}
              title="Track matching flight or jump to location / coordinates"
            >
              {isLikelyFlightQuery(query) ? 'TRACK' : 'GO'}
            </button>
          </form>

          <button
            type="button"
            className="dock-gps-btn"
            data-testid="command-palette-gps"
            onClick={onLocateGps}
            disabled={gpsBusy}
            title="Acquire live browser GPS coordinates"
          >
            <Crosshair size={13} aria-hidden="true" />
            <span>{gpsBusy ? 'LOCATING...' : 'GPS LOCATE'}</span>
          </button>

          <button
            type="button"
            className="inspector-close-btn"
            data-testid="command-palette-close"
            onClick={() => setCommandPaletteOpen(false)}
            aria-label="Close location command palette"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="command-palette__body cockpit-scroll">
          {gpsError && (
            <div className="dock-notice dock-notice--error" role="alert">
              <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span>{gpsError}</span>
            </div>
          )}

          {trackedFlight && (
            <div className="palette-tracked-banner" data-testid="palette-tracked-banner">
              <div className="palette-tracked-banner__info">
                <span
                  className={`palette-tracked-banner__dot${
                    trackedFlight.status === 'signal-lost' ? ' is-lost' : ''
                  }`}
                  aria-hidden="true"
                />
                <Plane size={13} color="#22D3EE" aria-hidden="true" style={{ flexShrink: 0 }} />
                <span className="palette-tracked-banner__title tabular">
                  {trackedFlight.searchAlias
                    ? `${trackedFlight.searchAlias} · ${trackedFlight.callsign}`
                    : trackedFlight.callsign}
                </span>
                <span className="palette-tracked-banner__meta tabular">
                  {[
                    trackedFlight.aircraftType,
                    trackedFlight.registration,
                    trackedFlight.status === 'signal-lost' ? 'SIGNAL LOST' : 'TRACKING LIVE',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="palette-tracked-banner__actions">
                <button
                  type="button"
                  className="palette-tracked-banner__btn is-focus"
                  onClick={() => {
                    focusTrackedFlight();
                    setCommandPaletteOpen(false);
                  }}
                >
                  <Navigation size={11} aria-hidden="true" />
                  <span>FOCUS</span>
                </button>
                <button
                  type="button"
                  className="palette-tracked-banner__btn is-stop"
                  onClick={() => stopTrackingFlight()}
                >
                  <X size={11} aria-hidden="true" />
                  <span>STOP</span>
                </button>
              </div>
            </div>
          )}

          {searching && (
            <div className="command-palette__section-head">
              <span>
                {searchingFlight
                  ? 'Scanning global ADS-B transponders...'
                  : 'Resolving flights & geodetic coordinates...'}
              </span>
            </div>
          )}

          {!searching &&
            flightResults.length === 0 &&
            flightSearchMeta.status &&
            flightSearchMeta.status !== 'live' && (
              <div
                className={`dock-notice ${
                  flightSearchMeta.status === 'not-found'
                    ? 'dock-notice--sonde'
                    : 'dock-notice--error'
                }`}
                data-testid="command-palette-flight-empty"
                role="status"
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, width: '100%' }}>
                  <span>
                    {flightSearchMeta.status === 'not-found'
                      ? `No live ADS-B signal for "${query.trim()}"${
                          flightSearchMeta.translatedCallsign
                            ? ` (checked ICAO ${flightSearchMeta.translatedCallsign})`
                            : ''
                        }. Flight may be parked, outside coverage, or not yet departed.`
                      : flightSearchMeta.status === 'offline'
                        ? 'Offline — unable to query live ADS-B flight transponders.'
                        : flightSearchMeta.status === 'rate-limited'
                          ? 'ADS-B lookup rate-limited — wait a moment and retry.'
                          : `Flight lookup unavailable${
                              flightSearchMeta.errorMsg
                                ? ` (${flightSearchMeta.errorMsg.split(' | ')[0]})`
                                : ''
                            }.`}
                  </span>
                  <button
                    type="button"
                    className="dock-feed-diag__retry-btn"
                    onClick={() => void runSearch(query)}
                  >
                    <RefreshCw size={10} aria-hidden="true" />
                    <span>Retry</span>
                  </button>
                </div>
              </div>
            )}

          {dropdownOpen && flightResults.length > 0 && (
            <div>
              <div className="command-palette__section-head" style={{ marginBottom: 6 }}>
                <span>Live Flight Matches</span>
                <span className="tabular">
                  {flightSearchMeta.searchAlias && flightSearchMeta.translatedCallsign
                    ? `${flightSearchMeta.searchAlias} → ${flightSearchMeta.translatedCallsign}`
                    : flightResults.length}
                </span>
              </div>
              <ul className="command-palette__results" role="listbox">
                {flightResults.map((flight, idx) => {
                  const isActive = idx === activeIndex;
                  const altText = flight.onGround
                    ? 'ON GROUND'
                    : formatAltitude(flight.altBaroM ?? flight.altM, units);
                  const speedText = formatSpeed(flight.speedMs, units);
                  const distText =
                    observer.source !== 'pending'
                      ? formatDistance(flight.topocentric.groundDistKm, units)
                      : formatCoords(flight.lat, flight.lon, 1);
                  const metaLine = [
                    flight.aircraftType,
                    flight.registration && flight.registration !== flight.callsign
                      ? flight.registration
                      : undefined,
                    flight.country !== 'Unknown' ? flight.country : undefined,
                    `HEX ${flight.icaoHex.toUpperCase()}`,
                  ]
                    .filter(Boolean)
                    .join(' · ');

                  return (
                    <li
                      key={flight.id}
                      role="option"
                      aria-selected={isActive}
                      data-testid={`command-palette-flight-${idx}`}
                      className={`dock-search-option dock-search-option--flight${
                        isActive ? ' is-active' : ''
                      }`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onClick={() => selectFlightResult(flight)}
                      onMouseEnter={() => setActiveIndex(idx)}
                    >
                      <div className="dock-search-option__top">
                        <span className="dock-search-option__flight-id">
                          <Plane
                            size={12}
                            color={CATEGORY_COLORS[flight.category]}
                            aria-hidden="true"
                            style={{ flexShrink: 0 }}
                          />
                          <span className="dock-search-option__label tabular">
                            {flight.callsign}
                          </span>
                          {flightSearchMeta.searchAlias &&
                            flightSearchMeta.searchAlias !== flight.callsign.toUpperCase() && (
                              <span className="dock-search-option__alias tabular">
                                {flightSearchMeta.searchAlias}
                              </span>
                            )}
                          <span
                            className={`dock-search-option__badge tabular${
                              flight.onGround ? ' is-ground' : ''
                            }`}
                          >
                            {flight.onGround ? 'GROUND' : 'LIVE'}
                          </span>
                        </span>
                        <span className="dock-search-option__coords tabular">
                          {altText} · {speedText}
                        </span>
                      </div>
                      <div className="dock-search-option__top">
                        <span className="dock-search-option__sub">{metaLine}</span>
                        <span className="dock-search-option__dist tabular">{distText} · TRACK →</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {dropdownOpen && results.length > 0 && (
            <div>
              <div className="command-palette__section-head" style={{ marginBottom: 6 }}>
                <span>Location Matches</span>
                <span className="tabular">{results.length}</span>
              </div>
              <ul className="command-palette__results" role="listbox">
                {results.map((item, idx) => {
                  const combinedIdx = flightResults.length + idx;
                  return (
                    <li
                      key={`${item.lat}-${item.lon}-${item.label}-${idx}`}
                      role="option"
                      aria-selected={combinedIdx === activeIndex}
                      data-testid={`command-palette-result-${idx}`}
                      className={`dock-search-option${combinedIdx === activeIndex ? ' is-active' : ''}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                      }}
                      onClick={() => selectSearchResult(item)}
                      onMouseEnter={() => setActiveIndex(combinedIdx)}
                    >
                      <div className="dock-search-option__top">
                        <span className="dock-search-option__label">{item.label}</span>
                        <span className="dock-search-option__coords tabular">
                          {formatCoords(item.lat, item.lon, 2)}
                        </span>
                      </div>
                      <span className="dock-search-option__sub">{item.subtitle}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div>
            <div className="command-palette__section-head" style={{ marginBottom: 7 }}>
              <span>Aerospace Hotspot Presets</span>
              <span className="tabular">
                {observer.source === 'pending'
                  ? locationStatus === 'unavailable'
                    ? 'ACTIVE: AWAITING LOCATION'
                    : 'ACTIVE: ACQUIRING LOCATION…'
                  : `ACTIVE: ${observer.label} (${formatCoords(observer.lat, observer.lon, 2)})`}
              </span>
            </div>
            <div className="command-palette__presets">
              {AEROSPACE_PRESETS.map((preset) => {
                const isActive = matchedPresetId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-${preset.id}`}
                    className={`palette-preset-card${isActive ? ' is-active' : ''}`}
                    onClick={() => handlePresetSelect(preset.id)}
                  >
                    <div className="palette-preset-card__top">
                      <span className="palette-preset-card__name">{preset.name}</span>
                      <span className="palette-preset-card__coords tabular">
                        {preset.lat.toFixed(2)}, {preset.lon.toFixed(2)}
                      </span>
                    </div>
                    <span className="palette-preset-card__sub">{preset.subtitle}</span>
                    {isActive && <span className="palette-preset-card__badge">ACTIVE STATION</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="command-palette__footer tabular">
          <span>↑↓ Navigate · ↵ Track Flight or Jump to Station</span>
          <span>ESC Close</span>
        </div>
      </div>
    </div>
  ) : null;

  const flightsFeed = feeds.flights;
  const canRetryLiveFeed =
    flightsFeed.status === 'error' ||
    flightsFeed.status === 'rate-limited' ||
    flightsFeed.status === 'delayed';

  return (
    <>
      <div className="control-dock-wrap" ref={dockWrapRef}>
      {/* A) Floating Bottom-Center Tactical Layer Pill Dock + Contextual Trays */}
      {canRetryLiveFeed && (
        <div
          className={`dock-retry-banner${flightsFeed.status === 'error' ? ' is-critical' : ''}`}
          role="status"
          data-testid="dock-feed-diagnostics"
        >
          <AlertTriangle size={13} style={{ flexShrink: 0 }} aria-hidden="true" />
          <span className="dock-retry-banner__msg tabular">
            {getDegradedFeedSummary(flightsFeed.status, flightsFeed.errorMsg)}
          </span>
          <button
            type="button"
            className="dock-feed-diag__retry-btn"
            data-testid="dock-feed-retry"
            onClick={onManualSweep}
            title="Reset feed circuit breakers and retry live ADS-B sweep"
          >
            <RefreshCw size={11} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {activeTrayCategory === 'satellite' && (
        <div
          className="dock-subtray"
          style={{ '--tray-accent': CATEGORY_COLORS.satellite } as CSSProperties}
          role="group"
          aria-label="Orbital sub-filters"
        >
          <span className="dock-subtray__label">ORBITAL</span>
          {SAT_GROUP_CHIPS.map(({ group, label }) => {
            const active = satGroups[group];
            return (
              <button
                key={group}
                type="button"
                className={`dock-subtray__chip${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleSatGroup(group)}
              >
                <span className="dock-subtray__chip-dot" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`dock-subtray__chip${fullConstellation ? ' is-active' : ''}`}
            aria-pressed={fullConstellation}
            onClick={() => setFullConstellation(!fullConstellation)}
            title="Load full Starlink constellation instead of sampled shell"
          >
            <span className="dock-subtray__chip-dot" aria-hidden="true" />
            <span>Full Const.</span>
          </button>
        </div>
      )}

      {activeTrayCategory === 'balloon' && (
        <div
          className="dock-subtray"
          style={{ '--tray-accent': CATEGORY_COLORS.balloon } as CSSProperties}
          role="group"
          aria-label="Balloon constellation sub-filters"
        >
          <span className="dock-subtray__label">BALLOONS</span>
          {BALLOON_SUB_CHIPS.map(({ key, label }) => {
            const active = balloonSublayers[key];
            return (
              <button
                key={key}
                type="button"
                className={`dock-subtray__chip${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleBalloonSublayer(key)}
              >
                <span className="dock-subtray__chip-dot" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
          {nearestSondeHint && (
            <span className="dock-subtray__hint tabular">{nearestSondeHint}</span>
          )}
        </div>
      )}

      {activeTrayCategory === 'drone' && (
        <div
          className="dock-subtray"
          style={{ '--tray-accent': CATEGORY_COLORS.drone } as CSSProperties}
          role="group"
          aria-label="UAS and airspace sub-filters"
        >
          <span className="dock-subtray__label">UAS</span>
          {DRONE_SUB_CHIPS.map(({ key, label }) => {
            const active = droneSublayers[key];
            return (
              <button
                key={key}
                type="button"
                className={`dock-subtray__chip${active ? ' is-active' : ''}`}
                aria-pressed={active}
                onClick={() => toggleDroneSublayer(key)}
              >
                <span className="dock-subtray__chip-dot" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
          {!airspace.usCoverage && (
            <span className="dock-subtray__hint">US FAA ONLY</span>
          )}
        </div>
      )}

      <nav className="dock-pill" aria-label="Tactical layer dock and local scan radius">
        <div className="dock-cat-chips">
          {CATEGORY_CHIPS.map(({ category, shortLabel, feedKey, expandable }) => {
            const active = layers[category];
            const feed = feeds[feedKey];
            const accent = CATEGORY_COLORS[category];
            const progressPct = computeRefreshProgressPct(feed);
            const isTrayOpen = expandable !== undefined && activeTrayCategory === expandable;

            const countScopeLabel =
              category === 'drone' ? 'global' : `within ${radiusKm} km`;

            return (
              <div
                key={category}
                className={`dock-cat-chip${active ? ' is-active' : ' is-off'}`}
                style={{ '--chip-accent': accent } as CSSProperties}
              >
                <button
                  type="button"
                  className="dock-cat-chip__main"
                  aria-pressed={active}
                  title={`Toggle ${CATEGORY_LABELS[category]} (${counts[category]} tracked ${countScopeLabel} · ${STATUS_LABEL[feed.status]})`}
                  onClick={() => toggleLayer(category)}
                >
                  <span className="dock-cat-chip__head">
                    <span className="dock-cat-chip__icon">
                      <CategoryGlyph category={category} />
                    </span>
                    <span className="dock-cat-chip__count tabular">{counts[category]}</span>
                  </span>
                  <span className="dock-cat-chip__label">{shortLabel}</span>
                </button>

                {expandable && (
                  <button
                    type="button"
                    className={`dock-cat-chip__chevron${isTrayOpen ? ' is-open' : ''}`}
                    aria-expanded={isTrayOpen}
                    aria-label={`${isTrayOpen ? 'Close' : 'Open'} ${shortLabel} sub-filters`}
                    title={`${shortLabel} sub-filters`}
                    onClick={() =>
                      setActiveTrayCategory(activeTrayCategory === expandable ? null : expandable)
                    }
                  >
                    <ChevronUp
                      size={12}
                      style={{
                        transform: isTrayOpen ? 'rotate(180deg)' : 'rotate(0deg)',
                        transition: 'transform 140ms ease',
                      }}
                      aria-hidden="true"
                    />
                  </button>
                )}

                <span className="dock-cat-chip__progress" aria-hidden="true">
                  <span
                    className="dock-cat-chip__progress-bar"
                    style={{ width: `${progressPct}%` }}
                  />
                </span>
              </div>
            );
          })}
        </div>

        <div
          className={`dock-radius-scrubber${atmosphericScope === 'global' ? ' is-dimmed' : ''}`}
          title={
            atmosphericScope === 'global'
              ? `Scan radius (${radiusKm} km) — scopes Flights, Military, Orbital & Balloon counts; UAS stays global`
              : `Local scan radius: ${radiusKm} km`
          }
        >
          <span className="dock-radius-scrubber__label tabular">LOCAL {radiusKm}KM</span>
          <input
            type="range"
            className="dock-range"
            min={10}
            max={250}
            step={5}
            value={radiusKm}
            onChange={(e) => setRadiusKm(Number(e.target.value))}
            aria-label="Local scan radius in kilometers"
          />
        </div>
      </nav>
    </div>

      {/* B) Portal-Mounted Glass ⌘K Location Command Palette Modal (escapes .control-dock-wrap pointer-events: none) */}
      {commandPaletteModal &&
        (typeof document !== 'undefined' && document.body
          ? createPortal(commandPaletteModal, document.body)
          : commandPaletteModal)}
    </>
  );
}

export default ControlDock;
