import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import type { CaseDetail } from '../shared/contracts';
import { date } from './lib';
import { Badge, PageHeading } from './components';

export function TripOverview({ detail: trip }: { detail: CaseDetail }) {
  if (trip.kind !== 'group') return null;
  const insuranceAction =
    trip.status === 'DRAFT'
      ? 'Continue the insurance draft'
      : trip.status === 'READY_FOR_QUOTE'
        ? 'Review the quote and payment step'
        : 'Review the insurance status and next step';
  const tourAction = !trip.tour
    ? 'Prepare a TeleTour submission'
    : ['RETURNED', 'REJECTED'].includes(trip.tour.status)
      ? 'Review the decision and prepare a new version'
      : 'Track the separate TeleTour review';
  return (
    <>
      <a className="back-link" href="#applications">
        <ArrowLeft size={17} /> All trips
      </a>
      <PageHeading
        eyebrow={`${trip.reference} · GROUP TRIP`}
        title={trip.destination}
        subtitle={`${date(trip.startDate)} – ${date(trip.endDate)} · ${trip.travellerCount} travellers on one shared roster`}
      />
      <div className="notice" role="status">
        Insurance and TeleTour have separate submissions and decisions. This local demonstration
        creates no coverage or official permit.
      </div>
      <div className="trip-workflows">
        <section className="panel" role="region" aria-label="Insurance workflow">
          <div className="section-title">
            <h2>Insurance</h2>
            <Badge value={trip.status} />
          </div>
          <p>{insuranceAction}.</p>
          <a className="button secondary" href={`#case/${trip.id}`}>
            Open insurance <ArrowUpRight size={16} />
          </a>
        </section>
        <section className="panel" role="region" aria-label="TeleTour workflow">
          <div className="section-title">
            <h2>TeleTour</h2>
            <Badge value={trip.tour?.status ?? 'NOT_SUBMITTED'} />
          </div>
          <p>{tourAction}.</p>
          <a className="button secondary" href={`#tour/${trip.id}`}>
            Open TeleTour <ArrowUpRight size={16} />
          </a>
        </section>
      </div>
    </>
  );
}
