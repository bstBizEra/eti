import { createElement, type ReactNode } from 'react';
import { MapPinOff } from 'lucide-react';
import { t } from '../i18n';
import type { Position } from './hospitalList';

// Map boundary for the hospital finder (ADR-029). The map provider is not chosen yet
// (self-hosted MapLibre is only a recommendation), so screens talk to this interface and
// the list stays the complete experience. A real provider must not load third-party tiles
// or scripts without an accepted ADR, and must render the same markers the list shows.

export type MapMarker = {
  id: string;
  label: string;
  latitude: number;
  longitude: number;
  emergency24h: boolean;
};

export type MapViewProps = {
  /** Accessible name of the map region. */
  label: string;
  markers: MapMarker[];
  /** The traveller's position, only after they asked for "near me". */
  position: Position | null;
  /** Replaces the default "use the list below" note, for screens that are not the finder. */
  note?: string;
};

export interface MapProvider {
  /** Stable id for diagnostics, e.g. "none" or "maplibre-self-hosted". */
  readonly id: string;
  /** False when no map can be shown: screens then rely on the list alone. */
  readonly available: boolean;
  render(props: MapViewProps): ReactNode;
}

/** The provider until one is chosen: no tiles, no network, just a plain note. */
export const NoMapProvider: MapProvider = {
  id: 'none',
  available: false,
  // Plain createElement keeps this boundary free of JSX tooling (unit-tested under tsx).
  render: ({ label, note }) =>
    createElement(
      'section',
      { className: 'map-unavailable', 'aria-label': label },
      createElement(MapPinOff, { size: 18, 'aria-hidden': true }),
      createElement(
        'p',
        null,
        note ?? t('Map view is not available yet. Use the list below; it shows every facility.'),
      ),
    ),
};

export const mapProvider: MapProvider = NoMapProvider;
