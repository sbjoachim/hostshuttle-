// @vitest-environment jsdom
/**
 * Boots the real page in a DOM with the real schedule file, at a fixed moment,
 * and reads what a host would see. Catches wiring that the pure tests cannot.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// jsdom serves import.meta.url over http, so read from the project root instead.
const root = process.cwd();
const html = readFileSync(resolve(root, 'index.html'), 'utf8');
const scheduleJson = readFileSync(resolve(root, 'public/schedule.json'), 'utf8');

/** 2:22 PM on Monday March 16, 2026 in Huntsville (EDT). */
const NOW = new Date('2026-03-16T18:22:00Z');

function mountPage(): void {
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';
  document.body.innerHTML = body.replace(/<script[\s\S]*?<\/script>/g, '');
}

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mountPage();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(scheduleJson, { status: 200 })),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

async function boot(): Promise<void> {
  await import('../src/main');
  // Let the schedule fetch settle.
  await vi.waitFor(() => {
    if (document.querySelector('.hero--loading')) throw new Error('still loading');
  });
}

describe('the page as a host sees it', () => {
  it('shows the effective date (FR-16)', async () => {
    await boot();
    expect(document.getElementById('effective')!.textContent).toBe(
      'Schedule effective March 15, 2026',
    );
  });

  it('keeps the "not live" label on screen (FR-08)', async () => {
    await boot();
    const label = document.getElementById('not-live')!;
    expect(label.textContent).toBe('Based on schedule, not live');
    expect(label.hidden).toBe(false);
  });

  it('opens at Deerhurst to Morguard and counts down (FR-03)', async () => {
    await boot();
    expect((document.getElementById('from') as HTMLSelectElement).value).toBe('deerhurst');
    expect((document.getElementById('to') as HTMLSelectElement).value).toBe('morguard');
    expect(document.querySelector('.hero-kicker')!.textContent).toBe('Shuttle leaves in');
  });

  it('lists every stop in both pickers (FR-02)', async () => {
    await boot();
    const from = document.getElementById('from') as HTMLSelectElement;
    expect(from.options.length).toBe(10);
    expect([...from.options].map((option) => option.value)).toContain('walmart');
  });

  it('answers Walmart to Deerhurst once the rider picks the stop (T-01)', async () => {
    await boot();
    const from = document.getElementById('from') as HTMLSelectElement;
    const to = document.getElementById('to') as HTMLSelectElement;
    from.value = 'walmart';
    from.dispatchEvent(new Event('change'));
    to.value = 'deerhurst';
    to.dispatchEvent(new Event('change'));

    expect(document.querySelector('.hero-time')!.textContent).toBe('8 min');
    expect(document.querySelector('.hero-sub')!.textContent).toBe('2:30 PM, arrives 2:50 PM');
    expect(document.querySelector('.later-time')!.textContent).toBe('6:25 PM');
  });

  it('never asks for a location on load (FR-01)', async () => {
    const getCurrentPosition = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    await boot();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it('finds the nearest stop when the rider taps the button (FR-01, FR-06)', async () => {
    const getCurrentPosition = vi.fn((ok: PositionCallback) => {
      ok({
        coords: { latitude: 45.3459, longitude: -79.2302, accuracy: 20 },
        timestamp: Date.now(),
      } as GeolocationPosition);
    });
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });

    await boot();
    (document.getElementById('locate') as HTMLButtonElement).click();

    expect((document.getElementById('from') as HTMLSelectElement).value).toBe('walmart');
    expect(document.getElementById('from-note')!.textContent).toMatch(/Nearest stop/);
    // 211 m from the Walmart pin: a 4 minute walk plus the 2 minute margin.
    expect(document.querySelector('.walk-lead')!.textContent).toBe('Leave by 2:24 PM.');
  });

  it('falls back to a stop list when location is refused (T-12)', async () => {
    const getCurrentPosition = vi.fn((_ok: PositionCallback, fail?: PositionErrorCallback) => {
      fail?.({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
    });
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });

    await boot();
    (document.getElementById('locate') as HTMLButtonElement).click();

    expect(document.getElementById('from-note')!.textContent).toMatch(/Choose your stop/);
    expect(document.querySelector('.hero-time')).not.toBeNull();
  });

  it('remembers the last stops on this phone (FR-15)', async () => {
    await boot();
    const from = document.getElementById('from') as HTMLSelectElement;
    from.value = 'freshco';
    from.dispatchEvent(new Event('change'));

    // The destination is left alone unless it clashes with the new start.
    expect(JSON.parse(window.localStorage.getItem('shuttle.choice.v1')!)).toEqual({
      from: 'freshco',
      to: 'morguard',
    });
  });

  it('keeps working when the schedule cannot be fetched but was saved (NFR-07)', async () => {
    await boot();
    vi.resetModules();
    mountPage();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );

    await boot();
    expect(document.getElementById('footer-effective')!.textContent).toMatch(/Saved copy/);
    expect(document.querySelector('.hero-kicker')!.textContent).toBe('Shuttle leaves in');
  });

  it('says to use the printed schedule when nothing can be read at all', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline');
      }),
    );
    await import('../src/main');
    await vi.waitFor(() => {
      if (!document.querySelector('.hero-time')?.textContent?.includes('printed')) {
        throw new Error('not yet');
      }
    });
    expect(document.querySelector('.hero-time')!.textContent).toBe('Use your printed schedule');
  });
});

describe('screen reader announcements (NFR-03)', () => {
  it('states the answer as text, and repeats it only when it changes', async () => {
    await boot();
    const live = document.getElementById('live')!;
    expect(live.textContent).toMatch(/Shuttle leaves in/);

    const first = live.textContent;
    vi.advanceTimersByTime(10_000);
    expect(live.textContent).toBe(first);

    // A minute on, the countdown has moved, so it is worth saying again.
    vi.setSystemTime(new Date(NOW.getTime() + 120_000));
    vi.advanceTimersByTime(10_000);
    expect(live.textContent).not.toBe(first);
  });
});
