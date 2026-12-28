/** Shapes of schedule.json and of everything the engine hands back to the screen. */

export type StopId = string;

export interface StopDef {
  name: string;
  detail?: string;
  lat: number;
  lng: number;
}

export interface RawTripEvent {
  /** "HH:MM", running past 24 for the small hours: 1:40 AM is "25:40". */
  time: string;
  stop: StopId;
  type: 'depart' | 'arrive';
  /** True when the printed schedule gives this stop no separate time (FR-11). */
  approx?: boolean;
}

export interface RawTrip {
  id: number;
  byRequest: boolean;
  events: RawTripEvent[];
}

export interface RawGap {
  from: string;
  to: string;
  reason: string;
}

export interface MapSettings {
  tileUrl?: string;
  attribution?: string;
}

export interface RawSchedule {
  effective: string;
  effectiveLabel: string;
  timezone: string;
  serviceDayStartHour: number;
  notice: string;
  byRequestNote: string;
  stops: Record<StopId, StopDef>;
  gaps: RawGap[];
  trips: RawTrip[];
  map?: MapSettings;
}

/* ---------- parsed forms, minutes from midnight of the service day ---------- */

export interface TripEvent {
  minutes: number;
  stop: StopId;
  type: 'depart' | 'arrive';
  approx: boolean;
}

export interface Trip {
  id: number;
  byRequest: boolean;
  events: TripEvent[];
  startMinutes: number;
  endMinutes: number;
}

export interface Gap {
  from: number;
  to: number;
  reason: string;
}

export interface Schedule {
  effective: string;
  effectiveLabel: string;
  timezone: string;
  serviceDayStartHour: number;
  notice: string;
  byRequestNote: string;
  stops: Record<StopId, StopDef>;
  stopIds: StopId[];
  gaps: Gap[];
  trips: Trip[];
  map?: MapSettings;
}

/* ---------- engine results ---------- */

export interface ServiceTime {
  /** Service day as YYYY-MM-DD. Times before 4 AM belong to the previous day. */
  date: string;
  /** Minutes from midnight of that service day; 1:40 AM reads as 1540. */
  minutes: number;
}

export interface NearestStop {
  id: StopId;
  stop: StopDef;
  distanceM: number;
}

export interface TripOption {
  tripId: number;
  from: StopId;
  to: StopId;
  departMinutes: number;
  arriveMinutes: number;
  departApprox: boolean;
  arriveApprox: boolean;
  byRequest: boolean;
  /** 0 = this service day, 1 = the next one. */
  dayOffset: number;
  /** Minutes from now until departure, dayOffset included. */
  inMinutes: number;
}

export type WalkState = 'leaveBy' | 'leaveNow' | 'miss' | 'tooFar';

export interface WalkAdvice {
  state: WalkState;
  walkMinutes: number;
  leaveByMinutes: number;
  distanceM: number;
}

export type ShuttleStatus = 'running' | 'waiting' | 'gap';

export interface ShuttlePosition {
  status: ShuttleStatus;
  lat: number;
  lng: number;
  tripId: number | null;
  fromStop: StopId | null;
  toStop: StopId | null;
  progress: number;
  /** Set when status is 'gap'. */
  gap: Gap | null;
  byRequest: boolean;
}
