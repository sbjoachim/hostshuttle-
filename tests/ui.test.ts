/**
 * The three screens sketched in section 5.1, built from the real schedule.
 * These check wording, not pixels.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { gapAt, parseSchedule, parseTime, tripsBetween, walkAdvice } from '../src/engine';
import type { RawSchedule, StopId } from '../src/types';
import { buildAnswer, formatCountdown, formatDistance, walkText } from '../src/ui';

const schedule = parseSchedule(
  JSON.parse(readFileSync(new URL('../public/schedule.json', import.meta.url), 'utf8')) as RawSchedule,
);

function answerAt(from: StopId, to: StopId, time: string, distanceM?: number) {
  const nowMinutes = parseTime(time);
  const trips = tripsBetween(from, to, nowMinutes, schedule);
  const first = trips[0];
  const walk =
    distanceM !== undefined && first
      ? walkAdvice(distanceM, first.departMinutes + first.dayOffset * 1440, nowMinutes)
      : undefined;

  return buildAnswer({
    schedule,
    from,
    to,
    nowMinutes,
    trips,
    gap: gapAt(nowMinutes, schedule),
    ...(walk ? { walk, walkStopName: schedule.stops[from]!.name } : {}),
  });
}

describe('screen A, normal, Walmart at 2:22 PM', () => {
  const model = answerAt('walmart', 'deerhurst', '14:22', 230);

  it('leads with the countdown', () => {
    expect(model.tone).toBe('normal');
    expect(model.kicker).toBe('Shuttle leaves in');
    expect(model.time).toBe('8 min');
    expect(model.sub).toBe('2:30 PM, arrives 2:50 PM');
  });

  it('tells the rider when to set off', () => {
    const text = walkText(model.walk!, 'Walmart Plaza', parseTime('14:30'), parseTime('14:22'));
    expect(text.lead).toBe('Leave by 2:24 PM.');
    expect(text.detail).toBe('4 min walk to Walmart Plaza.');
  });

  it('lists the trips after it', () => {
    expect(model.later[0]!.departMinutes).toBe(parseTime('18:25'));
  });
});

describe('screen B, service gap, Deerhurst at 3:40 PM', () => {
  const model = answerAt('deerhurst', 'morguard', '15:40');

  it('leads with when service resumes', () => {
    expect(model.tone).toBe('gap');
    expect(model.kicker).toBe('No shuttle until');
    expect(model.time).toBe('4:30 PM');
    expect(model.sub).toBe('in 50 min');
  });

  it('spells out the next trip underneath', () => {
    expect(model.detail).toBe(
      'Next trip leaves Deerhurst at 4:30 PM and reaches Morguard at 4:35 PM.',
    );
  });
});

describe('screen C, late night, Deerhurst at 12:55 AM', () => {
  const model = answerAt('deerhurst', 'morguard', '24:55');

  it('never shows a by-request run as a plain countdown', () => {
    expect(model.tone).toBe('request');
    expect(model.kicker).toBe('By request only');
    expect(model.time).toBe('1:40 AM');
    expect(model.sub).toBe('in 45 min, if requested');
  });

  it('says how to ask for it without printing the number', () => {
    expect(model.detail).toBe('Text the shuttle number on your printed schedule to ask for this run.');
    expect(model.detail).not.toMatch(/\d{3}-\d{3}-\d{4}/);
  });

  it('offers the first trip of the morning after it', () => {
    expect(model.later[0]!.dayOffset).toBe(1);
    expect(model.later[0]!.departMinutes).toBe(parseTime('06:35'));
  });
});

describe('FR-12, nothing left today', () => {
  it("heads the screen with tomorrow's first trip", () => {
    const model = answerAt('freshco', 'deerhurst', '20:46');
    expect(model.kicker).toBe('Next trip tomorrow');
    expect(model.time).toBe('7:25 AM');
  });
});

describe('FR-11, approximate times', () => {
  it('reads "about" when the printed schedule gives no separate time', () => {
    const model = answerAt('deerhurst', 'woodland', '07:00');
    expect(model.sub).toContain('about 7:35 AM');
  });
});

describe('same stop at both ends', () => {
  it('asks for a different destination', () => {
    const model = answerAt('walmart', 'walmart', '14:22');
    expect(model.time).toBe('Choose a different destination');
  });
});

describe('wording helpers', () => {
  it('counts down in plain words', () => {
    expect(formatCountdown(0)).toBe('Now');
    expect(formatCountdown(1)).toBe('1 min');
    expect(formatCountdown(59)).toBe('59 min');
    expect(formatCountdown(60)).toBe('1 h');
    expect(formatCountdown(85)).toBe('1 h 25 min');
  });

  it('rounds distances the way a person would say them', () => {
    expect(formatDistance(230)).toBe('230 m');
    expect(formatDistance(2412)).toBe('2.4 km');
  });

  it('switches to a clock time once a countdown stops being useful', () => {
    const model = answerAt('walmart', 'deerhurst', '14:31');
    expect(model.time).toBe('6:25 PM');
    expect(model.sub).toMatch(/^in 3 h 54 min/);
  });
});
