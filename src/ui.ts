/**
 * Turns engine results into the three screen states drawn in section 5.1:
 * a normal countdown, a service gap, and a by-request run.
 */

import { formatTime } from './engine';
import type { Gap, Schedule, StopDef, StopId, TripOption, WalkAdvice } from './types';

/** Past this many minutes a countdown stops being useful; show the clock time. */
const COUNTDOWN_LIMIT = 90;

export type HeroTone = 'normal' | 'gap' | 'request' | 'none' | 'loading';

export interface AnswerModel {
  tone: HeroTone;
  kicker: string;
  time: string;
  sub: string;
  /** Sentence under the hero: the next trip after a gap, or the by-request note. */
  detail?: string;
  walk?: WalkAdvice;
  walkStopName?: string;
  later: TripOption[];
  /** What the screen reader announces when the state changes. */
  announce: string;
}

/* ------------------------------------------------------------- formatting */

export function formatCountdown(minutes: number): string {
  if (minutes < 1) return 'Now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

export function formatDistance(metres: number): string {
  if (metres < 1000) return `${Math.round(metres / 10) * 10} m`;
  return `${(metres / 1000).toFixed(1)} km`;
}

/** FR-11: a stop with no separate printed time reads "about 7:35 AM". */
function clock(minutes: number, approx: boolean): string {
  return approx ? `about ${formatTime(minutes)}` : formatTime(minutes);
}

function stopName(id: StopId, schedule: Schedule): string {
  const stop: StopDef | undefined = schedule.stops[id];
  return stop ? stop.name : id;
}

/* ------------------------------------------------------------ the answer */

export interface AnswerInput {
  schedule: Schedule;
  from: StopId;
  to: StopId;
  nowMinutes: number;
  trips: TripOption[];
  gap: Gap | null;
  walk?: WalkAdvice;
  walkStopName?: string;
}

export function buildAnswer(input: AnswerInput): AnswerModel {
  const { schedule, from, to, nowMinutes, trips, gap } = input;

  if (from === to) {
    return {
      tone: 'none',
      kicker: 'Same stop',
      time: 'Choose a different destination',
      sub: 'Pick somewhere else to travel to.',
      later: [],
      announce: 'Start and destination are the same. Choose a different destination.',
    };
  }

  const next = trips[0];
  const later = trips.slice(1, 5);

  // FR-09: during a gap the headline is when service resumes, not a countdown.
  if (gap) {
    const resumes = gap.to;
    const detail = next
      ? `Next trip leaves ${stopName(next.from, schedule)} at ${clock(next.departMinutes, next.departApprox)} and reaches ${stopName(to, schedule)} at ${clock(next.arriveMinutes, next.arriveApprox)}.`
      : `${gap.reason}.`;

    return {
      tone: 'gap',
      kicker: 'No shuttle until',
      time: formatTime(resumes),
      sub: `in ${formatCountdown(resumes - nowMinutes)}`,
      detail,
      ...(input.walk ? { walk: input.walk } : {}),
      ...(input.walkStopName ? { walkStopName: input.walkStopName } : {}),
      later: next ? trips.slice(1, 5) : [],
      announce: `No shuttle until ${formatTime(resumes)}. ${detail}`,
    };
  }

  if (!next) {
    return {
      tone: 'none',
      kicker: `${stopName(from, schedule)} to ${stopName(to, schedule)}`,
      time: 'No direct trip',
      sub: 'No run on this schedule links these two stops. Try Deerhurst as one end.',
      later: [],
      announce: `No direct trip from ${stopName(from, schedule)} to ${stopName(to, schedule)}.`,
    };
  }

  const departs = clock(next.departMinutes, next.departApprox);
  const arrives = clock(next.arriveMinutes, next.arriveApprox);

  // FR-10: a run after 12:45 AM is never shown as a plain countdown.
  if (next.byRequest) {
    return {
      tone: 'request',
      kicker: 'By request only',
      time: departs,
      sub: `in ${formatCountdown(next.inMinutes)}, if requested`,
      detail: schedule.byRequestNote,
      ...(input.walk ? { walk: input.walk } : {}),
      ...(input.walkStopName ? { walkStopName: input.walkStopName } : {}),
      later,
      announce: `By request only. ${departs}, in ${formatCountdown(next.inMinutes)} if requested. Arrives ${arrives}.`,
    };
  }

  // FR-12: nothing left today, so the headline is tomorrow's first trip.
  if (next.dayOffset > 0) {
    return {
      tone: 'none',
      kicker: 'Next trip tomorrow',
      time: departs,
      sub: `arrives ${arrives}`,
      detail: `Nothing further leaves ${stopName(from, schedule)} for ${stopName(to, schedule)} today.`,
      later,
      announce: `No more trips today. Tomorrow at ${departs}, arriving ${arrives}.`,
    };
  }

  const useCountdown = next.inMinutes <= COUNTDOWN_LIMIT;

  return {
    tone: 'normal',
    kicker: 'Shuttle leaves in',
    time: useCountdown ? formatCountdown(next.inMinutes) : departs,
    sub: useCountdown
      ? `${departs}, arrives ${arrives}`
      : `in ${formatCountdown(next.inMinutes)} · arrives ${arrives}`,
    ...(input.walk ? { walk: input.walk } : {}),
    ...(input.walkStopName ? { walkStopName: input.walkStopName } : {}),
    later,
    announce: `Shuttle leaves in ${formatCountdown(next.inMinutes)}, at ${departs}, arriving ${arrives}.`,
  };
}

/* -------------------------------------------------------------- walk text */

export function walkText(advice: WalkAdvice, stop: string, departMinutes: number, nowMinutes: number): {
  lead: string;
  detail: string;
} {
  const walk = `${advice.walkMinutes} min walk`;

  switch (advice.state) {
    case 'leaveBy':
      return { lead: `Leave by ${formatTime(advice.leaveByMinutes)}.`, detail: `${walk} to ${stop}.` };
    case 'leaveNow':
      return { lead: 'Leave now.', detail: `${walk} to ${stop}.` };
    case 'miss': {
      const left = Math.max(0, departMinutes - nowMinutes);
      return {
        lead: "You'll probably miss this one.",
        detail: `${walk}, ${left} min left.`,
      };
    }
    case 'tooFar':
      return {
        lead: `You're ${formatDistance(advice.distanceM)} from ${stop}.`,
        detail: 'Too far for a walking estimate.',
      };
  }
}

/* --------------------------------------------------------------- drawing */

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function renderAnswer(
  host: HTMLElement,
  model: AnswerModel,
  context: { nowMinutes: number; departMinutes: number | null },
): void {
  host.replaceChildren();

  const hero = element('div', `hero hero--${model.tone}`);
  hero.append(element('p', 'hero-kicker', model.kicker));

  const time = element('p', 'hero-time', model.time);
  if (model.time.length > 10) time.classList.add('is-long');
  hero.append(time, element('p', 'hero-sub', model.sub));
  host.append(hero);

  if (model.walk && model.walkStopName && context.departMinutes !== null) {
    const { lead, detail } = walkText(
      model.walk,
      model.walkStopName,
      context.departMinutes,
      context.nowMinutes,
    );
    const card = element('div', 'card walk');
    card.dataset['state'] = model.walk.state;
    card.append(element('span', 'walk-lead', lead), element('span', 'walk-detail', detail));
    host.append(card);
  }

  if (model.detail) {
    host.append(element('div', 'card walk-detail', model.detail));
  }

  if (model.later.length > 0) {
    const card = element('section', 'card later');
    card.append(element('h2', undefined, 'If you miss it'));

    const list = element('ul', 'later-list');
    for (const option of model.later) {
      const item = element('li', 'later-item');
      item.append(element('span', 'later-time', clock(option.departMinutes, option.departApprox)));
      item.append(
        element(
          'span',
          'later-meta',
          `arrives ${clock(option.arriveMinutes, option.arriveApprox)}`,
        ),
      );
      if (option.dayOffset > 0) item.append(element('span', 'tag tag--day', 'Tomorrow'));
      if (option.byRequest) item.append(element('span', 'tag', 'By request'));
      list.append(item);
    }

    card.append(list);
    host.append(card);
  }
}
