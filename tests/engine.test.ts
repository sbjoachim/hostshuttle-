/**
 * The test plan from section 9 of the design document, run against the real
 * schedule.json. If an edit to that file breaks a published time, these fail.
 */

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  formatTime,
  gapAt,
  nearestStop,
  parseSchedule,
  parseTime,
  ScheduleError,
  serviceTime,
  shuttleAt,
  tripsBetween,
  walkAdvice,
} from '../src/engine';
import type { RawSchedule } from '../src/types';

const raw = JSON.parse(
  readFileSync(new URL('../public/schedule.json', import.meta.url), 'utf8'),
) as RawSchedule;

const schedule = parseSchedule(raw);

/** "2:22 PM" style helper: service-day minutes. */
const at = (time: string): number => parseTime(time);

describe('schedule file', () => {
  it('holds the 23 trips of the March 15, 2026 schedule', () => {
    expect(schedule.trips).toHaveLength(23);
    expect(schedule.trips.filter((trip) => trip.byRequest).map((trip) => trip.id)).toEqual([22, 23]);
    expect(schedule.effectiveLabel).toBe('March 15, 2026');
  });

  it('starts and ends every trip at Deerhurst', () => {
    for (const trip of schedule.trips) {
      expect(trip.events[0]!.stop).toBe('deerhurst');
      expect(trip.events.at(-1)!.stop).toBe('deerhurst');
      expect(trip.events.at(-1)!.type).toBe('arrive');
    }
  });

  it('refuses a file with an unknown stop', () => {
    const broken = structuredClone(raw);
    broken.trips[0]!.events[1]!.stop = 'nowhere';
    expect(() => parseSchedule(broken)).toThrow(ScheduleError);
  });

  it('refuses a file whose times go backwards', () => {
    const broken = structuredClone(raw);
    broken.trips[0]!.events[1]!.time = '05:00';
    expect(() => parseSchedule(broken)).toThrow(ScheduleError);
  });
});

describe('T-01 Walmart to Deerhurst, 2:22 PM', () => {
  const trips = tripsBetween('walmart', 'deerhurst', at('14:22'), schedule);

  it('leaves in 8 minutes at 2:30 PM and arrives 2:50 PM', () => {
    expect(trips[0]).toMatchObject({ departMinutes: at('14:30'), arriveMinutes: at('14:50'), inMinutes: 8 });
    expect(formatTime(trips[0]!.departMinutes)).toBe('2:30 PM');
    expect(formatTime(trips[0]!.arriveMinutes)).toBe('2:50 PM');
  });

  it('offers 6:25 PM as the next one after it', () => {
    expect(formatTime(trips[1]!.departMinutes)).toBe('6:25 PM');
  });
});

