/**
 * Schedule engine. Pure functions only: no DOM, no network, no clock of its own.
 * Every rule here comes from section 4 and section 5.3 of the design document.
 */

import type {
  Gap,
  NearestStop,
  RawSchedule,
  Schedule,
  ServiceTime,
  ShuttlePosition,
  StopDef,
  StopId,
  Trip,
  TripOption,
  WalkAdvice,
} from './types';

export const MINUTES_PER_DAY = 1440;

/** Walking model from section 5.3. */
export const WALK = {
  /** Streets are not straight lines. */
  detourFactor: 1.3,
  /** Metres walked per minute. */
  metresPerMinute: 80,
  /** Safety margin, in minutes, before the printed departure. */
  safetyMargin: 2,
  /** Past this, walking advice is replaced by a plain distance (FR-06). */
  maxAdviceDistanceM: 2000,
} as const;

/** A wait at Deerhurst no longer than this is the shuttle standing still, not a gap. */
export const MAX_WAIT_AT_BASE = 15;

export class ScheduleError extends Error {}

/* ------------------------------------------------------------------ parsing */

/** "25:40" -> 1540. Hours may run past 24 for the small hours. */
export function parseTime(value: string): number {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  if (!match) throw new ScheduleError(`Bad time "${value}". Expected HH:MM.`);
  return Number(match[1]) * 60 + Number(match[2]);
}

