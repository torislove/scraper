/**
 * shared/data/legal/aupRefundOptOutData.js
 * Acceptable Use & Anti-Spam Rules, Refund & Cancellation Policy (Razorpay/Stripe KYC),
 * and Public Opt-Out / Delisting / DMCA Takedown Policy across IN, US, GB, AU & AE.
 */

export const AUP_SECTIONS = [
  {
    id: 'red-lines',
    heading: '1. Zero-Tolerance Technical & Ethical Red Lines',
    paragraphs: [
      'To protect the open web, target websites, and all platform users, every user must strictly obey the following non-negotiable rules. Violation results in immediate account termination without refund and potential referral to authorities where required by law:'
    ],
    bullets: [
      'No Authenticated / Private Scraping: Never attempt to scrape behind login screens, paywalls, member portals, private groups, locked social profiles, or CAPTCHA challenges.',
      'No Sensitive Personal Data: Strictly prohibited from collecting or using the platform to hunt medical/health records, children\'s data (under 18), financial/bank/card details, Aadhaar, PAN, SSN, political/religious beliefs, or private residential home addresses for harassment.',
      'No Server Flooding or Circumvention: Never circumvent Scraper\'s rate limits, concurrency caps, quota enforcement, or device-verification rules, and never launch DDoS or denial-of-service traffic.',
      'No Malware, Phishing, or Impersonation: Exported data may never be used for phishing, social engineering, fraud, impersonation, stalking, or extortion.'
    ]
  },
  {
    id: 'five-country-outreach',
    heading: '2. Mandatory 5-Country Anti-Spam, Telemarketing & DND Compliance',
    paragraphs: [
      'Extracting publicly listed business contact details does NOT grant blanket legal permission to spam or robocall. Before initiating any voice call, SMS, WhatsApp broadcast, or email campaign, YOU must strictly comply with the outreach laws of the recipient\'s country:'
    ],
    bullets: [
      'India — TRAI TCCCPR, 2018 (DLT & NCPR/DND): You MUST register your Entity, Headers, and Templates on an authorized Indian telecom DLT platform and scrub every phone number against the TRAI National Customer Preference Register (NCPR / DND) before commercial calls or SMS. Unsolicited promotional calls/WhatsApp blasts to DND numbers are strictly prohibited.',
      'United States — CAN-SPAM Act & TCPA (47 U.S.C. § 227): Every commercial email must include accurate sender identification, a valid physical postal address, and a working 10-day opt-out link. Automated robocalls, prerecorded voice messages, or automated SMS/text blasts to mobile numbers without Prior Express Written Consent are strictly illegal under TCPA. Always scrub against the FTC National Do Not Call Registry.',
      'United Kingdom — PECR 2003 & TPS / CTPS: Commercial B2B emails/calls must honor corporate vs. sole-trader distinctions under PECR and MUST be scrubbed against both the Telephone Preference Service (TPS) and Corporate Telephone Preference Service (CTPS) before calling.',
      'Australia — Spam Act 2003 & Do Not Call Register Act 2006: Commercial electronic messages require express or lawful inferred B2B consent, clear sender identity, and a functional unsubscribe facility. Scrub phone lists against the ACMA Do Not Call Register (DNCR).',
      'United Arab Emirates — TDRA Regulations & Cabinet Resolution No. 56 of 2024: Telemarketing calls require proper UAE commercial licensing/approval, strict adherence to permitted calling hours (09:00–18:00 UAE time), and mandatory scrubbing against the UAE Do Not Call Registry (DNCR).'
    ]
  },
  {
    id: 'public-shares',
    heading: '3. Rules for Public Share Links (contacts.scraper.co.in)',
    paragraphs: [
      'When publishing a lead list via Share Hub, you are solely responsible for ensuring the published dataset contains only lawful B2B commercial listings, does not expose sensitive personal data, and respects any takedown or opt-out request. Scraper reserves the right to unpublish or revoke any share link immediately upon complaint or abuse detection.'
    ]
  }
];

