import { useEffect, useState, type ReactNode } from 'react';
import { QrReference } from '../components';
import QRCode from 'qrcode';
import { ArrowLeft, FileDown } from 'lucide-react';
import type { CaseDetail, Traveller } from '../../shared/contracts';
import { groupReceipt, individualReceipt, type GroupCertificate } from '../../shared/groupCheckout';
import { travelDays } from '../../shared/products';
import { pointLabel } from '../../shared/checkpointNames';
import { useCatalog } from '../catalog';
import type { PublicContacts } from '../../shared/settings';
import { insurerNames, useInsurers } from '../insurers';
import { api, date, dateTime, money, type Me } from '../lib';
import { laoText, loadLao, t } from '../i18n';
import './epolicy.css';

/**
 * Demonstration ePolicy of a paid group (ADR-056) or individual trip in the bilingual Lao/English layout of
 * the 20260325 travel insurance policy schedule template. With an index it is one
 * traveller's schedule (one A4 page); without, the whole group's schedule with every insured
 * traveller listed. "Download PDF" opens the browser's print dialog with the policy number
 * as the file name, so the PDF keeps real, searchable Lao text. Every page carries the
 * demonstration watermark: it is not an insurance policy and gives no cover (ADR-011).
 */
export function EPolicy({ me, caseId, index }: { me: Me; caseId: string; index: number | null }) {
  const [detail, setDetail] = useState<CaseDetail | null>(null);
  const [error, setError] = useState('');
  const [qr, setQr] = useState('');
  // Hotline and support contacts from Admin Settings (ADR-060); nothing is printed until an
  // operations admin publishes them.
  const [contacts, setContacts] = useState<PublicContacts | null>(null);
  useEffect(() => {
    let active = true;
    api<PublicContacts>('/settings/contacts', me)
      .then((c) => active && setContacts(c))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [me]);
  // The schedule is bilingual whatever the page language, so the Lao text is always loaded.
  const [, setLaoLoaded] = useState(false);
  useEffect(() => {
    let active = true;
    loadLao().then(
      () => active && setLaoLoaded(true),
      () => undefined,
    );
    api<CaseDetail>(`/cases/${caseId}`, me)
      .then((d) => active && setDetail(d))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [caseId, me]);
  const insurers = useInsurers();
  const products = useCatalog();
  const individual = detail?.kind === 'individual';
  const receipt = detail
    ? (individual ? individualReceipt : groupReceipt)(detail, insurerNames(insurers))
    : null;
  const certs: GroupCertificate[] =
    receipt?.certificates.filter((c) => index === null || c.index === index) ?? [];
  const cert = index === null ? null : (certs[0] ?? null);
  const number = index === null ? receipt?.reference : cert?.number;
  useEffect(() => {
    if (!cert) return;
    let active = true;
    void QRCode.toDataURL(`${location.origin}/#verify/${cert.token}`, {
      width: 220,
      margin: 1,
    }).then((url) => active && setQr(url));
    return () => {
      active = false;
    };
  }, [cert]);
  useEffect(() => {
    if (!number || !certs.length) return;
    // The browser offers the document title as the PDF file name.
    const before = document.title;
    document.title = `ePolicy-${number}`;
    return () => {
      document.title = before;
    };
  }, [number, certs.length]);

  if (error)
    return (
      <div className="panel" role="alert">
        {error}
      </div>
    );
  if (!detail)
    return (
      <div className="panel loading" role="status">
        {t('Loading ePolicy…')}
      </div>
    );
  if (!receipt || !number || !certs.length)
    return (
      <div className="panel" role="alert">
        {t('No ePolicy is available for this traveller yet.')}
      </div>
    );
  const p = detail.payload;
  const product = products.find((x) => x.name === receipt.productName);
  const days = travelDays(p.startDate, p.endDate);
  // An individual buys directly: no travel agent stands on the document.
  const operator = individual
    ? '—'
    : (me.memberships.find((m) => m.id === me.tenantId)?.name ?? '—');
  const border = p.entryBorder
    ? `${p.entryBorder.lo} / ${pointLabel(p.entryPoint, p.entryBorder)}`
    : (p.entryPoint ?? '—');
  const insuredCount = certs.length;
  const totalMinor = index === null ? receipt.totalMinor : receipt.perPersonMinor;
  const issued = receipt.paidAt ? new Date(receipt.paidAt) : null;
  const rows = certs
    .map((c) => ({ c, traveller: p.travellers[c.index] }))
    .filter((r): r is { c: GroupCertificate; traveller: Traveller } => !!r.traveller);

  return (
    <div className="epolicy-page">
      <div className="epolicy-tools no-print">
        <a
          href={individual ? `#case/${caseId}` : `#group-insurance/${caseId}`}
          className="back-link"
        >
          <ArrowLeft size={17} />
          {individual ? t('Back to trip') : t('Back to certificates')}
        </a>
        <button type="button" className="button primary" onClick={() => print()}>
          <FileDown size={16} /> {t('Download PDF')}
        </button>
        <p className="fineprint">
          {t('Choose "Save as PDF" in the print dialog. The file name is the policy number.')}
        </p>
      </div>
      <article className="epolicy-sheet" lang="en" aria-label={`${t('ePolicy')} ${number}`}>
        {/* Decorative: drawn by CSS from data attributes, so it adds no low-contrast text. */}
        <div
          className="epolicy-watermark"
          aria-hidden="true"
          data-text="DEMONSTRATION · NOT VALID COVER"
          data-lo={laoText('DEMONSTRATION · NOT VALID COVER') ?? ''}
        />
        <p className="ep-warning">
          <span lang="lo">{lo('DEMONSTRATION · NOT VALID COVER')}</span>
          <span>DEMONSTRATION · NOT VALID COVER</span>
        </p>
        <header className="ep-masthead">
          <div className="ep-brand">
            <span lang="lo">{lo('eTravel Insurance')}</span>
            <small>eTravel Insurance · demonstration</small>
          </div>
          <div className="ep-marks">
            <img src="/brand/moct.png" alt="Ministry of Culture and Tourism" />
            <img src="/brand/laos.png" alt="Laos tourism" />
            <img src="/brand/mops.png" alt="Ministry of Public Security" />
          </div>
          <div className="ep-heading">
            <div className="ep-version">Version {product?.termsVersion ?? '—'}</div>
            <div className="ep-title-lo" lang="lo">
              {lo('Travel insurance policy schedule')}
            </div>
            <div className="ep-title-en">TRAVEL INSURANCE POLICY SCHEDULE</div>
          </div>
        </header>

        <Section en="Policy Information">
          <table className="ep-policy">
            <thead>
              <tr>
                <Th en="Policy Number" />
                <Th en="Type of Cover" />
                <Th en="Package" />
                <Th en="Travel Agent Name" />
                <Th en="Border Access" />
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{number}</td>
                <td>
                  <span lang="lo">{lo(individual ? 'Individual' : 'Group')}</span> /{' '}
                  {individual ? 'Individual' : 'Group'}
                </td>
                <td>{receipt.productName}</td>
                <td>{operator}</td>
                <td>{border}</td>
              </tr>
            </tbody>
          </table>
        </Section>

        <Section en="Insured List">
          <table className="ep-insured">
            <thead>
              <tr>
                <Th en="No." />
                <Th en="Insured Name" />
                <Th en="Gender" />
                <Th en="Passport No." />
                <Th en="Date of Birth" />
                <Th en="Nationality" />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ c, traveller }) => (
                <tr key={c.token}>
                  <td>{c.index + 1}</td>
                  <td>{traveller.name}</td>
                  <td>
                    {traveller.gender ? (
                      <>
                        <span lang="lo">{lo(genderWord[traveller.gender])}</span> /{' '}
                        {traveller.gender}
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td>{mask(traveller.documentNumber)}</td>
                  <td>{date(traveller.birthDate)}</td>
                  <td>{traveller.nationality}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section en="Cover Schedule">
          <table className="ep-cover">
            <tbody>
              <tr>
                <Th en="Departure Date" row />
                <td>{date(p.startDate)}</td>
              </tr>
              <tr>
                <Th en="Coverage Period" row />
                <td>
                  {date(p.startDate)} – {date(p.endDate)} ({days ?? '—'}{' '}
                  <span lang="lo">{lo('Days')}</span> / {days === 1 ? 'day' : 'days'})
                </td>
              </tr>
              <tr>
                <Th en="Destination" row />
                <td>{p.destination}</td>
              </tr>
              <tr>
                <Th en="Policy Issue Date" row />
                <td>{issued ? dateTime(issued) : '—'}</td>
              </tr>
            </tbody>
          </table>
        </Section>

        <Section en={`Premium Information (${receipt.currency})`} lo={lo('Premium Information')}>
          <table className="ep-premium">
            <tbody>
              <tr>
                <Th en="Premium per insured" row />
                <td>{money(receipt.perPersonMinor, receipt.currency)}</td>
                <Th en="Number of insured" row />
                <td>{insuredCount}</td>
              </tr>
              <tr>
                <Th en="Payment reference" row />
                <td>{receipt.paymentReference ?? '—'}</td>
                <Th en={`Total Premium (${receipt.currency})`} lo={lo('Total Premium')} row />
                <td>
                  <strong>{money(totalMinor, receipt.currency)}</strong>
                </td>
              </tr>
            </tbody>
          </table>
        </Section>

        {product && (
          <Section en="Benefits and Coverage">
            <table className="ep-benefits">
              <thead>
                <tr>
                  <Th en="Benefit" />
                  <Th en={`Coverage (${product.currency})`} lo={lo('Coverage')} />
                </tr>
              </thead>
              <tbody>
                {product.features.map((feature) => {
                  const [term, value] = split(feature);
                  const [termLo] = split(laoText(feature) ?? '');
                  return (
                    <tr key={feature}>
                      <td>
                        {termLo && <span lang="lo">{termLo} / </span>}
                        {term}
                      </td>
                      <td>{value || term}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Section>
        )}

        <section className="ep-terms" aria-labelledby="ep-terms-title">
          <h2 id="ep-terms-title">
            <span lang="lo">{lo('Policy Terms')}</span> / Policy Terms
          </h2>
          <Term
            en={
              receipt.insurerConfirmed
                ? 'Insurer confirmed (demo)'
                : receipt.insurerReviewPending
                  ? 'Issued (demo) under delegated insurer authority · insurer review pending'
                  : receipt.insurerDeclined
                    ? 'Cancelled after the insurer declined (demo) · refund under review'
                    : policyWaits[receipt.insurerWaitsFor]
            }
          />
          {product && <Term en={product.exclusions} />}
          <Term en="This demonstration document is not an insurance policy and gives no cover. A real ePolicy needs authoritative insurer issuance." />
          <Term en="In an emergency, contact local emergency services first." />
        </section>

        <footer className="ep-footer">
          <figure className="ep-qr">
            {cert ? (
              qr && <img src={qr} width={80} height={80} alt={`Verification QR for ${cert.name}`} />
            ) : (
              <p>
                <span lang="lo">{lo('Each traveller certificate carries its own QR.')}</span>
                <br />
                Each traveller certificate carries its own QR.
              </p>
            )}
            <figcaption>
              <span lang="lo">{lo('Scan to verify status')}</span> / EntryVerify QR
              {cert && (
                <>
                  <br />
                  <QrReference token={cert.token} />
                </>
              )}
            </figcaption>
          </figure>
          <div className="ep-developer">
            <span lang="lo">{lo('Developed by')}</span> / Developed by
            <strong>eTravel Insurance</strong>
            <span>{receipt.insurerName}</span>
            {contacts?.supportHotline && (
              <span className="ep-hotline">
                <span lang="lo">{lo('Hotline')}</span> / Hotline: {contacts.supportHotline}
              </span>
            )}
            {contacts?.supportEmail && <span className="ep-hotline">{contacts.supportEmail}</span>}
          </div>
          <div className="ep-sig">
            <span className="ep-sig-line">
              <span lang="lo">{lo('No signature or stamp: demonstration')}</span>
              <br />
              No signature or stamp: demonstration
            </span>
            <strong>{receipt.insurerName}</strong>
            <span>
              <span lang="lo">{lo('Insurer')}</span> / Insurer
            </span>
          </div>
        </footer>
      </article>
    </div>
  );
}

/** What an unconfirmed ePolicy still waits for. */
const policyWaits = {
  teletour: 'Payment recorded (mock). Insurer confirmation waits for the TeleTour approval.',
  insurer:
    'Payment recorded (mock). TeleTour approved. Insurer confirmation waits for the insurer.',
  record:
    'Payment recorded (mock). The insurer has answered; the agency has not recorded the answer yet.',
} as const;

/** English words whose Lao draft is shown beside the document's M, F or X. */
const genderWord = { M: 'Male', F: 'Female', X: 'Unspecified' } as const;

/** The Lao draft of an English label, or nothing while the Lao text has not loaded. */
const lo = (en: string) => laoText(en) ?? '';

const split = (text: string) => {
  const [term = '', ...rest] = text.split(': ');
  return [term, rest.join(': ')] as const;
};

/** Only the last four characters of a travel document number are shown. */
const mask = (value: string) =>
  value.length > 4 ? '•'.repeat(Math.min(6, value.length - 4)) + value.slice(-4) : value;

function Section({ en, lo: loTitle, children }: { en: string; lo?: string; children: ReactNode }) {
  const id = `ep-${en.toLowerCase().replace(/[^a-z]+/g, '-')}`;
  const loText = loTitle ?? lo(en);
  return (
    <section className="ep-section" aria-labelledby={id}>
      <h2 id={id} className="ep-section-title">
        {loText && <span lang="lo">{loText} / </span>}
        <span>{en}</span>
      </h2>
      {children}
    </section>
  );
}

function Th({ en, lo: loLabel, row = false }: { en: string; lo?: string; row?: boolean }) {
  const loText = loLabel ?? lo(en);
  // Row headers read "Lao / English" on one line, as in the template; column headers stack.
  return (
    <th scope={row ? 'row' : 'col'}>
      {loText && (
        <span lang="lo" className={row ? undefined : 'ep-lo'}>
          {loText}
          {row && ' / '}
        </span>
      )}
      <span>{en}</span>
    </th>
  );
}

function Term({ en }: { en: string }) {
  const loText = lo(en);
  return (
    <p>
      ＊ {loText && <span lang="lo">{loText} </span>}
      <span className="ep-muted">{en}</span>
    </p>
  );
}
