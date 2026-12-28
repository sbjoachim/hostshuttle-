/**
 * Screen updates, GPS and the map. All the schedule rules live in engine.ts;
 * nothing here works out a time for itself.
 */

import './styles.css';

import {
  distanceMetres,
  gapAt,
  MINUTES_PER_DAY,
  nearestStop,
  parseSchedule,
  serviceTime,
  shuttleAt,
  tripsBetween,
  walkAdvice,
} from './engine';
import { RouteMap } from './map';
import { readCachedSchedule, readChoice, writeCachedSchedule, writeChoice } from './storage';
import type { RawSchedule, Schedule, StopId, WalkAdvice } from './types';
import { buildAnswer, formatDistance, renderAnswer } from './ui';

/** FR-13: at least every 10 seconds, and again whenever the page comes back. */
const TICK_MS = 10_000;
/** FR-01: a fix this loose only suggests a stop, it does not assert one. */
const SHAKY_ACCURACY_M = 200;

function need<T extends Element>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node as unknown as T;
}

const dom = {
  effective: need<HTMLParagraphElement>('effective'),
  footerEffective: need<HTMLParagraphElement>('footer-effective'),
  notice: need<HTMLParagraphElement>('notice'),
  from: need<HTMLSelectElement>('from'),
  to: need<HTMLSelectElement>('to'),
  fromNote: need<HTMLParagraphElement>('from-note'),
  locate: need<HTMLButtonElement>('locate'),
  swap: need<HTMLButtonElement>('swap'),
  answer: need<HTMLElement>('answer'),
  live: need<HTMLParagraphElement>('live'),
  mapHost: need<HTMLDivElement>('map'),
  mapCaption: need<HTMLParagraphElement>('map-caption'),
};

interface Rider {
  lat: number;
  lng: number;
  accuracyM: number;
}

let schedule: Schedule | null = null;
let routeMap: RouteMap | null = null;
let rider: Rider | null = null;
let from: StopId = 'deerhurst';
let to: StopId = 'morguard';
let timer: number | undefined;
let lastAnnounced = '';

/* ------------------------------------------------------------------ setup */

function fatal(message: string): void {
  dom.answer.replaceChildren();
  const hero = document.createElement('div');
  hero.className = 'hero hero--none';
  const kicker = document.createElement('p');
  kicker.className = 'hero-kicker';
  kicker.textContent = 'Schedule unavailable';
  const time = document.createElement('p');
  time.className = 'hero-time is-long';
  time.textContent = 'Use your printed schedule';
  const sub = document.createElement('p');
  sub.className = 'hero-sub';
  sub.textContent = message;
  hero.append(kicker, time, sub);
  dom.answer.append(hero);
}

async function bootstrap(): Promise<void> {
  let raw: RawSchedule | null = null;
  let stale = false;

  try {
    const response = await fetch(new URL('schedule.json', document.baseURI).href, {
      cache: 'no-cache',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    raw = (await response.json()) as RawSchedule;
    writeCachedSchedule(raw);
  } catch {
    // Network or host trouble: fall back to the last copy this phone saw.
    raw = readCachedSchedule() as RawSchedule | null;
    stale = raw !== null;
  }

  if (!raw) {
    fatal('The schedule could not be loaded and this phone has no saved copy.');
    return;
  }

  try {
    schedule = parseSchedule(raw);
  } catch (error) {
    fatal(error instanceof Error ? error.message : 'The schedule file could not be read.');
    return;
  }

  start(schedule, stale);
}

function start(loaded: Schedule, stale: boolean): void {
  // FR-16
  dom.effective.textContent = `Schedule effective ${loaded.effectiveLabel}`;
  dom.footerEffective.textContent = stale
    ? `Saved copy of the schedule effective ${loaded.effectiveLabel}. This phone could not reach the server.`
    : `Schedule effective ${loaded.effectiveLabel}.`;

  // FR-17
  if (loaded.notice.trim().length > 0) {
    dom.notice.textContent = loaded.notice;
    dom.notice.hidden = false;
  }

  fillSelects(loaded);
  restoreChoice(loaded);
  wireEvents();
  startMap(loaded);
  tick();

  timer = window.setInterval(tick, TICK_MS);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) tick();
  });
  window.addEventListener('pageshow', tick);
}

function fillSelects(loaded: Schedule): void {
  for (const select of [dom.from, dom.to]) {
    select.replaceChildren();
    for (const id of loaded.stopIds) {
      const stop = loaded.stops[id];
      if (!stop) continue;
      const option = document.createElement('option');
      option.value = id;
      option.textContent = stop.name;
      select.append(option);
    }
  }
}

/** FR-03: Deerhurst by default, Morguard when you are already at Deerhurst. */
function defaultDestination(start_: StopId): StopId {
  return start_ === 'deerhurst' ? 'morguard' : 'deerhurst';
}

function restoreChoice(loaded: Schedule): void {
  const saved = readChoice();
  if (saved && loaded.stops[saved.from] && loaded.stops[saved.to] && saved.from !== saved.to) {
    from = saved.from;
    to = saved.to;
  } else {
    from = 'deerhurst';
    to = defaultDestination(from);
  }
  dom.from.value = from;
  dom.to.value = to;
}

