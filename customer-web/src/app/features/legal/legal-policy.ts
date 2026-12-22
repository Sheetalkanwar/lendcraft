import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

export type PolicyKey = 'terms' | 'privacy' | 'refund' | 'shipping' | 'contact';

interface PolicySection {
  heading: string;
  body?: string;
  bullets?: string[];
}

@Component({
  selector: 'app-legal-policy',
  standalone: true,
  imports: [RouterLink],
  template: `
    <div class="lx-legal">
      <header class="lx-legal__hero">
        <p class="lx-legal__eyebrow">Lendcraft India Private Limited</p>
        <h1>Policies &amp; Legal Information</h1>
        <p class="lx-legal__sub">
          Official Terms &amp; Conditions, Privacy Policy, Refund &amp; Cancellation Policy, Shipping
          &amp; Delivery Policy, and Contact Details for LendCraft.
        </p>

        <nav class="lx-legal__tabs" aria-label="Legal policies">
          @for (tab of tabs; track tab.key) {
            <a
              [routerLink]="tab.path"
              class="lx-legal__tab"
              [class.is-active]="activePolicy() === tab.key"
            >
              {{ tab.label }}
            </a>
          }
        </nav>
      </header>

      <section class="lx-legal__card">
        @if (activePolicy() === 'contact') {
          <h2>Contact Us &amp; Grievance Redressal – Lendcraft</h2>
          <p class="lx-legal__lead">
            For any queries or assistance regarding your orders, EMI instalments, KYC verification,
            refunds, or policies, reach out to us through the official channels below:
          </p>

          <dl class="lx-legal__contact-grid">
            <div class="lx-legal__contact-box">
              <dt>Legal Entity Name</dt>
              <dd>Lendcraft India Private Limited (Brand: LendCraft)</dd>
            </div>
            <div class="lx-legal__contact-box">
              <dt>Customer Support Email</dt>
              <dd>
                <a href="mailto:support@lendcraft.demo">support&#64;lendcraft.demo</a> /
                <a href="mailto:hello@lendcraft.com">hello&#64;lendcraft.com</a>
              </dd>
            </div>
            <div class="lx-legal__contact-box">
              <dt>Customer Support Phone</dt>
              <dd>
                <a href="tel:+918094907860">+91 8094907860</a> / 1800-123-4567
              </dd>
            </div>
            <div class="lx-legal__contact-box">
              <dt>Working Hours</dt>
              <dd>Monday to Saturday, 9:00 AM – 7:00 PM IST</dd>
            </div>
            <div class="lx-legal__contact-box">
              <dt>Official Website &amp; App</dt>
              <dd>
                <a href="https://www.lendcraft.demo">https://www.lendcraft.demo</a><br />
                Android App Package: <code>com.lendcraft.customer</code>
              </dd>
            </div>
            <div class="lx-legal__contact-box">
              <dt>Grievance Redressal Officer</dt>
              <dd>
                Grievance Officer – Lendcraft India Private Limited<br />
                Email: <a href="mailto:support@lendcraft.demo">support&#64;lendcraft.demo</a><br />
                Resolution Timeline: Within 5 to 7 Business Days
              </dd>
            </div>
          </dl>
        } @else {
          @for (sec of currentSections(); track sec.heading; let idx = $index) {
            <div class="lx-legal__section" [class.is-first]="idx === 0">
              @if (idx === 0) {
                <h2>{{ sec.heading }}</h2>
              } @else {
                <h3>{{ sec.heading }}</h3>
              }
              @if (sec.body) {
                <p>{{ sec.body }}</p>
              }
              @if (sec.bullets?.length) {
                <ul>
                  @for (b of sec.bullets; track b) {
                    <li>{{ b }}</li>
                  }
                </ul>
              }
            </div>
          }
        }
      </section>
    </div>
  `,
  styles: [
    `
      .lx-legal {
        max-width: 880px;
        margin: 0 auto;
        padding: 2.5rem 1.25rem 4rem;
      }
      .lx-legal__hero {
        text-align: center;
        margin-bottom: 2rem;
      }
      .lx-legal__eyebrow {
        font-size: 0.75rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.08em;
        color: #2563eb;
        margin-bottom: 0.5rem;
      }
      .lx-legal__hero h1 {
        font-size: 2rem;
        font-weight: 800;
        color: #0f172a;
        margin: 0 0 0.5rem;
      }
      .lx-legal__sub {
        color: #475569;
        font-size: 0.95rem;
        max-width: 640px;
        margin: 0 auto 1.5rem;
        line-height: 1.5;
      }
      .lx-legal__tabs {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        justify-content: center;
      }
      .lx-legal__tab {
        padding: 0.55rem 1rem;
        border-radius: 999px;
        background: #f1f5f9;
        color: #334155;
        font-size: 0.875rem;
        font-weight: 600;
        text-decoration: none;
        border: 1px solid #e2e8f0;
        transition: all 0.15s ease;
      }
      .lx-legal__tab:hover {
        background: #e2e8f0;
      }
      .lx-legal__tab.is-active {
        background: #2563eb;
        color: #ffffff;
        border-color: #2563eb;
      }
      .lx-legal__card {
        background: #ffffff;
        border: 1px solid #e2e8f0;
        border-radius: 1rem;
        padding: 2rem;
        box-shadow: 0 4px 18px rgba(15, 23, 42, 0.05);
      }
      .lx-legal__card h2 {
        font-size: 1.5rem;
        font-weight: 800;
        color: #0f172a;
        margin: 0 0 0.75rem;
      }
      .lx-legal__card h3 {
        font-size: 1.075rem;
        font-weight: 700;
        color: #0f172a;
        margin: 0 0 0.45rem;
      }
      .lx-legal__section {
        padding-top: 1.15rem;
        margin-top: 1.15rem;
        border-top: 1px solid #f1f5f9;
      }
      .lx-legal__section.is-first {
        padding-top: 0;
        margin-top: 0;
        border-top: none;
      }
      .lx-legal__section p,
      .lx-legal__lead {
        color: #334155;
        font-size: 0.95rem;
        line-height: 1.65;
        margin: 0;
        white-space: pre-line;
      }
      .lx-legal__section ul {
        margin: 0.5rem 0 0;
        padding-left: 1.25rem;
        color: #334155;
        font-size: 0.95rem;
        line-height: 1.65;
      }
      .lx-legal__section li {
        margin-bottom: 0.35rem;
      }
      .lx-legal__contact-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
        gap: 1rem;
        margin: 1.5rem 0 0;
      }
      .lx-legal__contact-box {
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        border-radius: 0.75rem;
        padding: 1rem 1.15rem;
      }
      .lx-legal__contact-box dt {
        font-size: 0.75rem;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: #64748b;
        margin-bottom: 0.35rem;
      }
      .lx-legal__contact-box dd {
        margin: 0;
        font-size: 0.95rem;
        font-weight: 600;
        color: #0f172a;
        line-height: 1.5;
      }
      .lx-legal__contact-box a {
        color: #2563eb;
        text-decoration: none;
      }
    `,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LegalPolicyComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  readonly activePolicy = signal<PolicyKey>('terms');

  readonly tabs: ReadonlyArray<{ key: PolicyKey; label: string; path: string }> = [
    { key: 'terms', label: 'Terms & Conditions', path: '/terms-of-use' },
    { key: 'privacy', label: 'Privacy Policy', path: '/privacy-policy' },
    { key: 'refund', label: 'Refund & Cancellation', path: '/refund-policy' },
    { key: 'shipping', label: 'Shipping & Delivery', path: '/shipping-policy' },
    { key: 'contact', label: 'Contact Us', path: '/contact-us' },
  ];

  private readonly termsSections: PolicySection[] = [
    {
      heading: 'Terms & Conditions – Lendcraft',
      body: 'Welcome to Lendcraft. By accessing our website, mobile application, or using our services, you agree to comply with the following Terms & Conditions.',
    },
    {
      heading: '1. Eligibility',
      body: 'Customers must provide accurate, complete, and valid information while registering or applying for any product or service offered through Lendcraft.',
    },
    {
      heading: '2. Product Purchase & Payment',
      body: 'Products may be purchased through full payment or an approved instalment-based payment option, subject to eligibility, verification and approval.',
    },
    {
      heading: '3. Down Payment & Instalments',
      body: 'The customer shall pay the applicable down payment and remaining instalments as communicated at the time of purchase. The payment schedule, amount and tenure will be shared before confirmation of the transaction.',
    },
    {
      heading: '4. KYC & Verification',
      body: 'Lendcraft may require identity verification and documents, including PAN, Aadhaar (where legally permitted), bank details and other supporting documents for verification and processing.',
    },
    {
      heading: '5. Service & Documentation Charges',
      body: 'Applicable service, documentation, processing or other disclosed charges shall be communicated to the customer before completion of the transaction.',
    },
    {
      heading: '6. Customer Responsibilities',
      body: 'Customers must:',
      bullets: [
        'Provide genuine and correct information.',
        'Pay instalments on their respective due dates.',
        'Not misuse the application or services.',
        'Maintain the security of their account and login credentials.',
      ],
    },
    {
      heading: '7. Late Payments & Default',
      body: 'Failure to pay instalments on time may result in applicable consequences as disclosed in the transaction agreement, including late-payment charges where applicable, collection follow-up or other lawful recovery actions.',
    },
    {
      heading: '8. Product Warranty',
      body: "Products are subject to the respective manufacturer's warranty and applicable seller terms.",
    },
    {
      heading: '9. Right to Refuse or Cancel Transactions',
      body: 'Lendcraft reserves the right to decline, suspend or cancel a transaction in cases of failed verification, suspected fraud, incorrect information, non-eligibility or operational reasons, subject to applicable laws and customer rights.',
    },
    {
      heading: '10. Changes to Terms',
      body: 'Lendcraft may update these Terms & Conditions from time to time. Updated terms shall be published on the application or website.',
    },
    {
      heading: '11. Governing Law',
      body: 'These terms shall be governed by the applicable laws of India. Disputes shall be subject to competent courts having jurisdiction, subject to applicable law.',
    },
    {
      heading: '12. Contact',
      body: 'For queries or assistance, contact us through the details mentioned in the Contact Us section.\n\nBy using Lendcraft services, you acknowledge that you have read and agreed to these Terms & Conditions.',
    },
  ];

  private readonly privacySections: PolicySection[] = [
    {
      heading: 'Privacy Policy – Lendcraft',
      body: 'Lendcraft India Private Limited ("Lendcraft", "we", "our", "us") respects your privacy and is committed to protecting the personal and financial information you share while using our website (www.lendcraft.demo) and mobile application (com.lendcraft.customer).',
    },
    {
      heading: '1. Information We Collect',
      body: 'To process your account registration, identity verification (KYC), EMI application, and product orders, we collect:',
      bullets: [
        'Contact & Profile Data: Full name, mobile number (verified via OTP), email address, and delivery address.',
        'KYC & Identity Verification Data: Masked Aadhaar details shared with your explicit consent via Government DigiLocker, PAN card details, credit bureau report, and bank account details (account number and IFSC code) for verification and repayment setup.',
        'Transaction & Payment Data: Order details, EMI repayment schedule, and payment transaction references processed via RBI-authorized payment gateways (Cashfree Payments). We do not store your raw card numbers, UPI PIN, or net-banking passwords.',
      ],
    },
    {
      heading: '2. How We Use Your Information',
      bullets: [
        'To verify your identity, credit eligibility, and bank account via authorized verification partners (Cashfree Secure ID & DigiLocker).',
        'To process product purchases, down payments, one-time KYC verification fees, and monthly EMI instalments.',
        'To deliver products, send transactional notifications (OTP, order status, EMI due reminders), and provide customer support.',
        'To prevent fraud, comply with applicable Indian laws, and enforce our Terms & Conditions.',
      ],
    },
    {
      heading: '3. Data Sharing & Security',
      body: 'Your data is encrypted in transit (HTTPS/TLS) and shared strictly on a need-to-know basis with regulated verification providers (DigiLocker, Cashfree Payments, credit bureaus) and logistics partners to fulfill your order. We never sell your personal information to third parties.',
    },
    {
      heading: '4. Data Retention & Customer Rights',
      body: 'We retain KYC and transaction records as required under applicable Indian financial and regulatory guidelines. You may contact our support or Grievance Officer at any time to review, update, or request assistance regarding your account data.',
    },
  ];

  private readonly refundSections: PolicySection[] = [
    {
      heading: 'Refund & Cancellation Policy – Lendcraft',
      body: 'This Refund & Cancellation Policy outlines the terms for order cancellations, down payment refunds, and service/verification charges on Lendcraft (www.lendcraft.demo and com.lendcraft.customer).',
    },
    {
      heading: '1. Order Cancellation',
      bullets: [
        'Before Dispatch / Approval: Customers may request cancellation of an order or EMI application before the product is dispatched. If an EMI application is declined or rejected by Lendcraft during verification/underwriting, the order is cancelled automatically.',
        'After Dispatch: Once a product has been shipped, cancellation is only permitted in case of verified transit damage, wrong item delivered, or manufacturing defect reported within 48 hours of delivery.',
      ],
    },
    {
      heading: '2. Refund of Down Payment / Product Payment',
      bullets: [
        'If an order is cancelled prior to dispatch or an EMI application is rejected after any down payment or full payment has been collected, 100% of the product/down payment amount is refunded.',
        'Refund Timeline: All approved refunds are initiated within 48 hours and credited back to the customer’s original payment method (UPI / Bank Account / Card via Cashfree) within 5 to 7 business days.',
      ],
    },
    {
      heading: '3. Service, Documentation & KYC Verification Fee (₹399)',
      bullets: [
        'The one-time ₹399 KYC & documentation verification fee covers instant digital verification checks (DigiLocker Aadhaar, PAN, Credit Profile, and Bank Account verification).',
        'Once KYC verification checks are executed and your KYC profile is verified and locked, the one-time ₹399 verification fee is non-refundable.',
        'In the event of a duplicate payment or technical error where your account is debited more than once for the KYC fee, the excess amount will be refunded in full to the original payment source within 5 to 7 business days.',
      ],
    },
    {
      heading: '4. Defective or Damaged Products',
      body: "Products are covered by the respective manufacturer's warranty. If you receive a damaged or defective item, please contact Lendcraft Support within 48 hours of delivery with photos/unboxing details for replacement or refund resolution.",
    },
  ];

  private readonly shippingSections: PolicySection[] = [
    {
      heading: 'Shipping & Delivery Policy – Lendcraft',
      body: 'Lendcraft is committed to delivering your products safely and on time across India.',
    },
    {
      heading: '1. Order Confirmation & Processing',
      bullets: [
        'Direct / Full-Payment Orders: Processed immediately upon successful payment confirmation.',
        'Instalment / EMI Orders: Processed once your KYC is verified, your EMI application is approved, and the applicable down payment is completed.',
      ],
    },
    {
      heading: '2. Dispatch & Delivery Timelines',
      bullets: [
        'Dispatch Timeline: Confirmed orders are packed and handed over to our authorized courier partners within 24 to 48 business hours.',
        'Standard Delivery Time: 5 to 7 business days from order confirmation across major Indian cities and serviceable pin codes.',
      ],
    },
    {
      heading: '3. Shipping Charges & Order Tracking',
      bullets: [
        'Any applicable shipping or handling charges are clearly displayed at checkout before payment confirmation.',
        'Real-time tracking updates and delivery timelines are available in the "My Orders" section of the Lendcraft mobile app and website.',
      ],
    },
  ];

  ngOnInit(): void {
    this.route.data.subscribe((data) => {
      const policy = data['policy'] as PolicyKey | undefined;
      if (policy) {
        this.activePolicy.set(policy);
      }
    });
  }

  currentSections(): PolicySection[] {
    switch (this.activePolicy()) {
      case 'privacy':
        return this.privacySections;
      case 'refund':
        return this.refundSections;
      case 'shipping':
        return this.shippingSections;
      default:
        return this.termsSections;
    }
  }
}
