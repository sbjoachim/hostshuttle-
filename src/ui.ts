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

/** Writes only when the text really changed, so a transition can run. */
function setText(node: HTMLElement, text: string): boolean {
  if (node.textContent === text) return false;
  node.textContent = text;
  return true;
}

/**
 * Puts children back in the order they are placed, reusing whatever is already
 * there. The screen is patched rather than rebuilt on every tick, so the
 * countdown can animate, the map keeps its place and nothing flickers.
 */
class Slots {
  private index = 0;

  constructor(private readonly host: HTMLElement) {}

  place(node: Element): void {
    if (this.host.children[this.index] !== node) {
      this.host.insertBefore(node, this.host.children[this.index] ?? null);
    }
    this.index += 1;
  }

  /** Drops anything left over from a previous, longer answer. */
  trim(): void {
    while (this.host.children.length > this.index) {
      this.host.lastElementChild?.remove();
    }
  }
}

function heroOf(host: HTMLElement): HTMLElement {
  const found = host.querySelector<HTMLElement>(':scope > .hero');
  if (found) return found;
  const hero = element('div', 'hero');
  hero.append(element('p', 'hero-kicker'), element('p', 'hero-time'), element('p', 'hero-sub'));
  return hero;
}

function walkCardOf(host: HTMLElement): HTMLElement {
  const found = host.querySelector<HTMLElement>(':scope > .walk');
  if (found) return found;
  const card = element('div', 'card walk');
  card.append(element('span', 'walk-lead'), element('span', 'walk-detail'));
  return card;
}

function laterCardOf(host: HTMLElement): HTMLElement {
  const found = host.querySelector<HTMLElement>(':scope > .later');
  if (found) return found;
  const card = element('section', 'card later');
  card.append(element('h2', undefined, 'If you miss it'), element('ul', 'later-list'));
  return card;
}

function fillLater(list: HTMLElement, options: TripOption[]): void {
  options.forEach((option, position) => {
    let item = list.children[position] as HTMLElement | undefined;
    if (!item) {
      item = element('li', 'later-item');
      item.append(element('span', 'later-time'), element('span', 'later-meta'));
      list.append(item);
    }

    const time = item.querySelector<HTMLElement>('.later-time');
    const meta = item.querySelector<HTMLElement>('.later-meta');
    if (time) setText(time, clock(option.departMinutes, option.departApprox));
    if (meta) setText(meta, `arrives ${clock(option.arriveMinutes, option.arriveApprox)}`);

    for (const tag of item.querySelectorAll('.tag')) tag.remove();
    if (option.dayOffset > 0) item.append(element('span', 'tag tag--day', 'Tomorrow'));
    if (option.byRequest) item.append(element('span', 'tag', 'By request'));
  });

  while (list.children.length > options.length) list.lastElementChild?.remove();
}

export function renderAnswer(
  host: HTMLElement,
  model: AnswerModel,
  context: { nowMinutes: number; departMinutes: number | null },
): void {
  const slots = new Slots(host);

  /* ---- the headline ---- */
  const hero = heroOf(host);
  hero.className = `hero hero--${model.tone}`;
  slots.place(hero);

  const kicker = hero.querySelector<HTMLElement>('.hero-kicker');
  const time = hero.querySelector<HTMLElement>('.hero-time');
  const sub = hero.querySelector<HTMLElement>('.hero-sub');

  if (kicker) setText(kicker, model.kicker);
  if (sub) setText(sub, model.sub);
  if (time) {
    time.classList.toggle('is-long', model.time.length > 10);
    // Replay the little lift whenever the number itself moves.
    if (setText(time, model.time)) {
      time.classList.remove('is-fresh');
      void time.offsetWidth;
      time.classList.add('is-fresh');
    }
  }

  /* ---- when to set off walking ---- */
  if (model.walk && model.walkStopName && context.departMinutes !== null) {
    const { lead, detail } = walkText(
      model.walk,
      model.walkStopName,
      context.departMinutes,
      context.nowMinutes,
    );
    const card = walkCardOf(host);
    card.dataset['state'] = model.walk.state;
    const leadNode = card.querySelector<HTMLElement>('.walk-lead');
    const detailNode = card.querySelector<HTMLElement>('.walk-detail');
    if (leadNode) setText(leadNode, lead);
    if (detailNode) setText(detailNode, detail);
    slots.place(card);
  }

  /* ---- the sentence under the hero ---- */
  if (model.detail) {
    let note = host.querySelector<HTMLElement>(':scope > .walk-detail');
    if (!note) note = element('div', 'card walk-detail');
    setText(note, model.detail);
    slots.place(note);
  }

  /* ---- the trips after this one ---- */
  if (model.later.length > 0) {
    const card = laterCardOf(host);
    const list = card.querySelector<HTMLElement>('.later-list');
    if (list) fillLater(list, model.later);
    slots.place(card);
  }

  slots.trim();
}
