import React, { useMemo, useState } from 'react';
import { Search, UserPlus, KeyRound, Users, Copy, Check, ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import { PanelHeader, Pill, Field, Modal, EmptyState } from './ConsolePrimitives';
import { PLAN_OPTIONS, formatDate, formatNumber, initials, timeAgo } from './consoleData';

export default function ClientsPanel({ clients, loading, onCreate, onResetCode, onApprovePlan, onUpdateClient }) {
  const [query, setQuery] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', plan: 'enterprise', credits: 50000 });
  const [editTarget, setEditTarget] = useState(null);
  const [editForm, setEditForm] = useState({ plan: 'starter', scrapesRemaining: 0, credits: 0, clientSearchesRemaining: 0, masterSampleSearchesRemaining: 0, deviceTrialBlocked: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState(null);
  const [reset, setReset] = useState(null);
  const [copied, setCopied] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (clients || []).filter((client) => !q || [client.name, client.email, client.loginEmail, client.plan, client.role]
      .some((value) => String(value || '').toLowerCase().includes(q)));
  }, [clients, query]);

  const openForm = () => {
    setForm({ name: '', email: '', plan: 'enterprise', credits: 50000 });
    setError('');
    setCreated(null);
    setFormOpen(true);
  };

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    const result = await onCreate(form);
    setBusy(false);
    if (!result?.ok) {
      setError(result?.message || 'Could not provision this client.');
      return;
    }
    setCreated({ email: form.email.trim().toLowerCase(), password: result.tempPassword || result.password || '', client: result.client });
  };

  const requestReset = async (client) => {
    setBusy(true);
    const result = await onResetCode(client.id);
    setBusy(false);
    if (result?.ok) setReset({ client, code: result.code || result.resetCode || '' });
  };

  const openEdit = (client) => {
    setEditTarget(client);
    setEditForm({
      plan: client.plan || 'starter',
      scrapesRemaining: Number(client.scrapesRemaining || 0),
      credits: Number(client.credits || 0),
      clientSearchesRemaining: Number(client.clientSearchesRemaining || 0),
      masterSampleSearchesRemaining: Number(client.masterSampleSearchesRemaining || 0),
      deviceTrialBlocked: Boolean(client.deviceTrialBlocked)
    });
  };

  const submitEdit = async (event) => {
    event.preventDefault();
    if (!editTarget || !onUpdateClient) return;
    setBusy(true);
    const ok = await onUpdateClient(editTarget.id, editForm);
    setBusy(false);
    if (ok) setEditTarget(null);
  };

  const copy = async (value, key) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied(''), 1600);
    } catch (_) {}
  };

  const admins = (clients || []).filter((client) => client.role === 'admin').length;

  return (
    <section className="ac-sec" id="sec-clients" aria-labelledby="ac-clients-title">
      <PanelHeader
        index={4}
        title="Clients"
        description="Provision operators, assign plans and issue a one-time reset code — without leaving this page."
        action={<button type="button" className="ac-btn ac-btn--gold" onClick={openForm}><UserPlus size={14} /> New client</button>}
      />

      <div className="ac-card ac-panel-card">
        <div className="ac-toolbar">
          <div className="ac-search">
            <Search size={15} aria-hidden="true" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name, email or plan…" aria-label="Search clients" />
            {query ? <button type="button" className="ac-search-clear" onClick={() => setQuery('')} aria-label="Clear search"><X size={13} /></button> : null}
          </div>
          <div className="ac-client-meta">
            <Pill tone="neutral"><Users size={12} /> {formatNumber(clients?.length)} accounts</Pill>
            <Pill tone="gold"><ShieldCheck size={12} /> {admins} admin</Pill>
          </div>
        </div>

        {loading && !clients?.length ? (
          <div className="ac-skeleton-table">{Array.from({ length: 4 }, (_, i) => <i key={i} />)}</div>
        ) : filtered.length ? (
          <div className="ac-table ac-client-table" role="table" aria-label="Client accounts">
            <div className="ac-table-head ac-client-grid" role="row">
              <span role="columnheader">Client</span>
              <span role="columnheader">Plan</span>
              <span role="columnheader">Requested</span>
              <span role="columnheader">Role</span>
              <span role="columnheader">Credits</span>
              <span role="columnheader" className="ac-col-joined">Joined</span>
              <span role="columnheader" className="ac-cell-right">Access</span>
            </div>
            {filtered.map((client) => (
              <div className="ac-table-row ac-client-grid" role="row" key={client.id || client.email}>
                <div className="ac-client-cell" role="cell">
                  <span className="ac-avatar ac-avatar--sm">{initials(client.name, client.email)}</span>
                  <span>
                    <strong>{client.name || 'Unnamed client'}</strong>
                    <small>{client.email || client.loginEmail}</small>
                  </span>
                </div>
                <div role="cell"><span className="ac-plan">{client.plan || 'enterprise'}</span></div>
                <div role="cell">
                  {client.requestedPlan ? (
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <span className="ac-plan" style={{ background: 'rgba(217, 119, 6, 0.12)', color: '#b45309' }}>{client.requestedPlan}</span>
                      {client.requestedPlan !== client.plan ? (
                        <button type="button" className="ac-icon-text-btn" onClick={() => onApprovePlan?.(client, client.requestedPlan)} title="Activate requested plan">
                          Approve
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    <span style={{ color: '#94a3b8' }}>—</span>
                  )}
                </div>
                <div role="cell"><span className={'ac-role' + (client.role === 'admin' ? ' is-admin' : '')}>{client.role || 'client'}</span></div>
                <div className="ac-credits" role="cell">{formatNumber(client.credits ?? 0)}</div>
                <div className="ac-col-joined ac-joined" role="cell">
                  <span>{formatDate(client.createdAt)}</span>
                  <small>{timeAgo(client.createdAt)}</small>
                </div>
                <div className="ac-cell-right" role="cell" style={{ display: 'inline-flex', gap: 5, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                  <button type="button" className="ac-icon-text-btn" onClick={() => openEdit(client)} disabled={busy} title="Edit plan, scrapes & credits live">
                    <SlidersHorizontal size={13} /> Edit
                  </button>
                  <button type="button" className="ac-icon-text-btn" onClick={() => requestReset(client)} disabled={busy} title="Issue a 15-minute reset code">
                    <KeyRound size={13} /> Reset
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="No clients match" copy="Try a different search, or provision the first operator." icon={Users} />
        )}
      </div>

      {formOpen ? (
        <Modal
          title="Provision a client"
          subtitle="One account opens both Client and Master with the same credentials."
          onClose={() => setFormOpen(false)}
          footer={created ? (
            <button type="button" className="ac-btn ac-btn--gold" onClick={() => setFormOpen(false)}>Done</button>
          ) : (
            <>
              <button type="button" className="ac-btn ac-btn--quiet" onClick={() => setFormOpen(false)}>Cancel</button>
              <button type="submit" form="ac-create-client" className="ac-btn ac-btn--gold" disabled={busy}>{busy ? 'Provisioning…' : 'Create client'}</button>
            </>
          )}
        >
          {created ? (
            <div className="ac-created">
              <span className="ac-created-icon"><Check size={20} /></span>
              <h4>Client is ready</h4>
              <p>Share these one-time credentials securely. They will not be shown again.</p>
              <div className="ac-credential">
                <span><small>Email</small><strong>{created.email}</strong></span>
                <button type="button" className="ac-icon-btn" onClick={() => copy(created.email, 'email')} aria-label="Copy email">
                  {copied === 'email' ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
              <div className="ac-credential">
                <span><small>Temporary password</small><strong>{created.password || 'Set by server'}</strong></span>
                {created.password ? (
                  <button type="button" className="ac-icon-btn" onClick={() => copy(created.password, 'password')} aria-label="Copy password">
                    {copied === 'password' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <form id="ac-create-client" className="ac-form" onSubmit={submit}>
              <Field label="Full name">
                <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Priya Sharma" autoFocus />
              </Field>
              <Field label="Login email">
                <input required type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="priya@company.com" />
              </Field>
              <div className="ac-form-row">
                <Field label="Plan">
                  <select value={form.plan} onChange={(e) => setForm((f) => ({ ...f, plan: e.target.value }))}>
                    {PLAN_OPTIONS.map((plan) => <option key={plan.id} value={plan.id}>{plan.label}</option>)}
                  </select>
                </Field>
                <Field label="Credits">
                  <input type="number" min="0" step="1000" value={form.credits} onChange={(e) => setForm((f) => ({ ...f, credits: e.target.value }))} />
                </Field>
              </div>
              {error ? <div className="ac-form-error" role="alert">{error}</div> : null}
            </form>
          )}
        </Modal>
      ) : null}

      {editTarget ? (
        <Modal
          title="Edit client access live"
          subtitle={editTarget.email || editTarget.name}
          onClose={() => setEditTarget(null)}
          footer={(
            <>
              <button type="button" className="ac-btn ac-btn--quiet" onClick={() => setEditTarget(null)}>Cancel</button>
              <button type="submit" form="ac-edit-client" className="ac-btn ac-btn--gold" disabled={busy}>{busy ? 'Saving…' : 'Save & Sync Live'}</button>
            </>
          )}
        >
          <form id="ac-edit-client" className="ac-form" onSubmit={submitEdit}>
            <div className="ac-form-row">
              <Field label="Active plan">
                <select value={editForm.plan} onChange={(e) => setEditForm((f) => ({ ...f, plan: e.target.value }))}>
                  {PLAN_OPTIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                </select>
              </Field>
              <Field label="Paid scrapes left">
                <input type="number" min="0" value={editForm.scrapesRemaining} onChange={(e) => setEditForm((f) => ({ ...f, scrapesRemaining: Math.max(0, Number(e.target.value) || 0) }))} />
              </Field>
            </div>
            <div className="ac-form-row">
              <Field label="Trial client scrapes">
                <input type="number" min="0" value={editForm.clientSearchesRemaining} onChange={(e) => setEditForm((f) => ({ ...f, clientSearchesRemaining: Math.max(0, Number(e.target.value) || 0) }))} />
              </Field>
              <Field label="Trial master scrapes">
                <input type="number" min="0" value={editForm.masterSampleSearchesRemaining} onChange={(e) => setEditForm((f) => ({ ...f, masterSampleSearchesRemaining: Math.max(0, Number(e.target.value) || 0) }))} />
              </Field>
            </div>
            <Field label="Credits">
              <input type="number" min="0" step="100" value={editForm.credits} onChange={(e) => setEditForm((f) => ({ ...f, credits: Math.max(0, Number(e.target.value) || 0) }))} />
            </Field>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5, fontWeight: 700 }}>
              <input type="checkbox" checked={editForm.deviceTrialBlocked} onChange={(e) => setEditForm((f) => ({ ...f, deviceTrialBlocked: e.target.checked }))} />
              Device trial exhausted lock
            </label>
          </form>
        </Modal>
      ) : null}

      {reset ? (
        <Modal
          title="Password reset code"
          subtitle={reset.client?.name || reset.client?.email}
          onClose={() => setReset(null)}
          footer={<button type="button" className="ac-btn ac-btn--gold" onClick={() => setReset(null)}>Close</button>}
        >
          <div className="ac-created">
            <span className="ac-created-icon ac-created-icon--gold"><KeyRound size={20} /></span>
            <h4>One-time code</h4>
            <p>Valid for 15 minutes. The client enters it on the sign-in screen to set a new password.</p>
            <div className="ac-credential">
              <span><small>Reset code</small><strong className="ac-code">{reset.code || 'Unavailable'}</strong></span>
              <button type="button" className="ac-icon-btn" onClick={() => copy(reset.code || '', 'reset')} aria-label="Copy reset code">
                {copied === 'reset' ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
