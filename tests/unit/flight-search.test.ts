import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearFlightsServiceCache,
  fetchTrackedFlightLive,
  isLikelyFlightQuery,
  matchLoadedFlights,
  normalizeAdsbxAircraft,
  resolveFlightSearchPlan,
  searchFlightsGlobal,
} from '../../src/services/flightsService';
import {
  DEFAULT_SCAN_RADIUS_KM,
  liveKinematicsRegistry,
  pruneLiveKinematicsRegistry,
  useSkyStore,
} from '../../src/store/useSkyStore';
import type { ObserverLocation } from '../../src/types/sky-contracts';

const DCA_OBSERVER: ObserverLocation = {
  lat: 38.8512,
  lon: -77.0402,
  altM: 12,
  label: 'DC / Potomac Corridor',
  source: 'preset',
};

const SAMPLE_DL2058_RAW = {
  hex: 'ab967b',
  flight: 'DAL2058 ',
  r: 'N846DN',
  t: 'B739',
  ownOp: 'DELTA AIR LINES INC',
  lat: 36.4027,
  lon: -84.4355,
  alt_baro: 34000,
  alt_geom: 34600,
  gs: 510.1,
  track: 358.65,
  baro_rate: -64,
  squawk: '3543',
  category: 'A3',
  seen_pos: 0.4,
};

function resetFlightTestState() {
  clearFlightsServiceCache();
  liveKinematicsRegistry.entities.clear();
  liveKinematicsRegistry.rawFlights.clear();
  liveKinematicsRegistry.rawGlobalFlights.clear();
  liveKinematicsRegistry.rawTrackedFlights.clear();
  liveKinematicsRegistry.rawBalloons.clear();
  liveKinematicsRegistry.rawAdsbBalloons.clear();
  liveKinematicsRegistry.rawDrones.clear();
  liveKinematicsRegistry.rawAdsbDrones.clear();
  liveKinematicsRegistry.satellites.clear();
  liveKinematicsRegistry.orbitOverlay = null;

  useSkyStore.setState({
    observer: { ...DCA_OBSERVER },
    locationStatus: 'ready',
    locationError: null,
    radiusKm: DEFAULT_SCAN_RADIUS_KM,
    atmosphericScope: 'global',
    layout: 'split',
    layers: {
      flight: true,
      military: true,
      satellite: true,
      balloon: true,
      drone: true,
    },
    selectedId: null,
    hoveredId: null,
    followSelected: false,
    trackedFlight: null,
    pendingTrackQuery: null,
    inspectorOpen: false,
    commandPaletteOpen: false,
    selectedEntitySnapshot: null,
  });
}

