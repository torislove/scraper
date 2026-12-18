import React, { useState } from 'react';
import { Smartphone, Phone, Mail, Copy, Check, Globe2, ExternalLink } from 'lucide-react';
import { getAllDisplayPhones, resolveLeadCountry } from '../../../utils/phoneClassify';
import { Social3DIcon } from '../icons/Social3DIcons';

const CARD_STYLE = {
  padding: 14, borderRadius: 14, background: '#0b1220',
  border: '1px solid rgba(255,255,255,0.09)',
  boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.05), 0 8px 20px -14px rgba(0,0,0,0.8)',
  display: 'flex', flexDirection: 'column', gap: 6
};

const LABEL_STYLE = {
  fontSize: 10, fontWeight: 800, color: '#94a3b8', textTransform: 'uppercase',
  letterSpacing: '0.07em', display: 'inline-flex', alignItems: 'center', gap: 5
};

export default function DossierContactTelemetry({ vendor, country = 'IN' }) {
  const [copiedKey, setCopiedKey] = useState('');
  if (!vendor) return null;

  const effectiveCc = resolveLeadCountry(vendor, country);
  const dual = getAllDisplayPhones(vendor, effectiveCc);
  const copyText = (text, key) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const distinctPhones = Array.isArray(dual?.all) && dual.all.length > 0
    ? dual.all
    : [];

  const emails = Array.from(new Set([
    vendor.email, ...(Array.isArray(vendor.emails) ? vendor.emails : [])
  ].filter(Boolean)));

  const websiteUrl = vendor.website ? (vendor.website.startsWith('http') ? vendor.website : `https://${vendor.website}`) : '';
  const socials = [
    vendor.instagram && { platform: 'instagram', label: 'Instagram', url: vendor.instagram, stat: vendor.instagramFollowers },
    vendor.facebook && { platform: 'facebook', label: 'Facebook', url: vendor.facebook, stat: vendor.facebookFollowers },
    vendor.linkedin && { platform: 'linkedin', label: 'LinkedIn', url: vendor.linkedin, stat: vendor.linkedinFollowers },
    vendor.youtube && { platform: 'youtube', label: 'YouTube', url: vendor.youtube, stat: vendor.youtubeSubscribers },
    vendor.tiktok && { platform: 'tiktok', label: 'TikTok', url: vendor.tiktok, stat: vendor.tiktokFollowers },
    vendor.twitter && { platform: 'twitter', label: 'X / Twitter', url: vendor.twitter, stat: null }
  ].filter(Boolean);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {/* Telephony 2-Column Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div style={CARD_STYLE}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <span style={LABEL_STYLE}><Smartphone size={13} color="#34d399" /> Primary Mobile</span>
            {dual.mobile && <span style={{ fontSize: 9.5, fontWeight: 800, padding: '1px 6px', borderRadius: 6, background: 'rgba(16,185,129,0.16)', border: '1px solid rgba(52,211,153,0.34)', color: '#6ee7b7' }}>MOB</span>}
          </div>
          {dual.mobile ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <a href={dual.mobile.callUrl} className="lp-tabular" style={{ fontSize: 13.5, fontWeight: 800, color: '#f8fafc', textDecoration: 'none' }}>{dual.mobile.display}</a>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                {dual.mobile.whatsappUrl && (
                  <a href={dual.mobile.whatsappUrl} target="_blank" rel="noreferrer" title="WhatsApp Chat"><Social3DIcon platform="whatsapp" size={20} /></a>
                )}
                <button type="button" onClick={() => copyText(dual.mobile.display, 'mob')} style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#060b14', borderRadius: 7, padding: 5, cursor: 'pointer' }}>
                  {copiedKey === 'mob' ? <Check size={12} color="#34d399" /> : <Copy size={12} color="#94a3b8" />}
                </button>
              </div>
            </div>
          ) : (
            <span style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>No mobile indexed</span>
          )}
        </div>

        <div style={CARD_STYLE}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
            <span style={LABEL_STYLE}><Phone size={13} color="#38bdf8" /> Landline / STD</span>
            {dual.landline && <span style={{ fontSize: 9.5, fontWeight: 800, padding: '1px 6px', borderRadius: 6, background: 'rgba(6,182,212,0.16)', border: '1px solid rgba(56,189,248,0.34)', color: '#67e8f9' }}>STD</span>}
          </div>
          {dual.landline ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <a href={dual.landline.callUrl} className="lp-tabular" style={{ fontSize: 13.5, fontWeight: 800, color: '#f8fafc', textDecoration: 'none' }}>{dual.landline.display}</a>
              <button type="button" onClick={() => copyText(dual.landline.display, 'land')} style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#060b14', borderRadius: 7, padding: 5, cursor: 'pointer' }}>
                {copiedKey === 'land' ? <Check size={12} color="#34d399" /> : <Copy size={12} color="#94a3b8" />}
              </button>
            </div>
          ) : (
            <span style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>No landline listed</span>
          )}
        </div>
      </div>

      {distinctPhones.length > 1 && (
        <div style={{ ...CARD_STYLE, padding: '10px 14px' }}>
          <div style={{ ...LABEL_STYLE, marginBottom: 6 }}>All Extracted Phones ({distinctPhones.length})</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {distinctPhones.map((ph, idx) => (
              <button
                key={ph.display || idx}
                type="button"
                onClick={() => copyText(ph.display, `allp-${idx}`)}
                style={{
                  padding: '4px 9px', borderRadius: 8, background: 'var(--sc-surface-2)',
                  border: '1px solid rgba(15,23,42,0.1)', fontSize: 11.5,
                  fontWeight: 700, color: 'var(--sc-ink-2)', cursor: 'pointer',
                  display: 'inline-flex', alignItems: 'center', gap: 6
                }}
              >
                <span style={{
                  fontSize: 9, fontWeight: 800, padding: '1px 5px', borderRadius: 4,
                  background: ph.isMobile ? '#ecfdf5' : '#f0f9ff',
                  color: ph.isMobile ? '#047857' : '#0369a1'
                }}>
                  {ph.isMobile ? 'MOB' : 'STD'}
                </span>
                <span className="lp-tabular">{ph.display}</span>
                {copiedKey === `allp-${idx}` ? <Check size={11} color="#059669" /> : <Copy size={11} color="#94a3b8" />}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Website & Emails */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div style={CARD_STYLE}>
          <div style={LABEL_STYLE}><Globe2 size={13} color="#38bdf8" /> Official Website</div>
          {websiteUrl ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <a href={websiteUrl} target="_blank" rel="noreferrer" style={{ fontSize: 12, fontWeight: 700, color: '#7dd3fc', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {websiteUrl.replace(/^https?:\/\/(www\.)?/i, '').split('/')[0]}
              </a>
              <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                <a href={websiteUrl} target="_blank" rel="noreferrer" style={{ padding: 5, borderRadius: 7, background: 'rgba(6,182,212,0.16)', color: '#67e8f9' }}><ExternalLink size={12} /></a>
                <button type="button" onClick={() => copyText(websiteUrl, 'web')} style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#060b14', borderRadius: 7, padding: 5, cursor: 'pointer' }}>
                  {copiedKey === 'web' ? <Check size={12} color="#34d399" /> : <Copy size={12} color="#94a3b8" />}
                </button>
              </div>
            </div>
          ) : (
            <span style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>No website listed</span>
          )}
        </div>

        <div style={CARD_STYLE}>
          <div style={LABEL_STYLE}><Mail size={13} color="#fbbf24" /> Business Email{emails.length > 1 ? `s (${emails.length})` : ''}</div>
          {emails.length > 0 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {emails.map((em, i) => (
                <div key={em} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 4 }}>
                  <a href={`mailto:${em}`} style={{ fontSize: 12, fontWeight: 700, color: '#f8fafc', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{em}</a>
                  <button type="button" onClick={() => copyText(em, `em-${i}`)} style={{ border: '1px solid rgba(255,255,255,0.12)', background: '#060b14', borderRadius: 7, padding: 4, cursor: 'pointer', flexShrink: 0 }}>
                    {copiedKey === `em-${i}` ? <Check size={11} color="#34d399" /> : <Copy size={11} color="#94a3b8" />}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <span style={{ fontSize: 12, color: '#64748b', fontStyle: 'italic' }}>No email indexed</span>
          )}
        </div>
      </div>

      {/* 3D Social Profiles Grid */}
      {socials.length > 0 && (
        <div style={CARD_STYLE}>
          <div style={{ ...LABEL_STYLE, marginBottom: 8 }}>Social &amp; Media Profiles ({socials.length})</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 8 }}>
            {socials.map((s) => (
              <a
                key={s.platform}
                href={s.url}
                target="_blank"
                rel="noreferrer"
                style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 12, background: 'var(--sc-surface-2)', border: '1px solid rgba(15,23,42,0.08)', textDecoration: 'none', color: 'var(--sc-ink)' }}
              >
                <Social3DIcon platform={s.platform} size={24} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, fontWeight: 800 }}>{s.label}</div>
                  {s.stat && <div style={{ fontSize: 10.5, color: 'var(--sc-ink-muted)' }}>{s.stat} followers</div>}
                </div>
                <ExternalLink size={12} color="#94a3b8" style={{ marginLeft: 'auto', flexShrink: 0 }} />
              </a>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
