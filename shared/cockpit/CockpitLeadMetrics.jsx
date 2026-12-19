import React from 'react';
import { Users, MessageCircle, Phone, Mail, ChevronUp, ChevronDown } from 'lucide-react';
import StatTile from '../ui/StatTile';

export default function CockpitLeadMetrics({
  metrics = {},
  scanning = false,
  progress = null,
  expanded = true,
  onToggle,
  filters = {},
  onFilterChange,
  onResetFilters
}) {
  const totalLeads = Math.max(Number(metrics.total || 0), scanning ? Number(progress?.vendorsFound || 0) : 0);
  const phonesTotal = Math.max(Number(metrics.withPhone || 0), scanning ? Number(progress?.phonesFound || 0) : 0);
  const mobilesTotal = Math.max(Number(metrics.mobiles || 0), scanning ? Number(progress?.mobilesFound || 0) : 0);
  const emailsTotal = Math.max(Number(metrics.emails || 0), scanning ? Number(progress?.emailsFound || 0) : 0);
  const websitesTotal = Number(metrics.websites || 0);
  const landlinesTotal = Number(metrics.landlines || 0);
  const whatsappsTotal = Number(metrics.whatsapps || 0);
  const filteredCount = Number(metrics.filtered || 0);

  const phonePct = totalLeads > 0 ? Math.min(100, Math.round((phonesTotal / totalLeads) * 100)) : Number(metrics.phoneRate || 0);
  const waPct = phonesTotal > 0 ? Math.min(100, Math.round((whatsappsTotal / phonesTotal) * 100)) : (totalLeads > 0 ? Math.round((mobilesTotal / totalLeads) * 100) : 0);
  const emailPct = websitesTotal > 0 ? Math.min(100, Math.round((emailsTotal / websitesTotal) * 100)) : (totalLeads > 0 ? Math.round((emailsTotal / totalLeads) * 100) : 0);
  const doneZones = Number(progress?.overallCompletedMandals ?? progress?.current ?? 0);
  const totalZones = Number(progress?.totalMandalsAcrossAll ?? progress?.total ?? 0);
  const sweepPct = totalZones > 0 ? Math.min(100, Math.round((doneZones / totalZones) * 100)) : (totalLeads > 0 ? 100 : 0);

  const hasQuickFilter = Boolean(filters?.phoneOnly || filters?.whatsAppOnly || filters?.emailOnly);

  return (
    <div className="cc-metrics-wrap" data-guide-target="lead-metrics">
      {expanded && (
        <div className="lp-cockpit-stats-grid cc-kpi-grid">
          <StatTile
            label="Extracted Leads"
            value={totalLeads}
            sub={totalZones > 0 ? `${filteredCount.toLocaleString()} shown · ${doneZones}/${totalZones} zones` : `${filteredCount.toLocaleString()} matching filters`}
            icon={Users}
            tone="gold"
            pulse={scanning}
            pct={sweepPct}
            badge={scanning ? 'LIVE' : (hasQuickFilter ? 'CLEAR' : '')}
            active={!hasQuickFilter && totalLeads > 0}
            onClick={hasQuickFilter && onResetFilters ? onResetFilters : undefined}
          />
          <StatTile
            label="Phone Contacts"
            value={phonesTotal}
            sub={`${mobilesTotal.toLocaleString()} Mob · ${landlinesTotal.toLocaleString()} STD`}
            icon={Phone}
            tone="emerald"
            pct={phonePct}
            active={Boolean(filters?.phoneOnly)}
            badge={filters?.phoneOnly ? 'FILTERED' : ''}
            onClick={onFilterChange ? () => onFilterChange('phoneOnly', !filters?.phoneOnly) : undefined}
          />
          <StatTile
            label="WhatsApp Direct"
            value={mobilesTotal}
            sub={`${whatsappsTotal.toLocaleString()} direct chat links`}
            icon={MessageCircle}
            tone="sapphire"
            pct={waPct}
            active={Boolean(filters?.whatsAppOnly)}
            badge={filters?.whatsAppOnly ? 'FILTERED' : ''}
            onClick={onFilterChange ? () => onFilterChange('whatsAppOnly', !filters?.whatsAppOnly) : undefined}
          />
          <StatTile
            label="Emails & Websites"
            value={emailsTotal}
            sub={`${websitesTotal.toLocaleString()} business websites`}
            icon={Mail}
            tone="gold"
            pct={emailPct}
            active={Boolean(filters?.emailOnly)}
            badge={filters?.emailOnly ? 'FILTERED' : ''}
            onClick={onFilterChange ? () => onFilterChange('emailOnly', !filters?.emailOnly) : undefined}
          />
        </div>
      )}
      {typeof onToggle === 'function' && (
        <div className="cc-metrics-foot">
          <button type="button" onClick={onToggle} aria-expanded={expanded} className="cc-metrics-toggle">
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            <span>{expanded ? 'Collapse KPIs' : 'Show Metrics'}</span>
          </button>
          {!expanded && totalLeads > 0 && (
            <span className="cc-metrics-hint" style={{ color: '#cbd5e1', fontWeight: 700 }}>
              {totalLeads.toLocaleString()} Leads · {mobilesTotal.toLocaleString()} Mob · {emailsTotal.toLocaleString()} Email · {websitesTotal.toLocaleString()} Web
            </span>
          )}
          {expanded && onFilterChange && (
            <span className="cc-metrics-hint">Click any metric card to filter table</span>
          )}
        </div>
      )}
    </div>
  );
}
