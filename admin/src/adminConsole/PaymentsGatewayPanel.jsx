import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { CheckCircle2, Copy, CreditCard, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { adminFetch } from '../apiConfig';

function ModeBadge({ mode }) {
  const styles = mode === 'live'
    ? { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0', label: 'LIVE READY' }
    : mode === 'test'
      ? { bg: '#fffbeb', color: '#b45309', border: '#fde68a', label: 'TEST MODE' }
      : { bg: '#fff1f2', color: '#be123c', border: '#fecdd3', label: 'MISSING ENV' };
  return (
    <span style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 8px', borderRadius: 999, background: styles.bg, color: styles.color, border: `1px solid ${styles.border}` }}>
      {styles.label}
    </span>
  );
}

export default function PaymentsGatewayPanel() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetch('/api/admin/payments/overview');
      const json = await res.json();
      if (res.ok && json?.ok) setData(json);
    } catch (_) {
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const copyText = async (txt, label) => {
    try {
      await navigator.clipboard.writeText(txt);
      toast.success(`${label} copied.`);
    } catch (_) {
      toast.error('Copy failed.');
    }
  };

  const rzp = data?.razorpay || { configured: false, mode: 'missing', webhookUrl: '' };
  const stripe = data?.stripe || { configured: false, mode: 'missing', webhookUrl: '' };
  const stats = data?.stats || { totalPaidOrders: 0, pendingOrders: 0, promoRedemptions: 0, totalRevenueByCurrency: {} };
  const orders = Array.isArray(data?.recentOrders) ? data.recentOrders : [];

  return (
    <div style={{ background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 16, padding: 18, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
        <strong style={{ fontSize: 15, display: 'inline-flex', alignItems: 'center', gap: 7, color: '#0f172a' }}>
          <CreditCard size={16} color="#0284c7" /> Razorpay &amp; Stripe Payment Readiness
        </strong>
        <button type="button" onClick={load} disabled={loading} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px', borderRadius: 9, border: '1px solid #cbd5e1', background: '#ffffff', color: '#0f172a', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
          <RefreshCw size={13} /> {loading ? 'Checking...' : 'Refresh Status'}
        </button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
        {[
          { title: 'Razorpay (India · UPI / QR / Cards)', gw: rzp, envHint: 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET' },
          { title: 'Stripe (Global · US / UK / AU / AE)', gw: stripe, envHint: 'STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET' }
        ].map(({ title, gw, envHint }) => (
          <div key={title} style={{ border: '1px solid #e2e8f0', borderRadius: 12, padding: 12, background: '#f8fafc', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 800, color: '#0f172a' }}>{title}</span>
              <ModeBadge mode={gw.mode} />
            </div>
            <div style={{ fontSize: 11.5, color: '#334155', display: 'flex', alignItems: 'center', gap: 6 }}>
              {gw.configured ? <CheckCircle2 size={13} color="#059669" /> : <ShieldAlert size={13} color="#be123c" />}
              <span>{gw.configured ? `Credentials active${gw.keyIdMasked ? ` (${gw.keyIdMasked})` : ''}` : `Set SkyRainCloud VPS env: ${envHint}`}</span>
            </div>
            <div style={{ fontSize: 11.5, color: '#334155', display: 'flex', alignItems: 'center', gap: 6 }}>
              {gw.webhookSecretConfigured ? <ShieldCheck size={13} color="#059669" /> : <ShieldAlert size={13} color="#d97706" />}
              <span>Webhook Secret: {gw.webhookSecretConfigured ? 'Verified' : 'Not configured'}</span>
            </div>
            {gw.webhookUrl && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                <code style={{ flex: 1, fontSize: 10.5, background: '#ffffff', border: '1px solid #cbd5e1', borderRadius: 7, padding: '4px 7px', color: '#0f172a', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {gw.webhookUrl}
                </code>
                <button type="button" onClick={() => copyText(gw.webhookUrl, 'Webhook URL')} style={{ padding: '4px 8px', borderRadius: 7, border: '1px solid #cbd5e1', background: '#ffffff', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700 }}>
                  <Copy size={11} /> Copy
                </button>
              </div>
            )}
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, fontWeight: 700, color: '#0f172a' }}>
        <span style={{ padding: '5px 10px', borderRadius: 9, background: '#ecfdf5', border: '1px solid #a7f3d0', color: '#047857' }}>Paid Orders: {stats.totalPaidOrders}</span>
        <span style={{ padding: '5px 10px', borderRadius: 9, background: '#f8fafc', border: '1px solid #e2e8f0' }}>Pending: {stats.pendingOrders}</span>
        <span style={{ padding: '5px 10px', borderRadius: 9, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8' }}>Promo Redemptions: {stats.promoRedemptions}</span>
        {Object.entries(stats.totalRevenueByCurrency || {}).map(([cur, amt]) => (
          <span key={cur} style={{ padding: '5px 10px', borderRadius: 9, background: '#fffbeb', border: '1px solid #fde68a', color: '#92400e' }}>
            {cur}: {Number(amt).toLocaleString()}
          </span>
        ))}
      </div>

      {orders.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11.5 }}>
            <thead>
              <tr style={{ borderBottom: '1px solid #e2e8f0', textAlign: 'left', color: '#475569' }}>
                <th style={{ padding: '6px 8px' }}>Order</th>
                <th style={{ padding: '6px 8px' }}>Gateway</th>
                <th style={{ padding: '6px 8px' }}>Plan</th>
                <th style={{ padding: '6px 8px' }}>Amount</th>
                <th style={{ padding: '6px 8px' }}>Promo</th>
                <th style={{ padding: '6px 8px' }}>Status</th>
              </tr>
            </thead>
            <tbody>
              {orders.slice(0, 15).map((o) => (
                <tr key={o.order_id} style={{ borderBottom: '1px solid #f1f5f9' }}>
                  <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{o.order_id}</td>
                  <td style={{ padding: '6px 8px', textTransform: 'capitalize' }}>{o.gateway}</td>
                  <td style={{ padding: '6px 8px', fontWeight: 700 }}>{o.plan_id}</td>
                  <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{o.currency} {(Number(o.amount_minor || 0) / 100).toLocaleString()}</td>
                  <td style={{ padding: '6px 8px' }}>{o.promo_code || '—'}</td>
                  <td style={{ padding: '6px 8px', fontWeight: 700, color: o.status === 'paid' ? '#059669' : '#d97706' }}>{o.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