describe('Global Flight Search & Live Tracking', () => {
  beforeEach(() => {
    resetFlightTestState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    resetFlightTestState();
  });

  it('parses IATA flight numbers, ICAO callsigns, registrations, and hex addresses without false-triggering cities or coordinates', () => {
    // Consumer IATA flight numbers -> ICAO transponder callsigns
    const dl = resolveFlightSearchPlan('DL2058');
    expect(dl.isLikelyFlight).toBe(true);
    expect(dl.translatedCallsign).toBe('DAL2058');
    expect(dl.searchAlias).toBe('DL2058');
    expect(dl.candidates[0]).toEqual({ kind: 'callsign', value: 'DAL2058' });

    const dlSpaced = resolveFlightSearchPlan('  dl 2058 ');
    expect(dlSpaced.isLikelyFlight).toBe(true);
    expect(dlSpaced.translatedCallsign).toBe('DAL2058');
    expect(dlSpaced.searchAlias).toBe('DL2058');

    const leadingZero = resolveFlightSearchPlan('DL0058');
    expect(leadingZero.candidates.map((c) => c.value)).toContain('DAL58');
    expect(leadingZero.candidates.map((c) => c.value)).toContain('DAL0058');

    // Alphanumeric IATA airline designators
    const jetBlue = resolveFlightSearchPlan('B6 123');
    expect(jetBlue.translatedCallsign).toBe('JBU123');

    // IATA code that also happens to be 6 valid hex chars (AF1234 -> Air France first, hex fallback)
    const afHexOverlap = resolveFlightSearchPlan('AF1234');
    expect(afHexOverlap.candidates[0]).toEqual({ kind: 'callsign', value: 'AFR1234' });
    expect(afHexOverlap.candidates).toContainEqual({ kind: 'hex', value: 'af1234' });

    // Direct ICAO callsign
    const dal = resolveFlightSearchPlan('DAL2058');
    expect(dal.isLikelyFlight).toBe(true);
    expect(dal.candidates).toEqual([{ kind: 'callsign', value: 'DAL2058' }]);

    // US & international registrations
    const usReg = resolveFlightSearchPlan('N846DN');
    expect(usReg.isLikelyFlight).toBe(true);
    expect(usReg.candidates[0]).toEqual({ kind: 'reg', value: 'N846DN' });

    const ukReg = resolveFlightSearchPlan('G-XWBA');
    expect(ukReg.isLikelyFlight).toBe(true);
    expect(ukReg.candidates).toEqual([{ kind: 'reg', value: 'G-XWBA' }]);

    // ICAO24 hex address (hex primary, optional callsign fallback)
    const hex = resolveFlightSearchPlan('ab967b');
    expect(hex.isLikelyFlight).toBe(true);
    expect(hex.candidates[0]).toEqual({ kind: 'hex', value: 'ab967b' });

    // Cities, airport ICAO codes (no digits), and coordinates must NOT trigger flight lookup
    expect(isLikelyFlightQuery('Seattle')).toBe(false);
    expect(isLikelyFlightQuery('New York')).toBe(false);
    expect(isLikelyFlightQuery('KJFK')).toBe(false);
    expect(isLikelyFlightQuery('33.9416, -118.4085')).toBe(false);
  });

  it('searchFlightsGlobal resolves DL2058 via translated DAL2058 on localhost Vite proxy and static CORS relay, including distant & on-ground aircraft', async () => {
    const calledUrls: string[] = [];
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/api-proxy/adsb-fi/api/v2/callsign/DAL2058')) {
          return new Response(JSON.stringify({ ac: [SAMPLE_DL2058_RAW] }), { status: 200 });
        }
        return new Response(JSON.stringify({ ac: [] }), { status: 200 });
      })
    );

    const res = await searchFlightsGlobal('DL2058', DCA_OBSERVER);
    expect(res.status).toBe('live');
    expect(res.provider).toBe('vite-proxy:adsb.fi');
    expect(res.searchAlias).toBe('DL2058');
    expect(res.translatedCallsign).toBe('DAL2058');
    expect(res.entities).toHaveLength(1);
    expect(res.entities[0].id).toBe('flight:ab967b');
    expect(res.entities[0].callsign).toBe('DAL2058');
    expect(res.entities[0].registration).toBe('N846DN');
    expect(res.entities[0].topocentric.groundDistKm).toBeGreaterThan(500);
    expect(calledUrls[0]).toContain('/api-proxy/adsb-fi/api/v2/callsign/DAL2058');

    // Static GitHub Pages host uses zero-preflight Jina CORS relay and preserves onGround aircraft
    clearFlightsServiceCache();
    vi.stubGlobal('window', { location: { hostname: 'krunked-fpv.github.io' } });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith('https://r.jina.ai/https://opendata.adsb.fi/api/v2/callsign/DAL2058')) {
          return new Response(
            `Title:\n\nURL Source: ${url}\n\nMarkdown Content:\n${JSON.stringify({
              ac: [{ ...SAMPLE_DL2058_RAW, alt_baro: 'ground', alt_geom: 1000, gs: 12 }],
            })}`,
            { status: 200 }
          );
        }
        return new Response('Unavailable', { status: 503 });
      })
    );

    const staticRes = await searchFlightsGlobal('DL 2058', DCA_OBSERVER);
    expect(staticRes.status).toBe('live');
    expect(staticRes.provider).toBe('cors-relay:adsb.fi');
    expect(staticRes.entities).toHaveLength(1);
    expect(staticRes.entities[0].onGround).toBe(true);
  });

  it('fetchTrackedFlightLive polls by ICAO24 hex, preserves trail history, and falls back to callsign', async () => {
    vi.stubGlobal('window', { location: { hostname: 'localhost' } });
    const t0 = Date.now() - 6000;
    const prev = normalizeAdsbxAircraft(SAMPLE_DL2058_RAW, DCA_OBSERVER, undefined, t0)!;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api-proxy/adsb-fi/api/v2/icao/ab967b')) {
          return new Response(
            JSON.stringify({
              ac: [{ ...SAMPLE_DL2058_RAW, lat: 36.49, lon: -84.44, seen_pos: 0.2 }],
            }),
            { status: 200 }
          );
        }
        return new Response('err', { status: 500 });
      })
    );

    const next = await fetchTrackedFlightLive('ab967b', 'DAL2058', DCA_OBSERVER, prev);
    expect(next.status).toBe('live');
    expect(next.entities).toHaveLength(1);
    expect(next.entities[0].lat).toBeCloseTo(36.49, 2);
    expect(next.entities[0].trail.length).toBeGreaterThanOrEqual(2);
  });

  it('matchLoadedFlights finds locally loaded flights by IATA alias, callsign, registration, or hex', () => {
    const dlFlight = normalizeAdsbxAircraft(SAMPLE_DL2058_RAW, DCA_OBSERVER)!;
    expect(matchLoadedFlights('DL2058', [dlFlight])).toHaveLength(1);
    expect(matchLoadedFlights('N846DN', [dlFlight])).toHaveLength(1);
    expect(matchLoadedFlights('ab967b', [dlFlight])).toHaveLength(1);
    expect(matchLoadedFlights('UAL999', [dlFlight])).toHaveLength(0);
  });

  it('keeps a globally tracked flight alive across local-scope pruning and exposes full UI search-to-track flow in App', async () => {
    const dlFlight = normalizeAdsbxAircraft(SAMPLE_DL2058_RAW, DCA_OBSERVER)!;

    // 1. Store action starts tracking, enables follow, and survives local-scope prune
    useSkyStore.getState().startTrackingFlight(dlFlight, 'DL2058');
    let st = useSkyStore.getState();
    expect(st.trackedFlight?.id).toBe('flight:ab967b');
    expect(st.trackedFlight?.searchAlias).toBe('DL2058');
    expect(st.selectedId).toBe('flight:ab967b');
    expect(st.followSelected).toBe(true);
    expect(st.inspectorOpen).toBe(true);
    expect(liveKinematicsRegistry.rawTrackedFlights.has('flight:ab967b')).toBe(true);

    pruneLiveKinematicsRegistry({
      ...useSkyStore.getState(),
      atmosphericScope: 'local',
    });
    expect(liveKinematicsRegistry.entities.has('flight:ab967b')).toBe(true);

    // Stop tracking clears tracked state cleanly
    useSkyStore.getState().stopTrackingFlight();
    st = useSkyStore.getState();
    expect(st.trackedFlight).toBeNull();
    expect(st.selectedId).toBeNull();
    expect(st.followSelected).toBe(false);
    expect(liveKinematicsRegistry.rawTrackedFlights.size).toBe(0);

    // 2. Full App DOM integration: click FLIGHT button -> type DL2058 -> TRACK -> pill & inspector open
    const jsdomMod = (await import('jsdom')) as {
      JSDOM: new (
        html: string,
        opts?: Record<string, unknown>
      ) => { window: Window & typeof globalThis };
    };
    const dom = new jsdomMod.JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost:5173/#pin=1&lat=38.8512&lon=-77.0402&alt=12&label=DC',
    });

    const w = dom.window as unknown as Record<string, unknown>;
    if (typeof w.requestAnimationFrame !== 'function') w.requestAnimationFrame = () => 1;
    if (typeof w.cancelAnimationFrame !== 'function') w.cancelAnimationFrame = () => {};
    if (!w.matchMedia) {
      w.matchMedia = () => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      });
    }
    if (!w.ResizeObserver) {
      w.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }

    vi.stubGlobal('window', dom.window);
    vi.stubGlobal('document', dom.window.document);
    vi.stubGlobal('navigator', dom.window.navigator);
    vi.stubGlobal('location', dom.window.location);
    vi.stubGlobal('history', dom.window.history);
    vi.stubGlobal('URL', dom.window.URL);
    vi.stubGlobal('HTMLElement', dom.window.HTMLElement);
    vi.stubGlobal('HTMLInputElement', dom.window.HTMLInputElement);
    vi.stubGlobal('HTMLTextAreaElement', dom.window.HTMLTextAreaElement);
    vi.stubGlobal('HTMLSelectElement', dom.window.HTMLSelectElement);
    vi.stubGlobal('Node', dom.window.Node);
    vi.stubGlobal('Element', dom.window.Element);
    vi.stubGlobal('Event', dom.window.Event);
    vi.stubGlobal('KeyboardEvent', dom.window.KeyboardEvent);
    vi.stubGlobal('MouseEvent', dom.window.MouseEvent);
    vi.stubGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window));
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/callsign/DAL2058') || url.includes('/icao/ab967b') || url.includes('/hex/ab967b')) {
          return new Response(JSON.stringify({ ac: [SAMPLE_DL2058_RAW] }), { status: 200 });
        }
        if (url.includes('.tle')) return new Response('', { status: 200 });
        if (url.includes('windborne')) return new Response('[]', { status: 200 });
        return new Response(JSON.stringify({ ac: [] }), { status: 200 });
      })
    );

    vi.doMock('../../src/components/map/TacticalMap', () => ({ TacticalMap: () => null }));
    vi.doMock('../../src/components/skydome/PolarSkyDome', () => ({ PolarSkyDome: () => null }));

    const React = await import('react');
    const { act } = React;
    const { createRoot } = await import('react-dom/client');
    const { default: App } = await import('../../src/App');

    const container = dom.window.document.getElementById('root')!;
    let root: ReturnType<typeof createRoot> | null = null;

    try {
      await act(async () => {
        root = createRoot(container);
        root.render(React.createElement(App));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const flightSearchBtn = container.querySelector(
        '[data-testid="topbar-flight-search-btn"]'
      ) as HTMLButtonElement | null;
      expect(flightSearchBtn).not.toBeNull();

      await act(async () => {
        flightSearchBtn!.click();
      });
      expect(useSkyStore.getState().commandPaletteOpen).toBe(true);

      const input = dom.window.document.body.querySelector(
        '[data-testid="command-palette-input"]'
      ) as HTMLInputElement | null;
      const submitBtn = dom.window.document.body.querySelector(
        '[data-testid="command-palette-submit"]'
      ) as HTMLButtonElement | null;
      expect(input).not.toBeNull();
      expect(submitBtn).not.toBeNull();

      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      await act(async () => {
        valueSetter?.call(input, 'DL2058');
        input!.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });
      expect(submitBtn!.textContent).toBe('TRACK');

      await act(async () => {
        submitBtn!.click();
        await new Promise((r) => setTimeout(r, 120));
      });

      const afterTrack = useSkyStore.getState();
      expect(afterTrack.trackedFlight?.id).toBe('flight:ab967b');
      expect(afterTrack.trackedFlight?.callsign).toBe('DAL2058');
      expect(afterTrack.trackedFlight?.searchAlias).toBe('DL2058');
      expect(afterTrack.followSelected).toBe(true);
      expect(afterTrack.inspectorOpen).toBe(true);
      expect(afterTrack.commandPaletteOpen).toBe(false);

      const trackedPill = container.querySelector(
        '[data-testid="topbar-tracked-flight"]'
      ) as HTMLElement | null;
      expect(trackedPill).not.toBeNull();
      expect(trackedPill!.textContent).toContain('DL2058');
      expect(trackedPill!.textContent).toContain('DAL2058');

      // Clicking stop clears tracking
      const stopBtn = container.querySelector(
        '[data-testid="topbar-tracked-flight-stop"]'
      ) as HTMLButtonElement | null;
      expect(stopBtn).not.toBeNull();
      await act(async () => {
        stopBtn!.click();
      });
      expect(useSkyStore.getState().trackedFlight).toBeNull();
      expect(container.querySelector('[data-testid="topbar-flight-search-btn"]')).not.toBeNull();
    } finally {
      await act(async () => {
        root?.unmount();
      });
      dom.window.close();
    }
  }, 15_000);
});
