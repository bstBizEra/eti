import { useEffect, useState } from 'react';
import type { InsurerTask } from '../shared/contracts';
import { PageHeading, Badge, ErrorBox } from './components';
import { api, ApiError, money, type Me } from './lib';

export function InsurerWorkspace({ tasks }: { tasks: InsurerTask[] }) {
  return (
    <>
      <PageHeading
        eyebrow="LOCAL INSURER WORKSPACE"
        title="Insurer pre-review queue"
        subtitle="Paid group demonstrations assigned to this insurer. A task is not a bind or policy."
      />
      <div className="notice" role="status">
        <strong>No external notification sent</strong>
        <span>These tasks and notification records stay inside the local demonstration.</span>
      </div>
      {tasks.length ? (
        <ul className="insurer-tasks">
          {tasks.map((task) => (
            <li className="panel" key={task.id}>
              <div className="section-title">
                <div>
                  <span className="eyebrow">{task.caseReference}</span>
                  <h2>{task.productName}</h2>
                </div>
                <Badge value={task.status} />
              </div>
              <p>
                {task.travellerCount} traveller{task.travellerCount === 1 ? '' : 's'} ·{' '}
                {money(task.amountMinor, task.currency)} demonstration total
              </p>
              <p className="muted">Queued {new Date(task.createdAt).toLocaleString('en-GB')}</p>
              <a
                className="button secondary"
                href={`#insurer-task/${task.id}`}
                aria-label={`View task ${task.caseReference}`}
              >
                View task
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <div className="panel">
          <h2>No pre-review tasks</h2>
          <p>Paid group demonstrations assigned to this insurer will appear here.</p>
        </div>
      )}
    </>
  );
}

export function InsurerTaskDetail({ id, me }: { id: string; me: Me }) {
  const [task, setTask] = useState<InsurerTask | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setTask(null);
    setError(null);
    setLoading(true);
    api<InsurerTask>(`/insurer/tasks/${id}`, me, 'GET', undefined, abort.signal)
      .then(setTask)
      .catch((cause) => {
        if (!abort.signal.aborted) setError(cause as ApiError);
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [id, me, revision]);
  return (
    <>
      <a className="back-link" href="#overview">
        ← Insurer queue
      </a>
      <PageHeading
        eyebrow="LOCAL INSURER WORKSPACE"
        title="Insurer task detail"
        subtitle="Read-only synthetic pre-review summary. This is not a bind request or policy."
      />
      <ErrorBox error={error} clear={() => setError(null)} />
      {loading ? (
        <div className="panel loading" role="status">
          Loading insurer task…
        </div>
      ) : task ? (
        <div className="panel">
          <div className="section-title">
            <h2>{task.caseReference}</h2>
            <Badge value={task.status} />
          </div>
          <dl className="insurer-detail">
            <div>
              <dt>Product</dt>
              <dd>{task.productName}</dd>
            </div>
            <div>
              <dt>Travellers</dt>
              <dd>{task.travellerCount}</dd>
            </div>
            <div>
              <dt>Demonstration amount</dt>
              <dd>{money(task.amountMinor, task.currency)}</dd>
            </div>
            <div>
              <dt>Queued</dt>
              <dd>{new Date(task.createdAt).toLocaleString('en-GB')}</dd>
            </div>
          </dl>
          <p className="muted">
            No traveller identity, document or medical information is available in this view.
          </p>
        </div>
      ) : (
        <div className="panel" role="alert">
          <p>Insurer task could not be loaded.</p>
          <button className="button secondary" onClick={() => setRevision((value) => value + 1)}>
            Retry task
          </button>
        </div>
      )}
    </>
  );
}
