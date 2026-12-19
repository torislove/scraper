import React from 'react';
import GlobeBrandLoader from '@shared/ui/GlobeBrandLoader';

export default function ThreeLoadingScreen({
  message = 'Syncing Lead Telemetry…',
  subMessage = 'Loading verified mobiles, emails & zone coverage across 5 countries',
  fullScreen = false
}) {
  if (fullScreen) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md">
        <GlobeBrandLoader message={message} subMessage={subMessage} />
      </div>
    );
  }

  return <GlobeBrandLoader compact message={message} subMessage={subMessage} />;
}