function wireEvents(): void {
  dom.from.addEventListener('change', () => {
    from = dom.from.value;
    rider = null; // A hand-picked stop is not where the phone says you are.
    dom.fromNote.hidden = true;
    if (to === from) {
      to = defaultDestination(from);
      dom.to.value = to;
    }
    persist();
    tick();
  });

  dom.to.addEventListener('change', () => {
    to = dom.to.value;
    persist();
    tick();
  });

  dom.swap.addEventListener('click', () => {
    [from, to] = [to, from];
    dom.from.value = from;
    dom.to.value = to;
    rider = null;
    dom.fromNote.hidden = true;
    persist();
    tick();
  });

  dom.locate.addEventListener('click', locate);
}

function persist(): void {
  writeChoice({ from, to });
}

/* -------------------------------------------------------------------- GPS */

function setNote(text: string, tone: 'plain' | 'warn' = 'plain'): void {
  dom.fromNote.textContent = text;
  dom.fromNote.dataset['tone'] = tone;
  dom.fromNote.hidden = false;
}

/** FR-01: only ever on a tap, never on page load. */
function locate(): void {
  if (!schedule) return;

  if (!('geolocation' in navigator)) {
    setNote('This browser cannot share a location. Choose your stop above.', 'warn');
    return;
  }

  dom.locate.dataset['busy'] = 'true';
  setNote('Finding your nearest stop…');

  navigator.geolocation.getCurrentPosition(
    (position) => {
      dom.locate.dataset['busy'] = 'false';
      if (!schedule) return;

      const { latitude, longitude, accuracy } = position.coords;
      rider = { lat: latitude, lng: longitude, accuracyM: accuracy ?? 0 };

      const nearest = nearestStop(latitude, longitude, schedule);
      from = nearest.id;
      dom.from.value = from;
      if (to === from) {
        to = defaultDestination(from);
        dom.to.value = to;
      }
      persist();

      if (rider.accuracyM > SHAKY_ACCURACY_M) {
        setNote(`${nearest.stop.name} looks closest. Check this is right.`, 'warn');
      } else {
        setNote(`Nearest stop · ${formatDistance(nearest.distanceM)} away`);
      }

      tick();
    },
    (error) => {
      dom.locate.dataset['busy'] = 'false';
      rider = null;
      const message =
        error.code === error.PERMISSION_DENIED
          ? 'Location is off for this page. Choose your stop above.'
          : 'Could not get a location. Choose your stop above.';
      setNote(message, 'warn');
      tick();
    },
    { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 },
  );
}

/* -------------------------------------------------------------------- map */

function startMap(loaded: Schedule): void {
  try {
    routeMap = new RouteMap(dom.mapHost, loaded);
  } catch {
    routeMap = null;
    dom.mapHost.classList.add('is-dead');
    dom.mapHost.textContent = 'The map could not load. Every time on this page is still correct.';
  }
}

/* ------------------------------------------------------------------- tick */

function tick(): void {
  if (!schedule) return;

  const now = serviceTime(new Date(), schedule);
  const gap = gapAt(now.minutes, schedule);
  const trips = tripsBetween(from, to, now.minutes, schedule, 6);
  const next = trips[0];

  let walk: WalkAdvice | undefined;
  let walkStopName: string | undefined;
  const fromStop = schedule.stops[from];

  if (rider && fromStop && next) {
    const metres = distanceMetres(rider.lat, rider.lng, fromStop.lat, fromStop.lng);
    const departs = next.departMinutes + next.dayOffset * MINUTES_PER_DAY;
    walk = walkAdvice(metres, departs, now.minutes);
    walkStopName = fromStop.name;
  }

  const model = buildAnswer({
    schedule,
    from,
    to,
    nowMinutes: now.minutes,
    trips,
    gap,
    ...(walk ? { walk } : {}),
    ...(walkStopName ? { walkStopName } : {}),
  });

  renderAnswer(dom.answer, model, {
    nowMinutes: now.minutes,
    departMinutes: next ? next.departMinutes + next.dayOffset * MINUTES_PER_DAY : null,
  });

  // NFR-03: every answer is available as text. Spoken only when it changes, so
  // a screen reader is not re-reading the countdown every ten seconds.
  if (model.announce !== lastAnnounced) {
    lastAnnounced = model.announce;
    dom.live.textContent = model.announce;
  }

  const position = shuttleAt(now.minutes, schedule);
  const caption =
    position.status === 'gap'
      ? 'Out of service'
      : position.status === 'waiting'
        ? 'Waiting at Deerhurst'
        : position.byRequest
          ? 'By-request run may be out'
          : 'Expected position';
  dom.mapCaption.textContent = `${caption} · based on schedule, not live`;

  if (routeMap) {
    try {
      routeMap.update({
        position,
        from,
        to,
        rider: rider ? { lat: rider.lat, lng: rider.lng } : null,
      });
    } catch {
      /* the map is decoration; the answer above it stands on its own */
    }
  }
}

/* --------------------------------------------------------------- offline */

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href).catch(() => {
      /* offline support is a bonus, not a requirement for the page to work */
    });
  });
}

window.addEventListener('beforeunload', () => {
  if (timer !== undefined) window.clearInterval(timer);
});

void bootstrap();
