import React, { useRef } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CreditCard, Globe2, Sparkles, X } from 'lucide-react';
import { Layers3DIcon, RocketVault3DIcon } from '../ui/Sculpted3DIcons';

const PRIMARY = [
  { to: '/folders', label: 'Saved leads', description: 'Review running or completed sweeps & export.', Icon3D: RocketVault3DIcon },
  { to: '/share', label: 'Share contacts', description: 'Publish private contact pages for your team.', Icon3D: Layers3DIcon }
];

const MORE = [
  { to: '/pricing', label: 'Plans and credits', description: 'Compare Client & Master capacity.', icon: CreditCard },
  { to: '/why-us', label: 'How Scraper works', description: 'Explore zone coverage across 5 countries.', icon: Sparkles },
  { to: '/contacts', label: 'Contacts portal', description: 'Open the shared contacts directory.', icon: Globe2 }
];

function tiltPill(e) {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const px = (e.clientX - r.left) / r.width;
  const py = (e.clientY - r.top) / r.height;
  el.style.transform = `perspective(700px) rotateX(${((0.5 - py) * 9).toFixed(2)}deg) rotateY(${((px - 0.5) * 9).toFixed(2)}deg) translateY(-3px)`;
}

function resetPill(e) {
  e.currentTarget.style.transform = '';
}

export default function LandingWorkspaceActions({ onOpenOverview }) {
  const moreDialog = useRef(null);
  return (
    <div className="landing-actions">
      <div className="landing-actions__heading">
        <span>After your search</span>
        <div>
          <button type="button" onClick={onOpenOverview} aria-haspopup="dialog">How it works <ArrowRight size={13} /></button>
          <button type="button" onClick={() => moreDialog.current.showModal()} aria-haspopup="dialog">More tools <ArrowRight size={13} /></button>
        </div>
      </div>

      <div className="landing-actions__grid" aria-label="Workspace actions">
        {PRIMARY.map(({ to, label, description, Icon3D }) => (
          <Link
            to={to}
            className="landing-actions__card sc-dock-3d"
            key={to}
            onPointerMove={tiltPill}
            onPointerLeave={resetPill}
          >
            <Icon3D size={36} />
            <span className="landing-actions__copy">
              <strong>{label}</strong>
              <small>{description}</small>
            </span>
            <ArrowRight className="landing-actions__arrow" size={16} />
          </Link>
        ))}
      </div>

      <dialog className="landing-actions__dialog" ref={moreDialog} aria-label="More Scraper tools">
        <header>
          <strong>Explore Scraper</strong>
          <button type="button" onClick={() => moreDialog.current.close()} aria-label="Close more tools"><X size={18} /></button>
        </header>
        <div>
          {MORE.map(({ to, label, description, icon: Icon }) => (
            <Link to={to} key={to} onClick={() => moreDialog.current.close()}>
              <Icon size={18} />
              <span><strong>{label}</strong><small>{description}</small></span>
              <ArrowRight size={15} />
            </Link>
          ))}
        </div>
      </dialog>
    </div>
  );
}
