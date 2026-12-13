import React, { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Save, Tag, Globe } from 'lucide-react';
import { adminFetch } from '../apiConfig';

const COUNTRIES = ['IN', 'US', 'GB', 'AU', 'AE', 'CA', 'EU', 'SG', 'NZ', 'BR', 'ZA', 'SA'];

export default function DevApiPricingControl() {
  const [country, setCountry] = useState('IN');
  const [rates, setRates] = useState({ clientDay: 1499, clientWeek: 6999, masterDay: 3499, masterWeek: 14999 });
  const [offer, setOffer] = useState({ active: false, label: '', code: '', discountPercent: 0, flatDiscount: 0 });
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (cc) => {
    try {
      const res = await adminFetch(`/api/admin/api-pricing?country=${encodeURIComponent(cc)}`);
      const data = await res.json();
      if (!data?.ok) return;
      const plans = data.preview?.plans || [];
      const byId = Object.fromEntries(plans.map((p) => [p.id, p]));
      setRates({
        clientDay: byId.api_client_day?.originalPrice || byId.api_client_day?.price || 1499,
        clientWeek: byId.api_client_week?.originalPrice || byId.api_client_week?.price || 6999,
        masterDay: byId.api_master_day?.originalPrice || byId.api_master_day?.price || 3499,
        masterWeek: byId.api_master_week?.originalPrice || byId.api_master_week?.price || 14999
      });
      if (data.overrides?.offer) {
        setOffer({
          active: Boolean(data.overrides.offer.active),
          label: data.overrides.offer.label || '',
          code: data.overrides.offer.code || '',
          discountPercent: Number(data.overrides.offer.discountPercent || 0),
          flatDiscount: Number(data.overrides.offer.flatDiscount || 0)
        });
      }
    } catch (_) {}
  }, []);

  useEffect(() => { load(country); }, [country, load]);

  const save = async () => {
    setSaving(true);
    try {
      const res = await adminFetch('/api/admin/api-pricing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previewCountry: country,
          countryRates: { [country]: rates },
          offer
        })
      });
      const data = await res.json();
      if (!data?.ok) throw new Error(data?.error || 'Could not save Developer API pricing');
      toast.success(`Developer API Day/Week pricing & offers saved live for ${country}!`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  const numInput = (label, key) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12, color: '#334155', fontWeight: 600 }}>
      {label}
      <input
        type="number"
        min={1}
        value={rates[key]}
        onChange={(e) => setRates((prev) => ({ ...prev, [key]: Math.max(1, Number(e.target.value) || 0) }))}
        style={{ padding: '7px 10px', borderRadius: 10, border: '1px solid #cbd5e1', fontWeight: 700, color: '#0f172a' }}
      />
    </label>
  );

  return (
    <section style={{ background: '#ffffff', border: '1px solid #e2e8f0', borderRadius: 16, padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <strong style={{ fontSize: 14, color: '#0f172a', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <Globe size={15} /> Developer API Day & Week Pricing + Live Offers (All Countries)
          </strong>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>
            Changes update <code>/api/v1/pricing</code> and the Developer Portal immediately.
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <select
            value={country}
            onChange={(e) => setCountry(e.target.value)}
            style={{ padding: '7px 10px', borderRadius: 10, border: '1px solid #cbd5e1', fontWeight: 700 }}
          >
            {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <button
            type="button"
            onClick={save}
            disabled={saving}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 14px', borderRadius: 10, border: 'none', background: '#0284c7', color: '#fff', fontWeight: 700, cursor: 'pointer' }}
          >
            <Save size={14} /> {saving ? 'Saving...' : 'Save Live API Pricing'}
          </button>
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {numInput(`Client Day (${country})`, 'clientDay')}
        {numInput(`Client Week (${country})`, 'clientWeek')}
        {numInput(`Master Day (${country})`, 'masterDay')}
        {numInput(`Master Week (${country})`, 'masterWeek')}
      </div>

      <div style={{ borderTop: '1px solid #f1f5f9', paddingTop: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: '#0f172a' }}>
          <input
            type="checkbox"
            checked={offer.active}
            onChange={(e) => setOffer((prev) => ({ ...prev, active: e.target.checked }))}
          />
          <Tag size={13} /> Enable Live Discount Offer
        </label>
        <input
          type="text"
          placeholder="Offer label (e.g. LAUNCH 25% OFF)"
          value={offer.label}
          onChange={(e) => setOffer((prev) => ({ ...prev, label: e.target.value }))}
          style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 12, minWidth: 200 }}
        />
        <input
          type="text"
          placeholder="Promo code"
          value={offer.code}
          onChange={(e) => setOffer((prev) => ({ ...prev, code: e.target.value.toUpperCase() }))}
          style={{ padding: '6px 10px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 12, width: 120 }}
        />
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
          % Off
          <input
            type="number"
            min={0}
            max={90}
            value={offer.discountPercent}
            onChange={(e) => setOffer((prev) => ({ ...prev, discountPercent: Math.max(0, Math.min(90, Number(e.target.value) || 0)) }))}
            style={{ padding: '6px 8px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 12, width: 68 }}
          />
        </label>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, fontWeight: 600 }}>
          Flat Off
          <input
            type="number"
            min={0}
            value={offer.flatDiscount}
            onChange={(e) => setOffer((prev) => ({ ...prev, flatDiscount: Math.max(0, Number(e.target.value) || 0) }))}
            style={{ padding: '6px 8px', borderRadius: 10, border: '1px solid #cbd5e1', fontSize: 12, width: 84 }}
          />
        </label>
      </div>
    </section>
  );
}
