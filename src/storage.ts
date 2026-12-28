/**
 * FR-15: remember the last stop and destination on this phone. Every call is
 * guarded, because storage is blocked in a private window and the page has to
 * work anyway.
 */

const CHOICE_KEY = 'shuttle.choice.v1';
const SCHEDULE_KEY = 'shuttle.schedule.v1';

export interface SavedChoice {
  from: string;
  to: string;
}

export function readChoice(): SavedChoice | null {
  try {
    const raw = window.localStorage.getItem(CHOICE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedChoice>;
    if (typeof parsed.from !== 'string' || typeof parsed.to !== 'string') return null;
    return { from: parsed.from, to: parsed.to };
  } catch {
    return null;
  }
}

export function writeChoice(choice: SavedChoice): void {
  try {
    window.localStorage.setItem(CHOICE_KEY, JSON.stringify(choice));
  } catch {
    /* storage blocked; the page works without it */
  }
}

/** A copy of the last schedule that loaded, for when the network is gone. */
export function readCachedSchedule(): unknown | null {
  try {
    const raw = window.localStorage.getItem(SCHEDULE_KEY);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

export function writeCachedSchedule(value: unknown): void {
  try {
    window.localStorage.setItem(SCHEDULE_KEY, JSON.stringify(value));
  } catch {
    /* storage blocked */
  }
}
