import { useEffect, useId, useState } from 'react';
import {
  ChevronDown,
  MessageSquareText,
  SearchX,
  CheckCircle2,
  PhoneOff,
  Inbox,
} from 'lucide-react';
import { api, ApiError, date, type Me } from '../lib';
import { getLang, t } from '../i18n';
import {
  supportLimits,
  supportTopics,
  type SupportReplyChannel,
  type SupportRequest,
  type SupportTopic,
} from '../../shared/support';
import { helpContentVersion, searchHelp, type HelpEntry } from './helpContent';
import { OfflineMessage, StateMessage, isNetworkError } from './StateMessage';

const pick = <T,>(value: { en: T; lo: T }) => (getLang() === 'lo' ? value.lo : value.en);

function HelpItem({
  entry,
  open,
  onToggle,
}: {
  entry: HelpEntry;
  open: boolean;
  onToggle: () => void;
}) {
  const id = useId();
  return (
    <div className={`faq-item${open ? ' open' : ''}`}>
      <h3>
        <button
          type="button"
          id={`${id}-q`}
          aria-expanded={open}
          aria-controls={`${id}-a`}
          onClick={onToggle}
        >
          <span>{pick(entry.question)}</span>
          <ChevronDown size={20} aria-hidden="true" />
        </button>
      </h3>
      <div id={`${id}-a`} role="region" aria-labelledby={`${id}-q`} hidden={!open}>
        {pick(entry.answer).map((paragraph) => (
          <p key={paragraph}>{paragraph}</p>
        ))}
      </div>
    </div>
  );
}

/** Searchable FAQ (ADR-031). Static content, so it works once the bundle is on the phone. */
export function HelpCentre() {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const results = searchHelp(query);
  const searchId = useId();
  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <div className="traveller-help">
      <h1>{t('Help')}</h1>
      <p className="traveller-note">
        {t(
          'Answers about the pilot app. Everything here is a demonstration: no real coverage, payment or approval.',
        )}
      </p>
      <div className="field help-search">
        <label htmlFor={searchId}>{t('Search help')}</label>
        <input
          id={searchId}
          type="search"
          value={query}
          autoComplete="off"
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p className="visually-hidden" role="status" aria-live="polite">
        {query ? t('{count} answers found').replace('{count}', String(results.length)) : ''}
      </p>
      {results.length ? (
        <div className="faq-list">
          {results.map((entry, index) => (
            <section key={entry.id} aria-label={pick(entry.topic)}>
              {(index === 0 || results[index - 1].topic.en !== entry.topic.en) && (
                <h2 className="faq-topic">{pick(entry.topic)}</h2>
              )}
              <HelpItem entry={entry} open={open.has(entry.id)} onToggle={() => toggle(entry.id)} />
            </section>
          ))}
        </div>
      ) : (
        <StateMessage
          icon={<SearchX size={28} />}
          title={t('No answers match your search')}
          body={<p>{t('Try fewer or different words, or send the pilot team a message.')}</p>}
          action={{ label: t('Contact us'), href: '#help/contact' }}
        />
      )}
      <section className="help-contact-card" aria-labelledby="help-contact-title">
        <MessageSquareText size={24} aria-hidden="true" />
        <div>
          <h2 id="help-contact-title">{t('Still need help?')}</h2>
          <p>
            {t(
              'There is no staffed support desk during the pilot; requests are reviewed by the pilot team.',
            )}
          </p>
          <a className="button primary" href="#help/contact">
            {t('Contact us')}
          </a>
        </div>
      </section>
      <p className="help-version">
        {t('Help content version')} {helpContentVersion} · {t('Lao wording is a draft.')}
      </p>
    </div>
  );
}

const topicNames: Record<SupportTopic, string> = {
  buying: 'Buying insurance',
  payment: 'Payment',
  wallet: 'Wallet and offline use',
  sos: 'SOS',
  hospitals: 'Hospitals',
  family_claims: 'Family and claims',
  privacy: 'Privacy and passport data',
  other: 'Something else',
};
const channelNames: Record<SupportReplyChannel, string> = {
  email: 'Email',
  phone: 'Phone call',
  either: 'Either',
};

