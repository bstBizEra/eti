import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { MembershipRole, OrganisationKind } from '../shared/contracts';
import { api, ApiError, type Actor } from './lib';
import { Brand, ErrorBox, PageHeading } from './components';

type Organisation = { id: string; name: string; kind: OrganisationKind; parentId: string | null };
type Member = { userId: string; name: string; role: MembershipRole; active: boolean };
type Session = { userId: string; name: string; csrf: string };
const kinds: OrganisationKind[] = [
  'individual',
  'operator',
  'insurer',
  'agency',
  'ministry',
  'department',
  'province',
  'border_office',
];
const roles: MembershipRole[] = [
  'customer',
  'preparer',
  'submitter',
  'tourism',
  'security',
  'insurer',
];

export function AdminConsole({
  actors,
  onLogin,
  onLogout,
}: {
  actors: Actor[];
  onLogin: (id: string) => void;
  onLogout: () => void;
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [organisations, setOrganisations] = useState<Organisation[]>([]);
  const [selected, setSelected] = useState('');
  const selectedRef = useRef(selected);
  selectedRef.current = selected;
  const [members, setMembers] = useState<Member[]>([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<OrganisationKind>('operator');
  const [parentId, setParentId] = useState('');
  const [memberId, setMemberId] = useState('');
  const [role, setRole] = useState<MembershipRole>('customer');
  const [active, setActive] = useState(true);
  const [confirmOrg, setConfirmOrg] = useState(false);
  const [confirmMember, setConfirmMember] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [membershipRefreshFailed, setMembershipRefreshFailed] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    api<Session>('/admin/session', null, 'GET', undefined, abort.signal)
      .then(async (admin) => {
        const list = await api<Organisation[]>(
          '/admin/organisations',
          null,
          'GET',
          undefined,
          abort.signal,
        );
        if (!abort.signal.aborted) {
          setSession(admin);
          setOrganisations(list);
          setSelected((current) => current || list[0]?.id || '');
        }
      })
      .catch((cause) => {
        if (!abort.signal.aborted) {
          setSession(null);
          setOrganisations([]);
          setError(cause as ApiError);
        }
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, []);
  useEffect(() => {
    const org = organisations.find((item) => item.id === selected);
    if (!org || !session) return;
    setName(org.name);
    setKind(org.kind);
    setParentId(org.parentId ?? '');
    setConfirmOrg(false);
    setMemberId('');
    setRole('customer');
    setActive(true);
    setConfirmMember(false);
    setMembers([]);
    setMembershipRefreshFailed(false);
    const abort = new AbortController();
    api<Member[]>(
      `/admin/organisations/${selected}/memberships`,
      null,
      'GET',
      undefined,
      abort.signal,
    )
      .then((list) => {
        setMembers(list);
        setMembershipRefreshFailed(false);
      })
      .catch((cause) => {
        if (!abort.signal.aborted) {
          setError(cause as ApiError);
          setMembershipRefreshFailed(true);
        }
      });
    return () => abort.abort();
  }, [organisations, selected, session]);
  const credentials = session ? { csrf: session.csrf, tenantId: '' } : null;
  async function saveOrganisation(event: FormEvent) {
    event.preventDefault();
    if (!credentials || !confirmOrg || !selected || busy) return;
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      const updated = await api<Organisation>(
        `/admin/organisations/${selected}`,
        credentials,
        'PUT',
        {
          name,
          kind,
          parentId: parentId || null,
        },
      );
      setOrganisations((items) => items.map((item) => (item.id === selected ? updated : item)));
      setConfirmOrg(false);
      setMessage('Organization saved.');
    } catch (cause) {
      setError(cause as ApiError);
    } finally {
      setBusy(false);
    }
  }
  async function saveMembership(event: FormEvent) {
    event.preventDefault();
    if (!credentials || !confirmMember || !selected || busy) return;
    const organisationId = selected;
    setBusy(true);
    setError(null);
    setMessage('');
    try {
      await api(
        `/admin/organisations/${organisationId}/memberships/${memberId}`,
        credentials,
        'PUT',
        {
          role,
          active,
        },
      );
      if (selectedRef.current === organisationId) {
        setConfirmMember(false);
        setMessage('Membership saved.');
      }
      try {
        const updated = await api<Member[]>(
          `/admin/organisations/${organisationId}/memberships`,
          null,
        );
        if (selectedRef.current === organisationId) {
          setMembers(updated);
          setMembershipRefreshFailed(false);
        }
      } catch (cause) {
        if (selectedRef.current === organisationId) {
          setMembers([]);
          setMembershipRefreshFailed(true);
          setError(cause as ApiError);
        }
      }
    } catch (cause) {
      setError(cause as ApiError);
    } finally {
      setBusy(false);
    }
  }
  async function retryMemberships() {
    if (!selected || busy) return;
    const organisationId = selected;
    setBusy(true);
    setError(null);
    try {
      const updated = await api<Member[]>(
        `/admin/organisations/${organisationId}/memberships`,
        null,
      );
      if (selectedRef.current === organisationId) {
        setMembers(updated);
        setMembershipRefreshFailed(false);
      }
    } catch (cause) {
      if (selectedRef.current === organisationId) setError(cause as ApiError);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="admin-shell">
      <header className="admin-header">
        <Brand />
        {session && (
          <>
            <span>{session.name}</span>
            <button className="button secondary" onClick={onLogout}>
              Sign out
            </button>
          </>
        )}
      </header>
      <main id="main-content" className="admin-main">
        <PageHeading
          eyebrow="RESTRICTED WORKSPACE"
          title="Platform administration"
          subtitle="Organization metadata and membership only. This access does not permit case, payment, review, insurer or issuance actions."
        />
        <div className="notice" role="status">
          Synthetic administration. Changes are audited. No official authority or insurance coverage
          is created here.
        </div>
        <ErrorBox error={error} clear={() => setError(null)} />
        {loading ? (
          <div className="panel" role="status">
            Loading administration…
          </div>
        ) : !session ? (
          <div className="panel">
            <h2>Access restricted</h2>
            {error?.status === 401 && actors.length > 0 && (
              <label className="field">
                Demonstration account
                <select
                  aria-label="Admin demonstration account"
                  defaultValue=""
                  onChange={(event) => onLogin(event.target.value)}
                >
                  <option value="" disabled>
                    Select account
                  </option>
                  {actors.map((actor) => (
                    <option key={actor.id} value={actor.id}>
                      {actor.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {error?.status === 403 && (
              <button className="button secondary" onClick={onLogout}>
                Sign out
              </button>
            )}
          </div>
        ) : (
          <>
            {message && (
              <div className="notice" role="status">
                {message}
              </div>
            )}
            <div className="admin-layout">
              <form className="panel" onSubmit={saveOrganisation}>
                <h2>Organization</h2>
                <label className="field">
                  Organization
                  <select
                    value={selected}
                    disabled={busy}
                    onChange={(event) => {
                      selectedRef.current = event.target.value;
                      setSelected(event.target.value);
                      setMembers([]);
                      setMemberId('');
                      setRole('customer');
                      setActive(true);
                      setConfirmMember(false);
                      setMembershipRefreshFailed(false);
                      setMessage('');
                    }}
                  >
                    {organisations.map((org) => (
                      <option key={org.id} value={org.id}>
                        {org.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Organization name
                  <input
                    value={name}
                    onChange={(event) => {
                      setName(event.target.value);
                      setConfirmOrg(false);
                    }}
                    required
                    maxLength={160}
                  />
                </label>
                <label className="field">
                  Organization type
                  <select
                    value={kind}
                    onChange={(event) => {
                      setKind(event.target.value as OrganisationKind);
                      setConfirmOrg(false);
                    }}
                  >
                    {kinds.map((value) => (
                      <option key={value} value={value}>
                        {value.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  Parent organization
                  <select
                    value={parentId}
                    onChange={(event) => {
                      setParentId(event.target.value);
                      setConfirmOrg(false);
                    }}
                  >
                    <option value="">None</option>
                    {organisations
                      .filter((org) => org.id !== selected)
                      .map((org) => (
                        <option key={org.id} value={org.id}>
                          {org.name}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="admin-confirm">
                  <input
                    type="checkbox"
                    checked={confirmOrg}
                    onChange={(event) => setConfirmOrg(event.target.checked)}
                  />
                  Confirm organization change
                </label>
                <button className="button primary" disabled={!confirmOrg || busy || !selected}>
                  Save organization
                </button>
              </form>
              <div className="panel">
                <h2>Memberships</h2>
                {membershipRefreshFailed && (
                  <div className="notice" role="status">
                    Membership list could not be refreshed.{' '}
                    <button
                      className="button secondary"
                      type="button"
                      disabled={busy}
                      onClick={retryMemberships}
                    >
                      Retry memberships
                    </button>
                  </div>
                )}
                <ul className="admin-members">
                  {members.map((member) => (
                    <li key={member.userId}>
                      <div>
                        <strong>{member.name}</strong>
                        <span>
                          {member.role} · {member.active ? 'Active' : 'Inactive'}
                        </span>
                      </div>
                      <button
                        className="button secondary"
                        type="button"
                        aria-label={`Edit membership ${member.name}`}
                        onClick={() => {
                          setMemberId(member.userId);
                          setRole(member.role);
                          setActive(member.active);
                          setConfirmMember(false);
                        }}
                      >
                        Edit
                      </button>
                    </li>
                  ))}
                </ul>
                <form onSubmit={saveMembership}>
                  <label className="field">
                    Member user ID
                    <input
                      value={memberId}
                      onChange={(event) => {
                        setMemberId(event.target.value);
                        setConfirmMember(false);
                      }}
                      required
                      pattern="[0-9a-fA-F-]{36}"
                    />
                  </label>
                  <label className="field">
                    Member role
                    <select
                      value={role}
                      onChange={(event) => {
                        setRole(event.target.value as MembershipRole);
                        setConfirmMember(false);
                      }}
                    >
                      {roles.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="admin-confirm">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(event) => {
                        setActive(event.target.checked);
                        setConfirmMember(false);
                      }}
                    />
                    Active membership
                  </label>
                  <p className="muted">
                    Target:{' '}
                    {members.find((member) => member.userId === memberId)?.name ??
                      (memberId || 'Select a member')}{' '}
                    in {organisations.find((org) => org.id === selected)?.name}.
                  </p>
                  <label className="admin-confirm">
                    <input
                      type="checkbox"
                      checked={confirmMember}
                      onChange={(event) => setConfirmMember(event.target.checked)}
                    />
                    Confirm membership change
                  </label>
                  <button className="button primary" disabled={!confirmMember || busy || !selected}>
                    Save membership
                  </button>
                </form>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  );
}
