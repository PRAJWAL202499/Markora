import { Link } from 'react-router-dom';
import { StatusBadge } from '../components/StatusBadge.js';
import { useHealth } from '../lib/useHealth.js';

export function Overview() {
  const health = useHealth();
  return <>
    <div className="page-heading"><div><div className="eyebrow">YOUR WORKSPACE</div><h1>Workspace overview</h1><p>Manage your outlet, people and account access.</p></div></div>
    <section className="welcome-card" aria-labelledby="welcome-title">
      <div><span className="subtle-pill">Account administration</span><h2 id="welcome-title">Your people, securely connected</h2><p>Create accounts, manage approved devices and keep administrative access up to date.</p><Link className="text-link" to="/admin/employees">Manage employees <span aria-hidden="true">→</span></Link></div>
      <div className="welcome-art" aria-hidden="true"><div className="art-page"><span /><span /><span /><span /><span /></div><div className="art-outline" /></div>
    </section>
    <section className="section-block" aria-labelledby="availability-title">
      <div className="section-heading"><h2 id="availability-title">Service availability</h2><button className="button button-quiet" onClick={health.refresh} disabled={health.pending}>{health.pending ? 'Checking…' : 'Check connection'}<span aria-hidden="true">↻</span></button></div>
      <div className="availability-grid" aria-live="polite">
        <article className="availability-card"><span className="card-label">API</span><StatusBadge status={health.api.status} /><p>{health.api.status === 'available' ? 'The service is responding.' : health.api.status === 'loading' ? 'Checking the service connection.' : 'The service connection needs attention.'}</p></article>
        <article className="availability-card"><span className="card-label">DATABASE</span><StatusBadge status={health.database.status} /><p>{health.database.status === 'available' ? 'The database connection is ready.' : health.database.status === 'loading' ? 'Checking the database connection.' : 'The database connection needs attention.'}</p></article>
      </div>
    </section>
  </>;
}
