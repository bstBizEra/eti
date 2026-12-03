import {
  PlaneTakeoff,
  ShieldCheck,
  BriefcaseBusiness,
  ListChecks,
  Plus,
  ArrowUpRight,
  UsersRound,
  ChevronRight,
  FileCheck2,
  Compass,
} from 'lucide-react';
import type { CaseSummary } from '../shared/contracts';
import { date, destinationLabel, shownStatus, type Me } from './lib';
import { Badge, PageHeading } from './components';
import { t } from './i18n';
export function Overview({ me, cases, lao }: { me: Me; cases: CaseSummary[]; lao: boolean }) {
  const counts = [
    { label: t('Applications'), value: cases.length, icon: BriefcaseBusiness },
    {
      label: t('Drafts to finish'),
      value: cases.filter((c) => c.status === 'DRAFT').length,
      icon: FileCheck2,
    },
    {
      label: t('In review'),
      value: cases.filter((c) => c.status.includes('REVIEW')).length,
      icon: ListChecks,
    },
  ];
  return (
    <>
      <PageHeading
        headingLanguage={lao ? 'lo' : 'en'}
        eyebrow={lao ? 'ຍິນດີຕ້ອນຮັບ' : t('A LITTLE MORE PEACE OF MIND')}
        title={lao ? 'ການເດີນທາງຂອງທ່ານ, ເບິ່ງແຍງໄດ້' : t('Your journeys, in view.')}
        subtitle={`${t('Welcome back,')} ${me.name.split(' · ')[0]}${t('. Let’s get your next trip moving.')}`}
      />
      <section className="journey-hero">
        <div className="hero-copy">
          <span className="pill">{t('A NEW JOURNEY AWAITS')}</span>
          <h2>
            {t('Less paperwork.')}
            <br />
            {t('More possibility.')}
          </h2>
          <p>
            {t(
              'Start an individual application or bring your tour group together. We’ll keep every next step clear.',
            )}
          </p>
          <a className="button light" href="#new">
            {t('Start an application')} <ArrowUpRight size={18} />
          </a>
        </div>
        <div className="landscape" aria-hidden="true">
          <span className="sun" />
          <div className="mountain far" />
          <div className="mountain near" />
          <div className="river" />
          <div className="landscape-caption">
            <PlaneTakeoff size={18} />
            <span>{t('Where will your next journey take you?')}</span>
          </div>
        </div>
      </section>
      <div className="stats-grid">
        {counts.map((c) => (
          <div className="stat" key={c.label}>
            <span className="stat-icon">
              <c.icon size={21} />
            </span>
            <div>
              <span>{c.label}</span>
              <strong>{c.value.toString().padStart(2, '0')}</strong>
            </div>
            <span className="stat-caption">
              {cases.length >= 100 ? t('Most recent 100') : t('Your workspace')}
            </span>
          </div>
        ))}
      </div>
      <div className="section-title">
        <div>
          <span className="eyebrow">{t('PICK UP WHERE YOU LEFT OFF')}</span>
          <h2>{t('Recent applications')}</h2>
        </div>
        <a className="text-link" href="#applications">
          {t('View all')} <ArrowUpRight size={16} />
        </a>
      </div>
      <ApplicationList cases={cases.slice(0, 5)} />
      <div className="guidance-grid">
        <div className="guidance">
          <ShieldCheck />
          <div>
            <h3>{t('Know where you stand')}</h3>
            <p>
              {t(
                'Payment, review, and insurer confirmation each have their own status. Coverage begins only after authoritative insurer confirmation.',
              )}
            </p>
          </div>
        </div>
        <div className="guidance">
          <UsersRound />
          <div>
            <h3>{t('Travelling as a group?')}</h3>
            <p>
              {t(
                'Prepare your manifest, licence details, and daily itinerary together before submitting a frozen tour version.',
              )}
            </p>
          </div>
        </div>
      </div>
    </>
  );
}
export function ApplicationList({
  cases,
  filtered = false,
  workflow = 'insurance',
}: {
  cases: CaseSummary[];
  filtered?: boolean;
  workflow?: 'insurance' | 'tour';
}) {
  return (
    <div className="panel application-list">
      {cases.length ? (
        <>
          <div className="list-header">
            <span>{workflow === 'tour' ? t('Group trip') : t('Application')}</span>
            <span>{t('Travel dates')}</span>
            <span>{t('Travellers')}</span>
            <span>{workflow === 'tour' ? t('Action') : t('Status')}</span>
            <span />
          </div>
          {cases.map((c) => (
            <a
              className="application-row"
              href={'#' + (workflow === 'tour' ? 'tour/' : 'case/') + c.id}
              key={c.id}
            >
              <div className="application-title">
                <span className="case-icon">
                  {c.kind === 'group' ? <UsersRound size={21} /> : <PlaneTakeoff size={21} />}
                </span>
                <div>
                  <strong>{destinationLabel(c.destination)}</strong>
                  <small>
                    {c.reference} · {c.kind === 'group' ? t('Group tour') : t('Individual trip')}
                  </small>
                </div>
              </div>
              <span className="row-dates">
                {date(c.startDate)}
                <small>
                  {t('to')} {date(c.endDate)}
                </small>
              </span>
              <span className="row-travellers">
                {c.travellerCount}{' '}
                <span>
                  {t('traveller')}
                  {c.travellerCount === 1 ? '' : 's'}
                </span>
              </span>
              {workflow === 'tour' ? (
                <span>{t('Open TeleTour')}</span>
              ) : (
                <Badge value={shownStatus(c)} />
              )}
              <ChevronRight size={18} />
            </a>
          ))}
        </>
      ) : (
        <div className="empty-state">
          <span className="empty-icon">
            <Compass size={30} />
          </span>
          <h3>{filtered ? t('No matching applications') : t('Your next chapter starts here')}</h3>
          <p>
            {filtered
              ? t('Try another reference or filter.')
              : t('When you start an application, your trip and its progress will appear here.')}
          </p>
          {!filtered && (
            <a className="button secondary" href="#new">
              <Plus size={17} />
              {t('Create your first application')}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