export const REFUND_SECTIONS = [
  {
    id: 'no-refund-final',
    heading: '1. All Sales Are Final — Strictly No Refunds',
    paragraphs: [
      'Scraper provides immediate digital access to real-time B2B data-extraction infrastructure, cloud compute, and bandwidth. Accordingly, ALL purchases — including Pay-Per-Scrape Packs, Time Passes (1h / 5h / 1w), and Monthly Subscriptions — are strictly FINAL AND NON-REFUNDABLE once payment is completed and workspace access or credits are provisioned.',
      'We do NOT offer refunds, partial refunds, prorated refunds, or monetary reversals for unused credits, partially used periods, dissatisfaction with third-party public listing availability, or change of mind.'
    ]
  },
  {
    id: 'subscriptions-cancel',
    heading: '2. Monthly Subscriptions & Anytime Renewal Cancellation',
    paragraphs: [
      'Paid monthly plans (Pro Growth, Enterprise Master, and Premium Server Access) grant immediate workspace quota activation upon verified payment via Razorpay (India INR/UPI/Cards) or Stripe (US/GB/AU/AE/Global).',
      'You may cancel automatic renewal at any time before your next billing cycle by emailing support@scraper.co.in or from your account settings. Cancellation stops future charges only; it does not trigger a refund for the current active billing period, and your remaining quota stays active until the period expires.'
    ]
  },
  {
    id: 'duplicate-billing-exception',
    heading: '3. Narrow Duplicate-Charge Protection & Free Resume',
    paragraphs: [
      'If a sweep is interrupted, resuming the already-paid incomplete job from its uncompleted zones costs zero extra credits.'
    ],
    bullets: [
      'Duplicate Charges Only: Verified accidental double billing for the exact same order (confirmed via Razorpay/Stripe gateway logs) is corrected via billing reversal or equivalent workspace credit at our sole discretion when reported within 48 hours to support@scraper.co.in with your Payment ID / Order ID.',
      'Mandatory Law: Where non-waivable statutory consumer protection laws strictly require a remedy that cannot be excluded in a B2B contract, liability is limited solely to re-supplying the affected software access or credit.',
      'Third-Party Sources: Public websites may change layouts or throttle traffic without notice; such external changes do not qualify for refunds.'
    ]
  },
  {
    id: 'taxes-chargebacks',
    heading: '4. Taxes, Invoices & Chargeback Policy',
    paragraphs: [
      'Applicable Indian GST or regional VAT/sales taxes are displayed during checkout where required, and tax invoices are issued upon payment confirmation. Filing a bank chargeback or payment dispute after receiving workspace access or executing scrapes violates these Terms; we submit server activation and usage logs as evidence to Razorpay/Stripe and permanently suspend accounts with unauthorized chargebacks.'
    ]
  }
];

export const OPTOUT_SECTIONS = [
  {
    id: 'business-optout',
    heading: '1. Business Listing Opt-Out & 48-Hour Delisting (DPDP / GDPR / CCPA / APPs / PDPL)',
    paragraphs: [
      'Scraper indexes publicly listed commercial contact information on demand and does not sell private consumer data. If you are a business owner, authorized representative, or individual whose phone number, email address, or business listing appears on a public Scraper share link (contacts.scraper.co.in) or cached session and you want it removed, we honor verified delisting requests within 48 hours.'
    ],
    bullets: [
      'Email: support@scraper.co.in (Subject: "Opt-Out / Delisting Request — [Business Name]")',
      'Include: (1) Exact business name and city/country, (2) Specific phone number, email, or contacts.scraper.co.in URL to remove, and (3) Confirmation that you are the business owner, data subject, or authorized representative.',
      'Action Taken: Within 48 hours of verification, we remove matching records from any public share link/directory and add the identifier to our suppression blocklist where applicable.'
    ]
  },
  {
    id: 'dmca-it-takedown',
    heading: '2. DMCA (17 U.S.C. § 512) & India IT Act Section 79 Takedown Procedure',
    paragraphs: [
      'Scraper respects intellectual property and platform rights worldwide. To submit a copyright takedown notice (under the U.S. Digital Millennium Copyright Act, 17 U.S.C. § 512(c)(3), the Indian Copyright Act 1957, or Rule 3(1)(d) of India\'s IT Rules 2021), send a written notice to our Designated Agent at support@scraper.co.in containing:'
    ],
    bullets: [
      'Identification of the copyrighted work or legal right claimed to have been infringed.',
      'Exact URL(s) on scraper.co.in or contacts.scraper.co.in identifying the material to be removed or disabled.',
      'Your full legal name, organization, postal address, telephone number, and email address.',
      'A good-faith statement that the disputed use is not authorized by the rights owner, its agent, or the law, and a statement under penalty of perjury that the information in your notice is accurate and you are authorized to act.',
      'Your physical or electronic signature.'
    ]
  },
  {
    id: 'grievance-officer-india',
    heading: '3. India Grievance Officer (IT Rules 2021 & DPDP Act 2023)',
    paragraphs: [
      'Designated Grievance & Compliance Officer: Kadiyala Manoj (Scraper Compliance Desk), Hyderabad, Telangana, India. Direct Email: support@scraper.co.in. Acknowledgment SLA: Within 24 hours. Resolution / Takedown SLA: Within 48 hours for opt-outs/delisting and within 15 days for formal statutory grievances under Indian IT Rules.'
    ]
  }
];
