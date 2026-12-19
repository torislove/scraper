import React from 'react';
import { Scale } from 'lucide-react';
import LegalDocumentPage from '@shared/pages/LegalDocumentPage';
import { TERMS_SECTIONS } from '@shared/data/legal/termsData';

export default function Terms() {
  return (
    <LegalDocumentPage
      title="Terms of Service & 11-Country Compliance"
      seoTitle="Terms of Service (11 Sovereign Countries: IN, US, UK, AU, UAE, CA, DE, FR, IE, NZ, SG) | Scraper"
      seoDescription="Binding B2B Terms of Service for Scraper: neutral public open-web Data Processor terms, 11-country statutory compliance (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG), indemnification, and liability cap."
      path="/terms"
      subtitle="Binding B2B terms governing public open-web indexing, Data Processor vs. Controller boundaries, indemnification, and statutory compliance across all 11 countries."
      icon={Scale}
      accentBg="#ecfdf5"
      accentColor="#047857"
      sections={TERMS_SECTIONS}
    />
  );
}