/** Contact form (ADR-031). Stores a request for the pilot team; there is no ticketing system. */
export function ContactForm({ me }: { me: Me }) {
  const [topic, setTopic] = useState<SupportTopic | ''>('');
  const [message, setMessage] = useState('');
  const [reference, setReference] = useState('');
  const [channel, setChannel] = useState<SupportReplyChannel>('email');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<SupportRequest | null>(null);
  const [history, setHistory] = useState<SupportRequest[] | null>(null);
  const ids = {
    topic: useId(),
    message: useId(),
    count: useId(),
    reference: useId(),
    hint: useId(),
  };
  useEffect(() => {
    const abort = new AbortController();
    api<{ items: SupportRequest[] }>('/support/requests', me, 'GET', undefined, abort.signal)
      .then((page) => setHistory(page.items))
      .catch(() => {
        if (!abort.signal.aborted) setHistory([]);
      });
    return () => abort.abort();
  }, [me, sent]);
  const submit = async () => {
    setSending(true);
    setError(null);
    try {
      const created = await api<SupportRequest>('/support/requests', me, 'POST', {
        topic,
        message,
        caseReference: reference.trim(),
        replyChannel: channel,
      });
      setSent(created);
      setMessage('');
      setReference('');
      setTopic('');
    } catch (cause) {
      setError(cause);
    } finally {
      setSending(false);
    }
  };
  if (sent)
    return (
      <div className="traveller-contact">
        <a className="back-link" href="#help">
          {t('Back to help')}
        </a>
        <StateMessage
          level={1}
          tone="success"
          icon={<CheckCircle2 size={28} />}
          title={t('Request received')}
          body={
            <>
              <p>
                {t(
                  'There is no staffed support desk during the pilot; requests are reviewed by the pilot team.',
                )}
              </p>
              <p>
                {t('Request')} {sent.id.slice(0, 8).toUpperCase()} ·{' '}
                {date(sent.createdAt.slice(0, 10))}
              </p>
            </>
          }
          action={{ label: t('Send another request'), onClick: () => setSent(null) }}
        />
      </div>
    );
  return (
    <div className="traveller-contact">
      <a className="back-link" href="#help">
        {t('Back to help')}
      </a>
      <h1>{t('Contact us')}</h1>
      <div className="notice contact-notice">
        <strong>{t('Pilot support')}</strong>
        <span>
          {t(
            'There is no staffed support desk during the pilot; requests are reviewed by the pilot team.',
          )}{' '}
          {t(
            'This form is not for emergencies. In an emergency, contact local emergency services.',
          )}
        </span>
      </div>
      {isNetworkError(error) ? (
        <OfflineMessage
          context={t('Your message was not sent. It is still in the form below.')}
          onRetry={() => void submit()}
        />
      ) : error instanceof ApiError ? (
        <div className="error-banner" role="alert">
          <div>
            <strong>{error.message}</strong>
            {error.fields.length > 0 && (
              <ul>
                {error.fields.slice(0, 5).map((field, index) => (
                  <li key={index}>{field.message}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
      <form
        className="contact-form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="field">
          <label htmlFor={ids.topic}>{t('Topic')}</label>
          <select
            id={ids.topic}
            required
            value={topic}
            onChange={(event) => setTopic(event.target.value as SupportTopic)}
          >
            <option value="" disabled>
              {t('Choose a topic')}
            </option>
            {supportTopics.map((key) => (
              <option key={key} value={key}>
                {t(topicNames[key])}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor={ids.message}>{t('Message')}</label>
          <textarea
            id={ids.message}
            required
            rows={6}
            minLength={supportLimits.messageMin}
            maxLength={supportLimits.messageMax}
            aria-describedby={`${ids.hint} ${ids.count}`}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <small id={ids.hint}>
            {t('Do not include passport numbers, card numbers or medical details.')}
          </small>
          <small id={ids.count}>
            {t('{used} of {max} characters')
              .replace('{used}', String(message.length))
              .replace('{max}', String(supportLimits.messageMax))}
          </small>
        </div>
        <div className="field">
          <label htmlFor={ids.reference}>{t('Case reference (optional)')}</label>
          <input
            id={ids.reference}
            value={reference}
            placeholder="ET-2026-ABCD1234"
            autoCapitalize="characters"
            maxLength={43}
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
        <fieldset className="field reply-channel">
          <legend>{t('How should the pilot team reply?')}</legend>
          {(Object.keys(channelNames) as SupportReplyChannel[]).map((key) => (
            <label key={key} className="radio-row">
              <input
                type="radio"
                name="reply-channel"
                value={key}
                checked={channel === key}
                onChange={() => setChannel(key)}
              />
              <span>{t(channelNames[key])}</span>
            </label>
          ))}
          <small>
            {t('The pilot team uses the contact details saved in your profile under Me.')}
          </small>
        </fieldset>
        <p className="traveller-note">{t('No attachments. Text only.')}</p>
        <button className="button primary full" disabled={sending}>
          {sending ? t('Sending…') : t('Send request')}
        </button>
      </form>
      <StateMessage
        icon={<PhoneOff size={28} />}
        title={t('Phone and chat')}
        body={<p>{t('Phone and chat channels are not set up yet.')}</p>}
      />
      <section className="contact-history" aria-labelledby="contact-history-title">
        <h2 id="contact-history-title">{t('Your requests')}</h2>
        {history === null ? (
          <p role="status">{t('Loading…')}</p>
        ) : history.length ? (
          <ul>
            {history.map((item) => (
              <li key={item.id}>
                <strong>{t(topicNames[item.topic])}</strong>
                <span>
                  {date(item.createdAt.slice(0, 10))} · {item.id.slice(0, 8).toUpperCase()} ·{' '}
                  {t('Received')}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <StateMessage
            icon={<Inbox size={28} />}
            title={t('No requests yet')}
            body={<p>{t('Requests you send appear here.')}</p>}
          />
        )}
      </section>
    </div>
  );
}
