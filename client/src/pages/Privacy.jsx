import React from 'react';
import { Lock } from 'lucide-react';
import LegalDocumentPage from '@shared/pages/LegalDocumentPage';
import { PRIVACY_SECTIONS } from '@shared/data/legal/privacyDpaData';

export default function Privacy() {
  return (
    <LegalDocumentPage
      title="Privacy Policy & Public Data Architecture"
      seoTitle="Privacy Policy (11 Sovereign Countries: IN DPDP, US CCPA, UK/EU GDPR, CA PIPEDA, SG PDPA) | Scraper"
      seoDescription="Transparent zero-SPDI Privacy Policy for Scraper across 11 countries (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG): publicly made-available commercial business data, Grievance Officer, and 48-hour opt-out."
      path="/privacy"
      subtitle="How Scraper handles subscriber accounts, local browser RAM storage, publicly available commercial data, and 48-hour delisting rights across all 11 sovereign nations."
      icon={Lock}
      accentBg="#eff6ff"
      accentColor="#0369a1"
      sections={PRIVACY_SECTIONS}
    />
  );
}
