import type { InsurerTask } from '../shared/contracts';
import { PageHeading, Badge } from './components';
import { money } from './lib';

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
