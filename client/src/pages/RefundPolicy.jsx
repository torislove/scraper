import React from 'react';
import { CreditCard } from 'lucide-react';
import LegalDocumentPage from '@shared/pages/LegalDocumentPage';
import { REFUND_SECTIONS } from '@shared/data/legal/aupRefundOptOutData';

export default function RefundPolicy() {
  return (
    <LegalDocumentPage
      title="Refund, Cancellation & Billing Policy"
      seoTitle="Refund & Cancellation Policy (Razorpay & Stripe Billing) | Scraper"
      seoDescription="Clear refund, subscription cancellation, and billing resolution policy for Scraper Pay-Per-Scrape Packs, Monthly Plans, Time Passes, and Developer API Plans on Razorpay and Stripe."
      path="/refund-policy"
      subtitle="Transparent Pay-Per-Scrape evaluation, anytime subscription cancellation, and 7-day dispute/duplicate-charge refund terms for Razorpay (India) and Stripe (US, UK, AU, UAE)."
      icon={CreditCard}
      accentBg="#ecfdf5"
      accentColor="#047857"
      sections={REFUND_SECTIONS}
    />
  );
}
