import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { apiUrl } from '../../core/config/api.config';
import { ApiEnvelope } from '../../core/models/api.models';
import { unwrapApi } from '../../core/rxjs/unwrap-api';

export interface KycCandidate {
  id: string;
  name: string;
  mobile: string;
  kycStatus: string;
}

export interface AadhaarKycState {
  status?: string;
  verificationId?: string;
  referenceId?: string;
  url?: string;
  expiresAt?: string;
  consentedAt?: string | null;
  maskedAadhaar?: string;
  fullName?: string;
  dob?: string;
  gender?: string;
  careOf?: string;
  address?: string;
  profileImage?: string;
  xmlUrl?: string;
}

export interface PanKycState {
  status?: string;
  valid?: boolean;
  registeredName?: string;
  nameMatchResult?: string;
  nameMatchScore?: number | null;
  referenceId?: string;
  maskedPan?: string;
}

export interface BankKycState {
  status?: string;
  accountStatus?: string;
  accountHolderName?: string;
  bankRegisteredName?: string;
  nameMatchResult?: string;
  nameMatchScore?: number | null;
  accountMasked?: string;
  ifsc?: string;
  bankName?: string;
  referenceId?: string;
}

export interface PaymentKycState {
  status?: string;
  source?: string;
  linkId?: string;
  linkUrl?: string;
  mobile?: string;
  amount?: number;
  paymentReference?: string;
  paidAt?: string;
  proofPath?: string;
}

export interface AdminAssistedKycState {
  user: KycCandidate & { email: string };
  kyc: {
    status: string;
    aadhaar: AadhaarKycState | null;
    pan: PanKycState | null;
    bank: BankKycState | null;
    payment: PaymentKycState | null;
    documents?: Array<{ label: string; url: string; kind: string }>;
    verifiedBy?: string;
    verifiedAt?: string;
  };
  feeAmount: number;
}

@Injectable({ providedIn: 'root' })
export class AdminAssistedKycService {
  private readonly http = inject(HttpClient);

  search(query: string): Observable<KycCandidate[]> {
    return this.http
      .get<ApiEnvelope<KycCandidate[]>>(
        apiUrl(`/admin/candidate-kyc/users?q=${encodeURIComponent(query)}`),
      )
      .pipe(unwrapApi());
  }

  sendNewCustomerOtp(input: { fullName: string; mobile: string; email?: string }) {
    return this.http
      .post<ApiEnvelope<{ challengeToken: string; mobile: string; expiresInSeconds: number }>>(
        apiUrl('/admin/candidate-kyc/users/send-otp'),
        input,
      )
      .pipe(unwrapApi());
  }

  verifyNewCustomerOtp(input: {
    challengeToken: string;
    otp: string;
    fullName: string;
    mobile: string;
    email?: string;
  }) {
    return this.http
      .post<ApiEnvelope<KycCandidate>>(apiUrl('/admin/candidate-kyc/users/verify-otp'), input)
      .pipe(unwrapApi());
  }

  get(userId: string): Observable<AdminAssistedKycState> {
    return this.http
      .get<ApiEnvelope<AdminAssistedKycState>>(apiUrl(`/admin/candidate-kyc/${userId}`))
      .pipe(unwrapApi());
  }

  startDigiLocker(userId: string, userFlow: 'signin' | 'signup') {
    return this.http
      .post<ApiEnvelope<{ url: string; expiresAt: string }>>(
        apiUrl(`/admin/candidate-kyc/${userId}/digilocker`),
        { userFlow },
      )
      .pipe(unwrapApi());
  }

  refreshDigiLocker(userId: string) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(
        apiUrl(`/admin/candidate-kyc/${userId}/digilocker/status`),
        {},
      )
      .pipe(unwrapApi());
  }

  verifyPan(userId: string, panNumber: string) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(apiUrl(`/admin/candidate-kyc/${userId}/pan`), {
        panNumber,
      })
      .pipe(unwrapApi());
  }

  clearPan(userId: string) {
    return this.http
      .delete<ApiEnvelope<{ cleared: string }>>(apiUrl(`/admin/candidate-kyc/${userId}/pan`))
      .pipe(unwrapApi());
  }

  verifyBank(
    userId: string,
    input: { accountHolderName: string; accountNumber: string; ifsc: string },
  ) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(apiUrl(`/admin/candidate-kyc/${userId}/bank`), input)
      .pipe(unwrapApi());
  }

  clearBank(userId: string) {
    return this.http
      .delete<ApiEnvelope<{ cleared: string }>>(apiUrl(`/admin/candidate-kyc/${userId}/bank`))
      .pipe(unwrapApi());
  }

  createPaymentLink(userId: string, mobile?: string) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(
        apiUrl(`/admin/candidate-kyc/${userId}/payment/link`),
        mobile ? { mobile } : {},
      )
      .pipe(unwrapApi());
  }

  sendPaymentSms(userId: string, mobile?: string) {
    return this.http
      .post<ApiEnvelope<{ sent: boolean; mobile: string }>>(
        apiUrl(`/admin/candidate-kyc/${userId}/payment/send-sms`),
        mobile ? { mobile } : {},
      )
      .pipe(unwrapApi());
  }

  refreshPayment(userId: string) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(
        apiUrl(`/admin/candidate-kyc/${userId}/payment/refresh`),
        {},
      )
      .pipe(unwrapApi());
  }

  recordManualPayment(userId: string, paymentReference: string, screenshot: File) {
    const body = new FormData();
    body.append('paymentReference', paymentReference);
    body.append('screenshot', screenshot);
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(
        apiUrl(`/admin/candidate-kyc/${userId}/payment/manual`),
        body,
      )
      .pipe(unwrapApi());
  }

  getPaymentProof(userId: string) {
    return this.http
      .get<ApiEnvelope<{ signedUrl: string; expiresInSeconds: number }>>(
        apiUrl(`/admin/candidate-kyc/${userId}/payment/proof`),
      )
      .pipe(unwrapApi());
  }

  complete(userId: string) {
    return this.http
      .post<ApiEnvelope<Record<string, any>>>(
        apiUrl(`/admin/candidate-kyc/${userId}/complete`),
        {},
      )
      .pipe(unwrapApi());
  }
}
