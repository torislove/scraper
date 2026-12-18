import React from 'react';
import { CreditCard } from 'lucide-react';
import LegalDocumentPage from '@shared/pages/LegalDocumentPage';
import { REFUND_SECTIONS } from '@shared/data/legal/aupRefundOptOutData';

export default function RefundPolicy() {
  return (
    <LegalDocumentPage
      title="No-Refund & Cancellation Policy"
      seoTitle="No-Refund & Cancellation Policy (All Sales Final) | Scraper"
      seoDescription="All sales are final and strictly non-refundable for Scraper Pay-Per-Scrape Packs, Time Passes, and Monthly Plans processed via Razorpay and Stripe. Cancel renewals anytime."
      path="/refund-policy"
      subtitle="All sales are final and strictly non-refundable once credits or workspace access are provisioned. Cancel future subscription renewals anytime."
      icon={CreditCard}
      accentBg="#ecfdf5"
      accentColor="#047857"
      sections={REFUND_SECTIONS}
    />
  );
}
