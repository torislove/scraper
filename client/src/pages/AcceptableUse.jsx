import React from 'react';
import { ShieldAlert } from 'lucide-react';
import LegalDocumentPage from '@shared/pages/LegalDocumentPage';
import { AUP_SECTIONS } from '@shared/data/legal/aupRefundOptOutData';

export default function AcceptableUse() {
  return (
    <LegalDocumentPage
      title="Acceptable Use, Anti-Spam & Telemarketing Policy"
      seoTitle="Acceptable Use & 11-Country Anti-Spam Rules (TRAI DND, TCPA, PECR, CASL, GDPR, PDPA) | Scraper"
      seoDescription="Strict zero-tolerance ethical red lines and mandatory user outreach compliance across all 11 countries (IN, US, GB, AU, AE, CA, DE, FR, IE, NZ, SG)."
      path="/acceptable-use"
      subtitle="Strict prohibitions against unauthorized access, private data harvesting, or spamming — plus mandatory user outreach & DND compliance across all 11 countries."
      icon={ShieldAlert}
      accentBg="#fffbeb"
      accentColor="#b45309"
      sections={AUP_SECTIONS}
    />
  );
}
