/**
 * Leaflet wrapper. The map is the least important thing on the screen: if any
 * of this fails the countdown and the trip list carry on without it (NFR-07).
 */

import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

import type { Schedule, ShuttlePosition, StopId } from './types';

const DEFAULT_TILES = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const DEFAULT_ATTRIBUTION = '&copy; OpenStreetMap contributors';

export interface MapUpdate {
  position: ShuttlePosition;
  from: StopId;
  to: StopId;
  rider: { lat: number; lng: number } | null;
}

export class RouteMap {
  private readonly map: L.Map;
  private readonly schedule: Schedule;
  private readonly stopLayer = L.layerGroup();
  private readonly liveLayer = L.layerGroup();
  private riderMarker: L.Marker | null = null;

  constructor(container: HTMLElement, schedule: Schedule) {
    this.schedule = schedule;

    this.map = L.map(container, {
      zoomControl: true,
      // Let the page scroll past the map on a phone.
      scrollWheelZoom: false,
      attributionControl: true,
    });

    const tiles = schedule.map?.tileUrl ?? DEFAULT_TILES;
    const attribution = schedule.map?.attribution ?? DEFAULT_ATTRIBUTION;
    L.tileLayer(tiles, { attribution, maxZoom: 19 }).addTo(this.map);

    this.stopLayer.addTo(this.map);
    this.liveLayer.addTo(this.map);

    // Privacy: open on the whole route, never zoomed to the rider (NFR-04).
    const points = Object.values(schedule.stops).map((stop) => L.latLng(stop.lat, stop.lng));
    if (points.length > 0) {
      this.map.fitBounds(L.latLngBounds(points), { padding: [28, 28] });
    } else {
      this.map.setView([45.3473, -79.1321], 12);
    }
  }

  update({ position, from, to, rider }: MapUpdate): void {
    this.drawStops(from, to);
    this.drawShuttle(position);
    this.drawRider(rider);
  }

  destroy(): void {
    this.map.remove();
  }

  private drawStops(from: StopId, to: StopId): void {
    this.stopLayer.clearLayers();

    for (const [id, stop] of Object.entries(this.schedule.stops)) {
      const active = id === from || id === to;
      const marker = L.marker([stop.lat, stop.lng], {
        icon: L.divIcon({
          className: '',
          html: `<div class="stop-dot${active ? ' stop-dot--active' : ''}"></div>`,
          iconSize: active ? [14, 14] : [11, 11],
          iconAnchor: active ? [7, 7] : [5.5, 5.5],
        }),
        keyboard: false,
        alt: stop.name,
      });
      marker.bindTooltip(stop.name, { direction: 'top', offset: [0, -8] });
      marker.addTo(this.stopLayer);
    }
  }

  private drawShuttle(position: ShuttlePosition): void {
    this.liveLayer.clearLayers();

    // The leg the shuttle is on, so the marker is read as travelling, not parked.
    if (position.status === 'running' && position.fromStop && position.toStop) {
      const a = this.schedule.stops[position.fromStop];
      const b = this.schedule.stops[position.toStop];
      if (a && b) {
        L.polyline(
          [
            [a.lat, a.lng],
            [b.lat, b.lng],
          ],
          { color: '#0d6b52', weight: 4, opacity: 0.65 },
        ).addTo(this.liveLayer);
      }
    }

    const stale = position.status !== 'running';
    const label =
      position.status === 'gap'
        ? 'Out of service'
        : position.status === 'waiting'
          ? 'Waiting at Deerhurst'
          : 'Expected position';

    L.marker([position.lat, position.lng], {
      icon: L.divIcon({
        className: '',
        html: `<div class="shuttle-pin${stale ? ' is-stale' : ''}"></div>`,
        iconSize: [30, 20],
        iconAnchor: [15, 10],
      }),
      keyboard: false,
      alt: label,
      zIndexOffset: 500,
    })
      .bindTooltip(label, { direction: 'top', offset: [0, -12] })
      .addTo(this.liveLayer);
  }

  private drawRider(rider: { lat: number; lng: number } | null): void {
    if (!rider) {
      this.riderMarker?.remove();
      this.riderMarker = null;
      return;
    }

    const icon = L.divIcon({
      className: '',
      html: '<div class="rider-dot"></div>',
      iconSize: [15, 15],
      iconAnchor: [7.5, 7.5],
    });

    if (this.riderMarker) {
      this.riderMarker.setLatLng([rider.lat, rider.lng]);
    } else {
      this.riderMarker = L.marker([rider.lat, rider.lng], { icon, keyboard: false, alt: 'You' })
        .bindTooltip('You', { direction: 'top', offset: [0, -10] })
        .addTo(this.map);
    }
  }
}
