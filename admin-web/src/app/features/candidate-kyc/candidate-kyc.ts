import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { ButtonModule } from 'primeng/button';
import { PageHeader } from '../../shared/components/page-header/page-header';
import { BrandedLoader } from '../../shared/components/branded-loader/branded-loader';
import {
  AdminAssistedKycService,
  AdminAssistedKycState,
  KycCandidate,
} from './admin-assisted-kyc.service';
import {
  downloadCompleteKycDocument,
  openCompleteKycDocument,
} from './kyc-document.util';

@Component({
  selector: 'app-candidate-kyc',
  standalone: true,
  imports: [CommonModule, FormsModule, ButtonModule, PageHeader, BrandedLoader],
  templateUrl: './candidate-kyc.html',
  styleUrl: './candidate-kyc.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CandidateKyc {
  private readonly api = inject(AdminAssistedKycService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  readonly steps = ['Customer', 'Aadhaar', 'PAN', 'Bank', 'Payment', 'Review'];
  readonly activeStep = signal(0);
  readonly entryMode = signal<'choose' | 'new' | 'existing'>('choose');
  readonly otpChallengeToken = signal('');
  readonly loading = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly query = signal('');
  readonly candidates = signal<KycCandidate[]>([]);
  readonly state = signal<AdminAssistedKycState | null>(null);

  newFullName = '';
  newMobile = '';
  newEmail = '';
  newOtp = '';
  userFlow: 'signin' | 'signup' = 'signin';
  panNumber = '';
  accountHolderName = '';
  accountNumber = '';
  ifsc = '';
  paymentMobile = '';
  paymentReference = '';
  screenshot: File | null = null;
  manualPaymentOpen = false;

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const userId = params.get('userId');
      if (userId) {
        this.load(userId);
      } else {
        this.state.set(null);
      }
    });
  }

  selectEntryMode(mode: 'choose' | 'new' | 'existing'): void {
    this.entryMode.set(mode);
    this.error.set('');
    this.success.set('');
    if (mode !== 'new') {
      this.otpChallengeToken.set('');
      this.newOtp = '';
    }
  }

  sendNewCustomerOtp(): void {
    this.error.set('');
    this.success.set('');
    const fullName = this.newFullName.trim();
    const mobile = this.newMobile.replace(/\D/g, '').slice(-10);
    const email = this.newEmail.trim();
    if (fullName.length < 2) {
      this.error.set('Enter the customer full name.');
      return;
    }
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      this.error.set('Enter a valid 10-digit Indian mobile number.');
      return;
    }
    this.newMobile = mobile;
    this.busy.set(true);
    this.api
      .sendNewCustomerOtp({
        fullName,
        mobile,
        ...(email ? { email } : {}),
      })
      .subscribe({
        next: (res) => {
          this.otpChallengeToken.set(res.challengeToken);
          this.success.set(`6-digit OTP sent to ${res.mobile}.`);
          this.busy.set(false);
        },
        error: (error: unknown) => this.fail(error),
      });
  }

  verifyNewCustomerOtp(): void {
    this.error.set('');
    this.success.set('');
    const otp = this.newOtp.trim();
    if (!/^\d{6}$/.test(otp)) {
      this.error.set('Enter the 6-digit OTP.');
      return;
    }
    this.busy.set(true);
    this.api
      .verifyNewCustomerOtp({
        challengeToken: this.otpChallengeToken(),
        otp,
        fullName: this.newFullName.trim(),
        mobile: this.newMobile.replace(/\D/g, '').slice(-10),
        ...(this.newEmail.trim() ? { email: this.newEmail.trim() } : {}),
      })
      .subscribe({
        next: (created) => {
          this.busy.set(false);
          this.otpChallengeToken.set('');
          this.newFullName = '';
          this.newMobile = '';
          this.newEmail = '';
          this.newOtp = '';
          this.entryMode.set('choose');
          this.router.navigate(['/candidate-kyc', created.id]);
        },
        error: (error: unknown) => this.fail(error),
      });
  }

  search(): void {
    this.error.set('');
    if (this.query().trim().length < 2) {
      this.candidates.set([]);
      return;
    }
    this.busy.set(true);
    this.api.search(this.query().trim()).subscribe({
      next: (users) => {
        this.candidates.set(users);
        this.busy.set(false);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  selectCandidate(candidate: KycCandidate): void {
    this.query.set('');
    this.candidates.set([]);
    this.router.navigate(['/candidate-kyc', candidate.id]);
  }

  changeCustomer(): void {
    this.router.navigate(['/candidate-kyc']);
  }

  load(userId = this.state()?.user.id): void {
    if (!userId) return;
    this.loading.set(true);
    this.error.set('');
    this.api.get(userId).subscribe({
      next: (state) => {
        this.state.set(state);
        if (!this.paymentMobile && state.user.mobile) {
          this.paymentMobile = state.user.mobile.replace(/\D/g, '').slice(-10);
        }
        this.loading.set(false);
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  openStep(index: number): void {
    this.activeStep.set(index);
    this.error.set('');
    this.success.set('');
  }

  startDigiLocker(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.startDigiLocker(userId, this.userFlow), 'DigiLocker link generated.');
  }

  refreshDigiLocker(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.refreshDigiLocker(userId), 'Aadhaar status refreshed.');
  }

  viewAadhaarDocument(): void {
    const html = this.buildAadhaarDocumentHtml();
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  downloadAadhaarDocument(): void {
    const state = this.state();
    const html = this.buildAadhaarDocumentHtml();
    if (!state || !html) return;
    const slug = (state.user.name || state.user.id || 'customer')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `aadhaar-verified-${slug || 'kyc'}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  viewFullKycDocument(): void {
    const state = this.state();
    if (state) openCompleteKycDocument(state);
  }

  downloadFullKycDocument(): void {
    const state = this.state();
    if (state) downloadCompleteKycDocument(state);
  }

  private buildAadhaarDocumentHtml(): string | null {
    const state = this.state();
    const aadhaar = state?.kyc.aadhaar;
    if (!state || aadhaar?.status !== 'VERIFIED') return null;
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const photoBlock = aadhaar.profileImage
      ? `<img src="${esc(aadhaar.profileImage.startsWith('data:') || aadhaar.profileImage.startsWith('http') ? aadhaar.profileImage : `data:image/jpeg;base64,${aadhaar.profileImage}`)}" alt="Aadhaar Photo" style="width:96px;height:112px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;" />`
      : '';
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>LendCraft Verified Aadhaar — ${esc(aadhaar.fullName || state.user.name)}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px;}
    .sheet{max-width:680px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 8px 24px rgba(15,23,42,.06);}
    .head{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px;}
    .badge{background:#ecfdf3;color:#15803d;padding:6px 12px;border-radius:999px;font-weight:600;font-size:12px;}
    .top{display:flex;gap:20px;align-items:flex-start;margin-bottom:20px;}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}
    .field{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;}
    .field small{display:block;color:#64748b;font-size:11px;text-transform:uppercase;margin-bottom:4px;}
    .field strong{font-size:14px;word-break:break-word;}
    .full{grid-column:1/-1;}
    .actions{margin-top:20px;display:flex;gap:10px;}
    @media print{.actions{display:none;}body{background:#fff;padding:0;}.sheet{box-shadow:none;border:0;}}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div><h2 style="margin:0;">LendCraft — Verified Aadhaar Document</h2><small style="color:#64748b;">DigiLocker / Cashfree Secure ID</small></div>
      <span class="badge">VERIFIED</span>
    </div>
    <div class="top">
      ${photoBlock}
      <div>
        <div style="font-size:18px;font-weight:700;">${esc(aadhaar.fullName || state.user.name || 'Customer')}</div>
        <div style="color:#475569;margin-top:4px;">Masked Aadhaar: <strong>${esc(aadhaar.maskedAadhaar || '—')}</strong></div>
        <div style="color:#64748b;font-size:12px;margin-top:6px;">Reference ID: ${esc(aadhaar.referenceId || aadhaar.verificationId || '—')}</div>
        <div style="color:#64748b;font-size:12px;margin-top:2px;">Consented At: ${esc(aadhaar.consentedAt || '—')}</div>
      </div>
    </div>
    <div class="grid">
      <div class="field"><small>Date of Birth</small><strong>${esc(aadhaar.dob || '—')}</strong></div>
      <div class="field"><small>Gender</small><strong>${esc(aadhaar.gender || '—')}</strong></div>
      <div class="field"><small>Care Of</small><strong>${esc(aadhaar.careOf || '—')}</strong></div>
      <div class="field"><small>Customer Mobile</small><strong>${esc(state.user.mobile || '—')}</strong></div>
      <div class="field full"><small>Address</small><strong>${esc(aadhaar.address || '—')}</strong></div>
    </div>
    <div class="actions">
      <button onclick="window.print()" style="padding:10px 16px;border:0;border-radius:8px;background:#1570ef;color:#fff;font-weight:600;cursor:pointer;">Print / Save as PDF</button>
    </div>
  </div>
</body>
</html>`;
  }

  verifyPan(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    const pan = this.panNumber.trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      this.error.set('Enter PAN in the format ABCDE1234F.');
      return;
    }
    this.run(
      () => this.api.verifyPan(userId, pan),
      'PAN verified.',
      () => (this.panNumber = ''),
    );
  }

  dismissFailedPan(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.clearPan(userId), 'Previous failed PAN history removed.');
  }

  verifyBank(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    if (this.accountHolderName.trim().length < 2) {
      this.error.set('Enter the account holder name (at least 2 characters).');
      return;
    }
    const cleanAccountNumber = this.accountNumber.replace(/\s/g, '');
    if (!/^[0-9]{9,18}$/.test(cleanAccountNumber)) {
      this.error.set('Enter a bank account number containing 9–18 digits.');
      return;
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/i.test(this.ifsc.trim())) {
      this.error.set('Enter a valid IFSC code.');
      return;
    }
    this.run(
      () =>
        this.api.verifyBank(userId, {
          accountHolderName: this.accountHolderName.trim(),
          accountNumber: cleanAccountNumber,
          ifsc: this.ifsc.trim().toUpperCase(),
        }),
      'Bank account verified.',
      () => {
        this.accountNumber = '';
      },
    );
  }

  dismissFailedBank(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.clearBank(userId), 'Previous failed bank history removed.');
  }

  createPaymentLink(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    const digits = (this.paymentMobile || this.state()?.user.mobile || '').replace(/\D/g, '').slice(-10);
    if (digits.length !== 10) {
      this.error.set('Enter a valid 10-digit mobile number to send the payment link.');
      return;
    }
    this.paymentMobile = digits;
    this.run(() => this.api.createPaymentLink(userId, digits), 'Payment link created.');
  }

  copyPaymentLink(): void {
    const url = this.state()?.kyc.payment?.linkUrl;
    if (!url || typeof navigator === 'undefined' || !navigator.clipboard) return;
    navigator.clipboard.writeText(url).then(() => {
      this.success.set('Payment link copied to clipboard.');
    });
  }

  sendPaymentSms(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    const digits = (this.paymentMobile || this.state()?.kyc.payment?.mobile || this.state()?.user.mobile || '')
      .replace(/\D/g, '')
      .slice(-10);
    if (digits.length !== 10) {
      this.error.set('Enter a valid 10-digit mobile number to send SMS.');
      return;
    }
    this.paymentMobile = digits;
    this.run(
      () => this.api.sendPaymentSms(userId, digits),
      `Payment link sent via SMS to ${digits}.`,
    );
  }

  whatsappShareUrl(): string {
    const payment = this.state()?.kyc.payment;
    const digits = (payment?.mobile || this.paymentMobile || this.state()?.user.mobile || '')
      .replace(/\D/g, '')
      .slice(-10);
    const url = payment?.linkUrl ?? '';
    const text = `Hi ${this.state()?.user.name || ''}, please complete your ₹${this.state()?.feeAmount ?? 399} LendCraft KYC verification fee using this link: ${url}`;
    return `https://wa.me/91${digits}?text=${encodeURIComponent(text.trim())}`;
  }

  smsShareUrl(): string {
    const payment = this.state()?.kyc.payment;
    const digits = (payment?.mobile || this.paymentMobile || this.state()?.user.mobile || '')
      .replace(/\D/g, '')
      .slice(-10);
    const url = payment?.linkUrl ?? '';
    const text = `LendCraft KYC fee (Rs.${this.state()?.feeAmount ?? 399}): ${url}`;
    return `sms:${digits}?body=${encodeURIComponent(text)}`;
  }

  viewPaymentReceipt(): void {
    const html = this.buildPaymentReceiptHtml();
    if (!html) return;
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener');
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  downloadPaymentReceipt(): void {
    const state = this.state();
    const html = this.buildPaymentReceiptHtml();
    if (!state || !html) return;
    const slug = (state.user.name || state.user.id || 'customer')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kyc-payment-receipt-${slug || 'lendcraft'}.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  private buildPaymentReceiptHtml(): string | null {
    const state = this.state();
    const payment = state?.kyc.payment;
    if (!state || !this.paymentIsPaid || !payment) return null;
    const esc = (v: unknown) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>LendCraft — KYC Payment Receipt</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px;}
    .sheet{max-width:560px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 8px 24px rgba(15,23,42,.06);}
    .head{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:14px;margin-bottom:16px;}
    .badge{background:#ecfdf3;color:#15803d;padding:6px 12px;border-radius:999px;font-weight:600;font-size:12px;}
    .row{display:flex;justify-content:space-between;padding:10px 0;border-bottom:1px solid #f1f5f9;font-size:14px;}
    .actions{margin-top:20px;}
    @media print{.actions{display:none;}body{background:#fff;padding:0;}.sheet{box-shadow:none;border:0;}}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div><h2 style="margin:0;">LendCraft — KYC Payment Receipt</h2><small style="color:#64748b;">Official Verification Fee Receipt</small></div>
      <span class="badge">${esc(payment.status || 'PAID')}</span>
    </div>
    <div class="row"><span>Customer Name</span><strong>${esc(state.user.name || '—')}</strong></div>
    <div class="row"><span>Mobile Number</span><strong>${esc(payment.mobile || state.user.mobile || '—')}</strong></div>
    <div class="row"><span>Amount Paid</span><strong>₹${esc(payment.amount ?? state.feeAmount ?? 399)}</strong></div>
    <div class="row"><span>Payment Reference</span><strong>${esc(payment.paymentReference || payment.linkId || 'Confirmed')}</strong></div>
    <div class="row"><span>Payment Method / Source</span><strong>${esc(payment.source || 'Cashfree')}</strong></div>
    <div class="row"><span>Paid At</span><strong>${esc(payment.paidAt || '—')}</strong></div>
    <div class="actions">
      <button onclick="window.print()" style="padding:10px 16px;border:0;border-radius:8px;background:#1570ef;color:#fff;font-weight:600;cursor:pointer;">Print / Save as PDF</button>
    </div>
  </div>
</body>
</html>`;
  }

  refreshPayment(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.refreshPayment(userId), 'Payment status refreshed.');
  }

  onScreenshotChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    this.screenshot = input.files?.[0] ?? null;
  }

  recordManualPayment(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    if (!this.paymentReference.trim() || !this.screenshot) {
      this.error.set('Enter the payment reference and attach the customer’s payment screenshot.');
      return;
    }
    this.run(
      () => this.api.recordManualPayment(userId, this.paymentReference.trim(), this.screenshot!),
      'Payment manually verified and recorded.',
      () => {
        this.manualPaymentOpen = false;
        this.paymentReference = '';
        this.screenshot = null;
      },
    );
  }

  viewProof(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.api.getPaymentProof(userId).subscribe({
      next: ({ signedUrl }) => window.open(signedUrl, '_blank', 'noopener'),
      error: (error: unknown) => this.fail(error),
    });
  }

  complete(): void {
    const userId = this.state()?.user.id;
    if (!userId) return;
    this.run(() => this.api.complete(userId), 'KYC completed for this customer.');
  }

  isComplete(step: number): boolean {
    const kyc = this.state()?.kyc;
    if (!kyc) return false;
    return [
      Boolean(this.state()?.user.id),
      Boolean(kyc.aadhaar?.status === 'VERIFIED' && kyc.aadhaar?.consentedAt),
      kyc.pan?.status === 'VERIFIED',
      kyc.bank?.status === 'VERIFIED',
      ['PAID', 'PAID_MANUAL'].includes(String(kyc.payment?.status)),
      this.state()?.kyc.status === 'verified',
    ][step] ?? false;
  }

  get paymentIsPaid(): boolean {
    return ['PAID', 'PAID_MANUAL'].includes(String(this.state()?.kyc.payment?.status));
  }

  private run<T>(
    request: () => Observable<T>,
    successMessage: string,
    afterSuccess?: () => void,
  ): void {
    this.error.set('');
    this.success.set('');
    this.busy.set(true);
    request().subscribe({
      next: () => {
        afterSuccess?.();
        this.success.set(successMessage);
        this.busy.set(false);
        this.load();
      },
      error: (error: unknown) => {
        const message = this.errorMessage(error);
        this.busy.set(false);
        const userId = this.state()?.user.id;
        if (!userId) {
          this.error.set(message);
          return;
        }
        this.api.get(userId).subscribe({
          next: (state) => {
            this.state.set(state);
            this.error.set(message);
          },
          error: (refreshError: unknown) => this.fail(refreshError),
        });
      },
    });
  }

  private errorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse) {
      if (error.status === 0) {
        return 'Unable to reach the server. Please check your internet connection and try again.';
      }
      if (error.status === 401 || error.status === 403) {
        return 'Your session has expired or you do not have permission. Please log in again.';
      }
      if (error.status >= 500) {
        return 'Something went wrong on our server. Please try again in a moment.';
      }
      const body = error.error as
        | { message?: string; details?: Array<{ path?: string; message?: string }> }
        | undefined;
      if (Array.isArray(body?.details) && body.details.length > 0) {
        const detailText = body.details
          .map((item) => item?.message)
          .filter(Boolean)
          .join(', ');
        if (detailText) return detailText;
      }
      const raw = (body?.message ?? '').trim();
      if (!raw || /^cashfree .* failed \(http \d+\)/i.test(raw) || /^http failure response/i.test(raw)) {
        return 'Verification could not be completed. Please check the entered details and try again.';
      }
      return raw;
    }
    return 'The request could not be completed. Please retry.';
  }

  private fail(error: unknown): void {
    this.busy.set(false);
    this.loading.set(false);
    this.error.set(this.errorMessage(error));
  }
}
