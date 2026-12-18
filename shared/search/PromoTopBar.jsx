import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import toast from '../ui/toast';
import { Tag, Copy, Check, Sparkles, ArrowRight, X } from 'lucide-react';
import { API_URL } from '../utils/apiConfig';

const MARKET_NAMES = { IN: 'India', US: 'US', GB: 'UK', AU: 'Australia', AE: 'UAE' };

export default function PromoTopBar({ country = 'IN' }) {
  const cc = String(country || 'IN').toUpperCase();
  const [promos, setPromos] = useState([]);
  const [offerBanner, setOfferBanner] = useState(null);
  const [freeQuota, setFreeQuota] = useState({ clientScrapes: 1, masterScrapes: 1 });
  const [codeInput, setCodeInput] = useState('');
  const [copiedCode, setCopiedCode] = useState('');
  const [redeeming, setRedeeming] = useState(false);
  const [dismissed, setDismissed] = useState(() => {
    try { return sessionStorage.getItem('sc_promo_dismissed') === '1'; } catch (_) { return false; }
  });

  useEffect(() => {
    let alive = true;
    fetch(`${API_URL}/public/promos?country=${encodeURIComponent(cc)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive || !d?.ok) return;
        setPromos(Array.isArray(d.promos) ? d.promos : []);
        setOfferBanner(d.offerBanner || null);
        if (d.freeQuota) setFreeQuota(d.freeQuota);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [cc]);

  const featured = promos[0] || (offerBanner?.enabled && offerBanner?.couponCode ? {
    code: offerBanner.couponCode,
    headline: offerBanner.headline || `${offerBanner.discountPct}% Off`,
    discountPct: offerBanner.discountPct || 0
  } : null);

  const handleCopy = (code) => {
    navigator.clipboard?.writeText(code);
    setCodeInput(code);
    setCopiedCode(code);
    toast.success(`Promo ${code} copied & ready!`);
    setTimeout(() => setCopiedCode(''), 1500);
  };

  const handleRedeem = async (e) => {
    e.preventDefault();
    const target = (codeInput || featured?.code || '').trim().toUpperCase();
    if (!target || redeeming) return;
    setRedeeming(true);
    try {
      const raw = localStorage.getItem('scraper.session.v1') || sessionStorage.getItem('scraper.session.v1');
      const token = raw ? JSON.parse(raw)?.token : '';
      const res = await fetch(`${API_URL}/promo/redeem`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ code: target, country: cc })
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) throw new Error(data?.error || 'Invalid promo code');
      try { sessionStorage.setItem('lp_active_promo', JSON.stringify(data)); } catch (_) {}
      const parts = [];
      if (data.discountPct > 0) parts.push(`${data.discountPct}% discount`);
      if (data.bonusClientScrapes > 0) parts.push(`+${data.bonusClientScrapes} Client scrape(s)`);
      if (data.bonusMasterScrapes > 0) parts.push(`+${data.bonusMasterScrapes} Master scrape(s)`);
      toast.success(`Promo ${data.code} active (${parts.join(' · ') || data.headline})`);
    } catch (err) {
      toast.error(err.message || 'Could not apply promo code');
    } finally {
      setRedeeming(false);
    }
  };

  if (dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    try { sessionStorage.setItem('sc_promo_dismissed', '1'); } catch (_) {}
  };

  return (
    <div className="sc-promo-bar">
      <div className="sc-promo-bar__left">
        <span className="sc-promo-bar__quota">
          <Sparkles size={12} color="#fbbf24" /> {freeQuota.clientScrapes ?? 5} Free Client Cities + {freeQuota.masterScrapes ?? 1} Master
        </span>
        {featured && (
          <>
            <span className="sc-promo-bar__sep">·</span>
            <span className="sc-promo-bar__deal">
              <Tag size={11} color="#34d399" /> {MARKET_NAMES[cc] || cc}: {featured.headline}
            </span>
            <button type="button" onClick={() => handleCopy(featured.code)} className="sc-promo-bar__code">
              {featured.code} {copiedCode === featured.code ? <Check size={10} color="#34d399" /> : <Copy size={10} />}
            </button>
          </>
        )}
      </div>

      <form onSubmit={handleRedeem} className="sc-promo-bar__form">
        <input
          id="promo-top-bar-code"
          name="promoTopBarCode"
          value={codeInput}
          onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
          placeholder={featured ? featured.code : 'Promo'}
          aria-label="Promo code"
          className="sc-promo-bar__input"
        />
        <button type="submit" disabled={redeeming} className="sc-promo-bar__apply">
          {redeeming ? '…' : 'Apply'}
        </button>
        <Link to={`/pricing?country=${encodeURIComponent(cc)}`} className="sc-promo-bar__plans">
          Plans <ArrowRight size={11} />
        </Link>
        <button type="button" onClick={handleDismiss} aria-label="Dismiss promo bar" className="sc-promo-bar__close">
          <X size={12} />
        </button>
      </form>
    </div>
  );
}
