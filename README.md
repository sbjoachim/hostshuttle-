# Host Shuttle Tracker

A phone-friendly page that tells Deerhurst hosts how long until the shuttle reaches their stop,
whether they can walk there in time, and when the next one comes.

Version 1 follows the printed Host Shuttle Schedule and assumes the driver is on time.
**It does not track the vehicle.** Every screen says so.

Design document and the schedule it was built from are in `docs/`.

---

## Running it

```bash
npm install
npm run dev        # http://localhost:5173, and the same on your LAN address
npm run dev:https  # the same over HTTPS, for testing GPS on a real phone
npm test           # the test plan from section 9 of the design document
npm run build      # static files in dist/
npm run preview    # serve dist/ exactly as the web host will
```

Node 20 or newer.

## Opening it on a phone

The dev server binds every interface, so it prints a `Network:` address along with the local
one. Put that address into the phone's browser while both are on the same Wi-Fi.

**Use `dev:https` if you want to test "Use my location".** Browsers refuse the Geolocation API
on plain HTTP anywhere except `localhost`, so over a LAN address the button fails and everything
else works. The certificate `dev:https` makes is self-signed, so the phone objects once:

- iPhone: *Show Details* then *visit this website*
- Android: *Advanced* then *Proceed*

Two things can stop the phone reaching the laptop at all:

1. **Windows Firewall.** Inbound traffic on port 5173 is blocked by default. Allow it, limited to
   the local network, from an **administrator** PowerShell:

   ```powershell
   New-NetFirewallRule -DisplayName 'Vite dev 5173' `
     -Direction Inbound -Protocol TCP -LocalPort 5173 `
     -Action Allow -Profile Any -RemoteAddress LocalSubnet
   ```

   Take it away again with `Remove-NetFirewallRule -DisplayName 'Vite dev 5173'`.

2. **Client isolation.** Guest, hotel and resort networks commonly stop devices talking to each
   other, and no firewall rule gets round that. Put the laptop on the phone's hotspot instead,
   or deploy to the VPS and use the real address. An iPhone Personal Hotspot
   (addresses in `172.20.10.x`) does not isolate clients, so it works well for this.

**Type the address with `https://` in front.** In `dev:https` mode the server speaks TLS only,
so a bare `172.20.10.2:5173` sends the phone to plain HTTP and it fails to connect.

The dev server is for looking at the page, not for sharing. While the firewall rule is in place
anyone on the same Wi-Fi who finds port 5173 can open it. Remove the rule when you are done.

## What is where

| Path | What it does |
| --- | --- |
| `public/schedule.json` | **Every time, stop and gap.** The only file you edit to change the schedule. |
| `src/engine.ts` | Schedule rules and sums. Pure functions, no screen code. |
| `src/ui.ts` | Turns an engine answer into the words on the screen. |
| `src/main.ts` | Screen updates, GPS, the ticking clock. |
| `src/map.ts` | Leaflet. Wrapped so a map failure never takes the countdown with it. |
| `public/sw.js` | Offline support after the first visit. |
| `tests/` | T-01 to T-15 plus the three screens from section 5.1. |
| `scripts/make-icons.mjs` | Redraws the PNG icons from the SVG. Only needed if the icon changes. |

The build is TypeScript compiled to one static bundle. There is no server, no database and no
login: every calculation happens on the rider's phone, and `schedule.json` is fetched at runtime
rather than compiled in, so a schedule change needs no rebuild (NFR-09).

## Changing the schedule

1. Edit `public/schedule.json`.
   - Times are `"HH:MM"` and run **past 24** for the small hours: 1:40 AM is `"25:40"`.
     The service day starts at 04:00, so anything before that belongs to the day before.
   - A stop that shares a printed time with another (`Morguard / Hwy 60 / Woodland`) gets the
     same time, and the ones with no separate printed time get `"approx": true`.
   - Every trip must start and end at `deerhurst`, and the last event must be an `arrive`.
   - Update `effective` and `effectiveLabel` so riders can see which schedule they are reading.
2. Run `npm test`. The published times in the test plan are checked against this file, so a typo
   that moves a real departure will fail the build rather than mislead someone at a bus stop.
3. Run `npm run build` and upload `dist/`.

`notice` puts a short message at the top of the page (a holiday change, say). Leave it `""` for
nothing. `byRequestNote` is the line shown on late-night runs; it deliberately does not contain
the shuttle's phone number.

## Deploying to the VPS

Build, then copy `dist/` to the server:

```bash
npm run build
rsync -av --delete dist/ user@your-vps:/var/www/shuttle/
```

Nginx, with a free Let's Encrypt certificate:

```nginx
server {
    listen 443 ssl http2;
    server_name shuttle.example.com;

    root /var/www/shuttle;
    index index.html;

    add_header Content-Security-Policy "default-src 'self'; img-src 'self' data: https://*.tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" always;
    add_header Referrer-Policy "no-referrer" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Robots-Tag "noindex, nofollow" always;

    # Hashed filenames, so they can be cached hard.
    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }

    # These three must not go stale.
    location = /schedule.json { add_header Cache-Control "no-cache"; }
    location = /sw.js         { add_header Cache-Control "no-cache"; }
    location = /index.html    { add_header Cache-Control "no-cache"; }

    location / { try_files $uri $uri/ /index.html; }
}
```

Geolocation needs HTTPS, so the certificate is not optional.

**To undo a release**, keep the previous `dist/` beside the live one and point the root back at it.

## Before the link goes out

Open items from section 10 of the design document that are not settled in code:

1. Is the March 15, 2026 schedule still current, and the same at weekends and on holidays?
   The build assumes yes, every day.
2. Has the resort agreed to a page built from its host schedule? Until it has, keep the link
   private. There is no resort branding or logo anywhere in this page.
3. Are the stop pins right? Those in `public/schedule.json` came from a map lookup and
   **all need checking on site**, especially Woodland Dr, Deerhurst and Home Hardware. A wrong
   pin means a wrong nearest stop and a wrong walking time. Stand at each stop, tap
   **Use my location**, and confirm it names the stop you are standing at.

## What it deliberately does not do

No live vehicle tracking, driver page, alerts, seat counts, ride requests, accounts or admin
screen. No accounts, cookies or analytics; the rider's coordinates stay in the browser and are
never sent anywhere. Loading map images does tell OpenStreetMap the phone's address and which
area is on screen, so the map opens on the whole route and never zooms to the rider by itself.