/** 1540 -> "1:40 AM". Minutes past 24:00 wrap round to the small hours. */
export function formatTime(minutes: number): string {
  const wrapped = ((minutes % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  const hour24 = Math.floor(wrapped / 60);
  const minute = wrapped % 60;
  const suffix = hour24 < 12 ? 'AM' : 'PM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, '0')} ${suffix}`;
}

/** Reads the raw file, checks it, and turns every time into minutes. */
export function parseSchedule(raw: RawSchedule): Schedule {
  if (!raw || typeof raw !== 'object') throw new ScheduleError('Schedule file is not an object.');
  if (!raw.stops || typeof raw.stops !== 'object') throw new ScheduleError('Schedule file has no stops.');
  if (!Array.isArray(raw.trips) || raw.trips.length === 0) throw new ScheduleError('Schedule file has no trips.');

  const stopIds = Object.keys(raw.stops);
  if (!stopIds.includes('deerhurst')) throw new ScheduleError('Schedule file has no "deerhurst" stop.');

  for (const [id, stop] of Object.entries(raw.stops)) {
    if (typeof stop.lat !== 'number' || typeof stop.lng !== 'number') {
      throw new ScheduleError(`Stop "${id}" has no coordinates.`);
    }
  }

  const trips: Trip[] = raw.trips.map((rawTrip) => {
    if (!Array.isArray(rawTrip.events) || rawTrip.events.length < 2) {
      throw new ScheduleError(`Trip ${rawTrip.id} has too few events.`);
    }

    let previous = -1;
    const events = rawTrip.events.map((event) => {
      if (!(event.stop in raw.stops)) {
        throw new ScheduleError(`Trip ${rawTrip.id} uses unknown stop "${event.stop}".`);
      }
      const minutes = parseTime(event.time);
      if (minutes < previous) {
        throw new ScheduleError(`Trip ${rawTrip.id} goes back in time at ${event.time}.`);
      }
      previous = minutes;
      return {
        minutes,
        stop: event.stop,
        type: event.type,
        approx: event.approx === true,
      };
    });

    const first = events[0]!;
    const last = events[events.length - 1]!;
    if (first.stop !== 'deerhurst' || last.stop !== 'deerhurst') {
      throw new ScheduleError(`Trip ${rawTrip.id} must start and end at Deerhurst.`);
    }
    if (last.type !== 'arrive') {
      throw new ScheduleError(`Trip ${rawTrip.id} must end with an arrival.`);
    }

    return {
      id: rawTrip.id,
      byRequest: rawTrip.byRequest === true,
      events,
      startMinutes: first.minutes,
      endMinutes: last.minutes,
    };
  });

  const gaps: Gap[] = (raw.gaps ?? []).map((gap) => ({
    from: parseTime(gap.from),
    to: parseTime(gap.to),
    reason: gap.reason,
  }));

  return {
    effective: raw.effective,
    effectiveLabel: raw.effectiveLabel,
    timezone: raw.timezone || 'America/Toronto',
    serviceDayStartHour: raw.serviceDayStartHour ?? 4,
    notice: raw.notice ?? '',
    byRequestNote: raw.byRequestNote ?? '',
    stops: raw.stops,
    stopIds,
    gaps,
    trips,
    ...(raw.map ? { map: raw.map } : {}),
  };
}

/* ------------------------------------------------------------- service time */

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
}

function wallClock(date: Date, timezone: string): WallClock {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const read = (type: Intl.DateTimeFormatPartTypes): number => {
    const part = parts.find((candidate) => candidate.type === type);
    return part ? Number(part.value) : 0;
  };

  return {
    year: read('year'),
    month: read('month'),
    day: read('day'),
    hour: read('hour'),
    minute: read('minute'),
  };
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function previousDay(clock: WallClock): string {
  const shifted = new Date(Date.UTC(clock.year, clock.month - 1, clock.day) - MINUTES_PER_DAY * 60_000);
  return isoDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/**
 * Where "now" sits in the service day, always in the schedule's own time zone
 * whatever the phone is set to (NFR-06). Before 4 AM counts as the day before,
 * so 1:40 AM reads as 1540 minutes (rule 2).
 */
export function serviceTime(now: Date, schedule: Schedule): ServiceTime {
  const clock = wallClock(now, schedule.timezone);
  const minutes = clock.hour * 60 + clock.minute;

  if (clock.hour < schedule.serviceDayStartHour) {
    return { date: previousDay(clock), minutes: minutes + MINUTES_PER_DAY };
  }
  return { date: isoDate(clock.year, clock.month, clock.day), minutes };
}

/* ---------------------------------------------------------------- distances */

const EARTH_RADIUS_M = 6_371_000;

export function distanceMetres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const toRad = (deg: number): number => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Straight-line nearest stop. The smallest distance wins (section 5.3). */
export function nearestStop(lat: number, lng: number, schedule: Schedule): NearestStop {
  let best: NearestStop | null = null;
  for (const [id, stop] of Object.entries(schedule.stops) as [StopId, StopDef][]) {
    const distanceM = distanceMetres(lat, lng, stop.lat, stop.lng);
    if (!best || distanceM < best.distanceM) best = { id, stop, distanceM };
  }
  if (!best) throw new ScheduleError('Schedule file has no stops.');
  return best;
}

/* -------------------------------------------------------------------- trips */

function optionsForDay(from: StopId, to: StopId, schedule: Schedule): TripOption[] {
  const options: TripOption[] = [];

  for (const trip of schedule.trips) {
    for (let i = 0; i < trip.events.length; i += 1) {
      const departure = trip.events[i]!;
      // Only departures can be boarded; an arrival is the end of the run (rule 3).
      if (departure.stop !== from || departure.type !== 'depart') continue;

      // The first time this trip touches the destination after boarding.
      const arrival = trip.events.slice(i + 1).find((event) => event.stop === to);
      if (!arrival) continue;

      options.push({
        tripId: trip.id,
        from,
        to,
        departMinutes: departure.minutes,
        arriveMinutes: arrival.minutes,
        departApprox: departure.approx,
        arriveApprox: arrival.approx,
        byRequest: trip.byRequest,
        dayOffset: 0,
        inMinutes: 0,
      });
    }
  }

  options.sort((a, b) => a.departMinutes - b.departMinutes || a.arriveMinutes - b.arriveMinutes);

  // Rule 6, best trip: hide an earlier departure when a later one gets there no
  // later. Stops a rider at Morguard being sent on a loop through town. A run
  // that has to be requested never hides a scheduled one.
  return options.filter((option, index) =>
    !options.some(
      (other, otherIndex) =>
        otherIndex !== index &&
        other.departMinutes > option.departMinutes &&
        other.arriveMinutes <= option.arriveMinutes &&
        !(other.byRequest && !option.byRequest),
    ),
  );
}

/**
 * Upcoming ways of getting from one stop to another, soonest first. Runs out of
 * today's trips into tomorrow's so there is always something to show (FR-12).
 */
export function tripsBetween(
  from: StopId,
  to: StopId,
  nowMinutes: number,
  schedule: Schedule,
  limit = 6,
): TripOption[] {
  if (from === to) return [];

  const all = optionsForDay(from, to, schedule);
  const today = all
    .filter((option) => option.departMinutes >= nowMinutes)
    .map((option) => ({ ...option, inMinutes: option.departMinutes - nowMinutes }));

  if (today.length >= limit) return today.slice(0, limit);

  const tomorrow = all.slice(0, limit - today.length).map((option) => ({
    ...option,
    dayOffset: 1,
    inMinutes: option.departMinutes + MINUTES_PER_DAY - nowMinutes,
  }));

  return [...today, ...tomorrow];
}

/* -------------------------------------------------------------------- walking */

/** Walking model from section 5.3: 1.3 detour factor, 80 m a minute, 2 min spare. */
export function walkAdvice(distanceM: number, departMinutes: number, nowMinutes: number): WalkAdvice {
  const walkMinutes = Math.ceil((distanceM * WALK.detourFactor) / WALK.metresPerMinute);
  const leaveByMinutes = departMinutes - walkMinutes - WALK.safetyMargin;

  if (distanceM > WALK.maxAdviceDistanceM) {
    return { state: 'tooFar', walkMinutes, leaveByMinutes, distanceM };
  }

  const minutesLeft = departMinutes - nowMinutes;
  if (walkMinutes > minutesLeft) return { state: 'miss', walkMinutes, leaveByMinutes, distanceM };
  if (nowMinutes >= leaveByMinutes) return { state: 'leaveNow', walkMinutes, leaveByMinutes, distanceM };
  return { state: 'leaveBy', walkMinutes, leaveByMinutes, distanceM };
}

/* ------------------------------------------------------------------ position */

/** The gap covering this moment, if any. Checks the overnight wrap as well. */
export function gapAt(nowMinutes: number, schedule: Schedule): Gap | null {
  for (const gap of schedule.gaps) {
    if (nowMinutes >= gap.from && nowMinutes < gap.to) return gap;
    // Early morning reads as a small number of minutes, the overnight gap as a
    // large one: 5 AM is 300, and the gap runs 1560 to 1835.
    const shifted = nowMinutes + MINUTES_PER_DAY;
    if (shifted >= gap.from && shifted < gap.to) return gap;
  }
  return null;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Where the schedule says the shuttle is. Never a live position (FR-08).
 * Between stops it is placed along the straight line by elapsed time;
 * between trips it waits at Deerhurst.
 */
export function shuttleAt(nowMinutes: number, schedule: Schedule): ShuttlePosition {
  const base = schedule.stops['deerhurst']!;
  const waiting = (gap: Gap | null, status: ShuttlePosition['status']): ShuttlePosition => ({
    status,
    lat: base.lat,
    lng: base.lng,
    tripId: null,
    fromStop: 'deerhurst',
    toStop: null,
    progress: 0,
    gap,
    byRequest: false,
  });

  const gap = gapAt(nowMinutes, schedule);
  if (gap) return waiting(gap, 'gap');

  for (const trip of schedule.trips) {
    if (nowMinutes < trip.startMinutes || nowMinutes > trip.endMinutes) continue;

    for (let i = 0; i < trip.events.length - 1; i += 1) {
      const previous = trip.events[i]!;
      const next = trip.events[i + 1]!;
      if (nowMinutes < previous.minutes || nowMinutes > next.minutes) continue;

      const span = next.minutes - previous.minutes;
      const progress = span === 0 ? 0 : (nowMinutes - previous.minutes) / span;
      const a = schedule.stops[previous.stop]!;
      const b = schedule.stops[next.stop]!;

      return {
        status: 'running',
        lat: lerp(a.lat, b.lat, progress),
        lng: lerp(a.lng, b.lng, progress),
        tripId: trip.id,
        fromStop: previous.stop,
        toStop: next.stop,
        progress,
        gap: null,
        byRequest: trip.byRequest,
      };
    }
  }

  return waiting(null, 'waiting');
}

/** When the shuttle next leaves Deerhurst after a gap ends. */
export function nextDepartureAfter(minutes: number, schedule: Schedule): number | null {
  const upcoming = schedule.trips
    .map((trip) => trip.startMinutes)
    .filter((start) => start >= minutes)
    .sort((a, b) => a - b);
  return upcoming[0] ?? null;
}