describe('T-02 Walmart to Deerhurst, 2:31 PM', () => {
  it('has just missed one, so the next is 6:25 PM', () => {
    const trips = tripsBetween('walmart', 'deerhurst', at('14:31'), schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('6:25 PM');
  });
});

describe('T-03 Deerhurst to Walmart, 3:20 PM', () => {
  it('skips the 4:30 PM trip, which never reaches Walmart', () => {
    const trips = tripsBetween('deerhurst', 'walmart', at('15:20'), schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('6:00 PM');
    expect(formatTime(trips[0]!.arriveMinutes)).toBe('6:25 PM');
    expect(trips.map((trip) => trip.departMinutes)).not.toContain(at('16:30'));
  });
});

describe('T-04 Morguard to Deerhurst, 10:46 AM', () => {
  it('hides the 10:50 AM run, which loops through town for the same arrival', () => {
    const trips = tripsBetween('morguard', 'deerhurst', at('10:46'), schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('11:35 AM');
    expect(formatTime(trips[0]!.arriveMinutes)).toBe('11:45 AM');
    expect(trips.map((trip) => trip.departMinutes)).not.toContain(at('10:50'));
  });
});

describe('T-05 Deerhurst to Morguard, 3:40 PM', () => {
  const now = at('15:40');

  it('reports the gap and when service resumes', () => {
    const gap = gapAt(now, schedule);
    expect(gap).not.toBeNull();
    expect(formatTime(gap!.to)).toBe('4:30 PM');
    expect(shuttleAt(now, schedule).status).toBe('gap');
  });

  it('still shows the 4:30 PM trip underneath', () => {
    const trips = tripsBetween('deerhurst', 'morguard', now, schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('4:30 PM');
    expect(formatTime(trips[0]!.arriveMinutes)).toBe('4:35 PM');
    expect(trips[0]!.inMinutes).toBe(50);
  });
});

describe('T-06 Deerhurst to Winners, 10:01 PM', () => {
  it('gives 11:30 PM, then 12:50 AM by request', () => {
    const trips = tripsBetween('deerhurst', 'winners', at('22:01'), schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('11:30 PM');
    expect(trips[0]!.byRequest).toBe(false);
    expect(formatTime(trips[1]!.departMinutes)).toBe('12:50 AM');
    expect(trips[1]!.byRequest).toBe(true);
  });
});

describe('T-07 Home Hardware to Deerhurst, 11:50 PM', () => {
  const trips = tripsBetween('homehardware', 'deerhurst', at('23:50'), schedule);

  it('offers 1:10 AM by request only', () => {
    expect(formatTime(trips[0]!.departMinutes)).toBe('1:10 AM');
    expect(trips[0]!.byRequest).toBe(true);
    expect(trips[0]!.dayOffset).toBe(0);
  });

  it("then tomorrow's first at 7:15 AM", () => {
    expect(formatTime(trips[1]!.departMinutes)).toBe('7:15 AM');
    expect(trips[1]!.dayOffset).toBe(1);
  });
});

describe('T-08 FreshCo to Deerhurst, 8:46 PM', () => {
  it('has nothing left today, so shows tomorrow 7:25 AM', () => {
    const trips = tripsBetween('freshco', 'deerhurst', at('20:46'), schedule);
    expect(trips[0]!.dayOffset).toBe(1);
    expect(formatTime(trips[0]!.departMinutes)).toBe('7:25 AM');
  });
});

describe('T-09 Deerhurst to Morguard, 1:00 AM', () => {
  it('counts 1:00 AM as the previous service day', () => {
    // 1:00 AM on March 17 belongs to March 16's service day: 05:00 UTC in EDT.
    const result = serviceTime(new Date('2026-03-17T05:00:00Z'), schedule);
    expect(result.date).toBe('2026-03-16');
    expect(result.minutes).toBe(at('25:00'));
  });

  it('offers the 1:40 AM run by request', () => {
    const trips = tripsBetween('deerhurst', 'morguard', at('25:00'), schedule);
    expect(formatTime(trips[0]!.departMinutes)).toBe('1:40 AM');
    expect(trips[0]!.byRequest).toBe(true);
  });
});

describe('T-10 and T-11 walking, 230 m from Walmart', () => {
  const depart = at('14:30');

  it('T-10 at 2:22 PM: 4 minute walk, leave by 2:24 PM', () => {
    const advice = walkAdvice(230, depart, at('14:22'));
    expect(advice.walkMinutes).toBe(4);
    expect(formatTime(advice.leaveByMinutes)).toBe('2:24 PM');
    expect(advice.state).toBe('leaveBy');
  });

  it('says leave now once the leave-by time has passed', () => {
    expect(walkAdvice(230, depart, at('14:24')).state).toBe('leaveNow');
    expect(walkAdvice(230, depart, at('14:26')).state).toBe('leaveNow');
  });

  it("T-11 at 2:27 PM: you'll probably miss this one", () => {
    expect(walkAdvice(230, depart, at('14:27')).state).toBe('miss');
  });

  it('drops walking advice beyond 2 km (FR-06)', () => {
    expect(walkAdvice(2400, depart, at('14:00')).state).toBe('tooFar');
  });
});

describe('T-12 location refused', () => {
  it('gives the same answer for a hand-picked stop', () => {
    const picked = tripsBetween('walmart', 'deerhurst', at('14:22'), schedule);
    expect(picked[0]!.departMinutes).toBe(at('14:30'));
  });
});

describe('T-13 phone set to Vancouver time', () => {
  it('reads the clock in Huntsville time whatever the phone says', () => {
    // 2:22 PM in Huntsville on March 16, 2026 (EDT) is 18:22 UTC.
    const result = serviceTime(new Date('2026-03-16T18:22:00Z'), schedule);
    expect(result.date).toBe('2026-03-16');
    expect(result.minutes).toBe(at('14:22'));

    const trips = tripsBetween('walmart', 'deerhurst', result.minutes, schedule);
    expect(trips[0]!.inMinutes).toBe(8);
  });

  it('handles a winter date too', () => {
    // 2:22 PM EST is 19:22 UTC.
    const result = serviceTime(new Date('2026-01-15T19:22:00Z'), schedule);
    expect(result.minutes).toBe(at('14:22'));
  });
});

describe('FR-07 expected position', () => {
  it('is 40% from Walmart to FreshCo at 2:32 PM', () => {
    const position = shuttleAt(at('14:32'), schedule);
    expect(position.status).toBe('running');
    expect(position.fromStop).toBe('walmart');
    expect(position.toStop).toBe('freshco');
    expect(position.progress).toBeCloseTo(0.4, 5);
  });

  it('waits at Deerhurst between trips', () => {
    // 7:55 AM: trip 2 has arrived, trip 3 has not left. A 10 minute wait.
    const position = shuttleAt(at('07:55'), schedule);
    expect(position.status).toBe('waiting');
    expect(position.fromStop).toBe('deerhurst');
  });

  it('is out of service overnight and in the early morning', () => {
    expect(shuttleAt(at('03:00'), schedule).status).toBe('gap');
    expect(shuttleAt(at('05:00'), schedule).status).toBe('gap');
    expect(gapAt(at('05:00'), schedule)!.reason).toBe('Overnight');
  });
});

describe('FR-11 approximate times', () => {
  it('marks Woodland and Hwy 60 as approximate when they share a printed time', () => {
    const trips = tripsBetween('deerhurst', 'woodland', at('07:00'), schedule);
    const first = trips[0]!;
    expect(formatTime(first.arriveMinutes)).toBe('7:35 AM');
    expect(first.arriveApprox).toBe(true);
  });

  it('leaves a separately timed stop exact', () => {
    const trips = tripsBetween('deerhurst', 'hwy60', at('06:00'), schedule);
    expect(formatTime(trips[0]!.arriveMinutes)).toBe('6:40 AM');
    expect(trips[0]!.arriveApprox).toBe(false);
  });
});

describe('nearest stop', () => {
  it('picks the stop you are standing at', () => {
    const result = nearestStop(45.344, -79.2302, schedule);
    expect(result.id).toBe('walmart');
    expect(result.distanceM).toBeLessThan(50);
  });

  it('tells Winners and Metro apart in the same plaza', () => {
    expect(nearestStop(45.334, -79.2078, schedule).id).toBe('metro');
    expect(nearestStop(45.3353, -79.207, schedule).id).toBe('winners');
  });
});

describe('same stop both ends', () => {
  it('offers nothing, so the screen can ask for another destination', () => {
    expect(tripsBetween('walmart', 'walmart', at('14:00'), schedule)).toEqual([]);
  });
});
