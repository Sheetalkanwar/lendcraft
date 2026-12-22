import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { InputTextModule } from 'primeng/inputtext';
import { SkeletonModule } from 'primeng/skeleton';
import { ToastModule } from 'primeng/toast';
import { AuthService } from '../../../../core/services/auth.service';
import {
  CreateKycFeeOrderResponse,
  PaymentService,
} from '../../../emi/services/payment.service';
import { openCashfreeCheckout } from '../../../emi/utils/cashfree-checkout';
import { VerificationService } from '../../services/verification.service';

export type KycStepNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

@Component({
  selector: 'app-identity-verification',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    ButtonModule,
    CardModule,
    InputTextModule,
    SkeletonModule,
    ToastModule,
  ],
  providers: [MessageService],
  templateUrl: './identity-verification.html',
  styleUrl: './identity-verification.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IdentityVerificationComponent implements OnInit, OnDestroy {
  private readonly verification = inject(VerificationService);
  private readonly paymentApi = inject(PaymentService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly fb = inject(FormBuilder);
  private readonly messages = inject(MessageService);

  @ViewChild('faceVideo') faceVideoRef?: ElementRef<HTMLVideoElement>;

  readonly bootstrapping = signal(true);
  readonly activeStep = signal<KycStepNumber>(1);
  readonly kycSteps: ReadonlyArray<{ num: KycStepNumber; label: string }> = [
    { num: 1, label: 'Aadhaar' },
    { num: 2, label: 'PAN' },
    { num: 3, label: 'ID Photos' },
    { num: 4, label: 'Bank' },
    { num: 5, label: 'Face Liveness' },
    { num: 6, label: '₹399 Fee' },
    { num: 7, label: 'Complete' },
  ];

  // Verification States
  readonly aadhaarVerified = signal(false);
  readonly panVerified = signal(false);
  readonly documentsUploaded = signal(false);
  readonly bankVerified = signal(false);
  readonly faceVerified = signal(false);
  readonly kycFeePaid = signal(false);
  readonly kycCompleted = signal(false);

  // Verified Details
  readonly displayMobile = signal('');
  readonly maskedAadhaar = signal<string | null>(null);
  readonly maskedPan = signal<string | null>(null);
  readonly creditScore = signal<number | null>(null);
  readonly maskedBankAccount = signal<string | null>(null);
  readonly verifiedBankName = signal<string | null>(null);
  readonly faceLivenessScore = signal<number | null>(null);
  readonly kycFeePaidAt = signal<string | null>(null);
  readonly kycCompletedAt = signal<string | null>(null);
  readonly appReturnUrl = signal<string | null>(null);

  // Step 1: DigiLocker (Cashfree) State
  readonly digilockerStep = signal<'enter' | 'redirect' | 'fetching' | 'done'>('enter');
  readonly digilockerClientId = signal<string | null>(null);
  readonly digilockerUrl = signal<string | null>(null);
  readonly digilockerKycData = signal<{
    name: string;
    gender: string;
    dob: string;
    masked_aadhaar: string;
    father_name: string;
    profile_image: string;
    address?: any;
  } | null>(null);
  private pollIntervalId: ReturnType<typeof setInterval> | null = null;
  private digilockerMessageHandler: ((event: MessageEvent) => void) | null = null;
  readonly verifyingAadhaar = signal(false);
  readonly activeDigilockerFlow = signal<'signin' | 'signup'>('signin');

  // Step 2: PAN (Cashfree Secure ID) State
  readonly verifyingPan = signal(false);
  readonly panSuccessPulse = signal(false);

  readonly experianForm = this.fb.nonNullable.group({
    mobile_no: ['', Validators.required],
    pan: ['', [Validators.required, Validators.pattern(/^[A-Z]{5}[0-9]{4}[A-Z]$/)]],
    first_name: ['', Validators.required],
    last_name: ['', Validators.required],
    dob: ['', Validators.required],
  });

  // Step 3: Document Photos (Aadhaar Front, Aadhaar Back, PAN Card) State
  readonly aadhaarFrontImage = signal<string | null>(null);
  readonly aadhaarBackImage = signal<string | null>(null);
  readonly panCardImage = signal<string | null>(null);
  readonly uploadingDocuments = signal(false);
  readonly documentsError = signal<string | null>(null);
  readonly documentsSuccessPulse = signal(false);

  // Step 4: Bank Verification (Cashfree Secure ID) State
  readonly verifyingBank = signal(false);
  readonly bankSuccessPulse = signal(false);
  readonly bankFormError = signal<string | null>(null);
  readonly bankForm = this.fb.nonNullable.group({
    accountHolderName: ['', [Validators.required, Validators.minLength(3), Validators.maxLength(100)]],
    bankName: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(100)]],
    accountNumber: ['', [Validators.required, Validators.pattern(/^\d{8,18}$/)]],
    confirmAccountNumber: ['', [Validators.required, Validators.pattern(/^\d{8,18}$/)]],
    ifscCode: ['', [Validators.required, Validators.pattern(/^[A-Z]{4}0[A-Z0-9]{6}$/)]],
    accountType: ['SAVINGS' as 'SAVINGS' | 'CURRENT', Validators.required],
  });

  // Step 4: Face Liveness Verification (Cashfree Secure ID) State
  readonly verifyingFace = signal(false);
  readonly faceSuccessPulse = signal(false);
  readonly faceError = signal<string | null>(null);
  readonly cameraActive = signal(false);
  readonly cameraStarting = signal(false);
  readonly cameraError = signal<string | null>(null);
  readonly capturedSelfie = signal<string | null>(null);
  private mediaStream: MediaStream | null = null;

  // Step 5: ₹399 Cashfree PG Fee Payment State
  readonly kycFeeLoading = signal(false);
  readonly kycFeeError = signal<string | null>(null);
  readonly kycFeeOrderId = signal<string | null>(null);

  // Step 6: Final Complete KYC State
  readonly completingKyc = signal(false);

  /**
   * True once KYC is completed OR once Aadhaar + PAN + Bank + Face Liveness + ₹399 Fee are all verified/paid.
   * When locked, the interactive stepper and ₹399 payment screen are permanently locked out
   * and replaced by a read-only verified KYC card.
   */
  readonly isKycLocked = computed(
    () =>
      this.kycCompleted() ||
      (this.aadhaarVerified() &&
        this.panVerified() &&
        this.documentsUploaded() &&
        this.bankVerified() &&
        this.faceVerified() &&
        this.kycFeePaid()),
  );

  readonly formattedMobile = computed(() => this.formatIndianMobile(this.displayMobile()));
  readonly kycStepLabel = computed(() => {
    if (this.isKycLocked()) {
      return 'KYC Verified & Locked — Ready for Shopping & EMI';
    }
    switch (this.activeStep()) {
      case 1:
        return 'Step 1 of 7 — Aadhaar (DigiLocker)';
      case 2:
        return 'Step 2 of 7 — PAN Verification';
      case 3:
        return 'Step 3 of 7 — Aadhaar Front, Back & PAN Photos';
      case 4:
        return 'Step 4 of 7 — Bank Account';
      case 5:
        return 'Step 5 of 7 — Face Liveness (Cashfree)';
      case 6:
        return 'Step 6 of 7 — ₹399 KYC Fee (Cashfree)';
      case 7:
        return 'Step 7 of 7 — KYC Summary & Complete';
    }
  });

  ngOnInit(): void {
    this.appReturnUrl.set(this.readAppHandoffReturnUrl(true));
    const userMobile = this.auth.user()?.mobile ?? '';
    this.displayMobile.set(userMobile);
    this.loadStatus();
    this.listenForDigilockerMessage();

    // Returning from DigiLocker (query) or same-tab resume (localStorage).
    // Do NOT delete digilocker_client_id until verification succeeds.
    const queryClientId = this.route.snapshot.queryParamMap.get('client_id');
    const storedClientId =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('digilocker_client_id')
        : null;
    const clientId = queryClientId || storedClientId;

    if (clientId) {
      this.digilockerClientId.set(clientId);
      this.digilockerStep.set('fetching');
      this.checkAndFetchDigilocker(clientId, true);
    }
  }

  ngOnDestroy(): void {
    this.stopPollingDigilocker();
    this.stopFaceCamera();
    if (typeof window !== 'undefined' && this.digilockerMessageHandler) {
      window.removeEventListener('message', this.digilockerMessageHandler);
      this.digilockerMessageHandler = null;
    }
  }

  isStepCompleted(num: KycStepNumber): boolean {
    switch (num) {
      case 1:
        return this.aadhaarVerified();
      case 2:
        return this.panVerified();
      case 3:
        return this.documentsUploaded();
      case 4:
        return this.bankVerified();
      case 5:
        return this.faceVerified();
      case 6:
        return this.kycFeePaid();
      case 7:
        return this.kycCompleted();
    }
  }

  isStepUnlocked(num: KycStepNumber): boolean {
    switch (num) {
      case 1:
        return true;
      case 2:
        return this.aadhaarVerified();
      case 3:
        return this.aadhaarVerified() && this.panVerified();
      case 4:
        return this.aadhaarVerified() && this.panVerified() && this.documentsUploaded();
      case 5:
        return (
          this.aadhaarVerified() &&
          this.panVerified() &&
          this.documentsUploaded() &&
          this.bankVerified()
        );
      case 6:
        return (
          this.aadhaarVerified() &&
          this.panVerified() &&
          this.documentsUploaded() &&
          this.bankVerified() &&
          this.faceVerified()
        );
      case 7:
        return (
          this.aadhaarVerified() &&
          this.panVerified() &&
          this.documentsUploaded() &&
          this.bankVerified() &&
          this.faceVerified() &&
          this.kycFeePaid()
        );
    }
  }

  goToStep(num: KycStepNumber): void {
    if (this.isKycLocked()) {
      this.stopFaceCamera();
      this.activeStep.set(7);
      return;
    }
    if (!this.isStepUnlocked(num)) return;
    if (num !== 5) {
      this.stopFaceCamera();
    }
    this.activeStep.set(num);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }

  private syncActiveStep(): void {
    if (this.isKycLocked()) {
      this.stopFaceCamera();
      this.activeStep.set(7);
      return;
    }
    if (!this.aadhaarVerified()) {
      this.activeStep.set(1);
    } else if (!this.panVerified()) {
      this.activeStep.set(2);
    } else if (!this.documentsUploaded()) {
      this.activeStep.set(3);
    } else if (!this.bankVerified()) {
      this.activeStep.set(4);
    } else if (!this.faceVerified()) {
      this.activeStep.set(5);
    } else if (!this.kycFeePaid()) {
      this.activeStep.set(6);
    } else {
      this.activeStep.set(7);
    }
  }

  private loadStatus(): void {
    this.verification.getStatus().subscribe({
      next: (status) => {
        this.aadhaarVerified.set(status.aadhaarVerified);
        this.panVerified.set(status.panVerified);
        this.documentsUploaded.set(
          Boolean(status.documentsUploaded || status.kyc?.documentsUploaded),
        );
        this.bankVerified.set(status.bankVerified);
        this.faceVerified.set(Boolean(status.faceVerified || status.kyc?.faceVerified));
        if (this.documentsUploaded()) {
          this.hydrateDocuments();
        }
        if (status.kyc?.faceLivenessScore != null && Number(status.kyc.faceLivenessScore) > 0) {
          this.faceLivenessScore.set(Number(status.kyc.faceLivenessScore));
        }
        const alreadyCompleted = Boolean(status.kycCompleted || status.kyc?.kycCompleted);
        const alreadyPaid = Boolean(
          status.kycFeePaid || status.kyc?.kycFeePaid || alreadyCompleted,
        );
        this.kycCompleted.set(alreadyCompleted);
        this.kycCompletedAt.set(status.kyc?.kycCompletedAt ?? null);
        if (alreadyPaid) {
          this.kycFeePaid.set(true);
          this.kycFeePaidAt.set(
            status.kycFeePaidAt ?? status.kyc?.kycCompletedAt ?? this.kycFeePaidAt(),
          );
        }

        if (status.aadhaarVerified) {
          this.digilockerStep.set('done');
          this.clearDigilockerClientId();
          this.verification.getAadhaarStatus().subscribe({
            next: (res) => {
              const data: any = res;
              if (data.masked_aadhaar) {
                this.maskedAadhaar.set(data.masked_aadhaar);
              } else if (data.aadhaarNumberMasked) {
                this.maskedAadhaar.set(data.aadhaarNumberMasked);
              }
              this.digilockerKycData.set({
                name: data.name ?? '',
                gender: data.gender ?? '',
                dob: data.dob ?? '',
                masked_aadhaar: data.masked_aadhaar ?? data.aadhaarNumberMasked ?? '',
                father_name: '',
                profile_image: data.profileImage ?? '',
              });

              // Pre-fill PAN form with Aadhaar data
              const fullName = data.name ?? '';
              const nameParts = fullName.trim().split(' ');
              const firstName = nameParts[0] || '';
              const lastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

              let dobStr = data.dob ?? '';
              if (dobStr && dobStr.includes('-') && dobStr.split('-')[0].length === 2) {
                const parts = dobStr.split('-');
                dobStr = `${parts[2]}-${parts[1]}-${parts[0]}`;
              } else if (dobStr && dobStr.includes('/')) {
                const parts = dobStr.split('/');
                dobStr = `${parts[2]}-${parts[1]}-${parts[0]}`;
              }

              this.experianForm.patchValue({
                first_name: firstName,
                last_name: lastName,
                dob: dobStr,
                mobile_no: this.auth.user()?.mobile?.replace(/\D/g, '').slice(-10) ?? '',
              });
            },
          });
        } else {
          // Resume pending DigiLocker from Mongo-backed client_id when local state was lost.
          this.verification.getAadhaarStatus().subscribe({
            next: (aadhaar) => {
              const pendingId = (aadhaar as { client_id?: string | null }).client_id;
              if (!pendingId || this.aadhaarVerified()) return;
              if (this.digilockerClientId()) return;
              this.digilockerClientId.set(pendingId);
              if (typeof localStorage !== 'undefined') {
                localStorage.setItem('digilocker_client_id', pendingId);
              }
              this.digilockerStep.set('redirect');
              this.startPollingDigilocker(pendingId);
            },
            error: () => {
              /* optional resume */
            },
          });
        }

        if (status.kyc?.cibil_score && Number(status.kyc.cibil_score) > 0) {
          this.creditScore.set(Number(status.kyc.cibil_score));
        }

        if (status.kyc?.panNumber) {
          this.maskedPan.set(this.maskString(status.kyc.panNumber));
        }

        if (status.panVerified) {
          this.hydrateBankSection(status.bankVerified);
        }

        // Wait for KYC fee status before hiding skeleton if Aadhaar+PAN+Bank are done
        // so Step 4 ("Pay ₹399") never flashes for a user who already paid!
        if (!alreadyPaid && status.aadhaarVerified && status.panVerified && status.bankVerified) {
          this.hydrateKycFeeStatus(true);
        } else {
          this.bootstrapping.set(false);
          this.syncActiveStep();
          this.hydrateKycFeeStatus(false);
        }
      },
      error: () => {
        this.bootstrapping.set(false);
        this.toastError('Failed to load verification status.');
      },
    });
  }

  private hydrateKycFeeStatus(finishBootstrap = false): void {
    this.paymentApi.getKycFeeStatus().subscribe({
      next: (fee) => {
        if (fee?.paid) {
          this.kycFeePaid.set(true);
          this.kycFeePaidAt.set(fee.paidAt ?? this.kycFeePaidAt());
        }
        if (finishBootstrap) {
          this.bootstrapping.set(false);
        }
        this.syncActiveStep();
        if (this.isKycLocked() && !this.kycCompleted()) {
          this.completeKyc(true);
        }
      },
      error: () => {
        if (finishBootstrap) {
          this.bootstrapping.set(false);
        }
        this.syncActiveStep();
      },
    });
  }

  goToSummary(): void {
    void this.router.navigateByUrl('/verification/summary');
  }

  goToHome(): void {
    void this.router.navigateByUrl('/');
  }

  goToProfile(): void {
    void this.router.navigateByUrl('/profile');
  }

  private hydrateBankSection(alreadyBankVerified: boolean): void {
    const fullName = [
      this.experianForm.value.first_name,
      this.experianForm.value.last_name,
    ]
      .filter(Boolean)
      .join(' ')
      .trim();
    if (fullName && !this.bankForm.value.accountHolderName) {
      this.bankForm.patchValue({ accountHolderName: fullName });
    }

    this.verification.getBankStatus().subscribe({
      next: (bank) => {
        this.bankVerified.set(bank.bankVerified || alreadyBankVerified);
        if (bank.bankVerified) {
          this.maskedBankAccount.set(bank.accountNumberMasked);
          this.verifiedBankName.set(bank.bankName);
        }
        this.syncActiveStep();
      },
      error: () => {
        /* status endpoint optional for showing the form */
      },
    });
  }

  // --- Step 1: Cashfree DigiLocker Flow ---
  startDigilocker(userFlow: 'signin' | 'signup' = 'signin'): void {
    this.activeDigilockerFlow.set(userFlow);
    this.verifyingAadhaar.set(true);
    this.verification.digilockerGenerate('', userFlow).subscribe({
      next: (res) => {
        this.verifyingAadhaar.set(false);
        if (
          (res as { alreadyVerified?: boolean; verified?: boolean }).alreadyVerified ||
          (res as { verified?: boolean }).verified
        ) {
          this.aadhaarVerified.set(true);
          this.digilockerStep.set('done');
          this.clearDigilockerClientId();
          this.toastSuccess('Aadhaar is already verified.');
          this.loadStatus();
          return;
        }
        this.digilockerClientId.set(res.client_id);
        if (res.digilocker_url) {
          this.digilockerUrl.set(res.digilocker_url);
          this.digilockerStep.set('redirect');
          if (typeof localStorage !== 'undefined') {
            localStorage.setItem('digilocker_client_id', res.client_id);
          }
          this.openDigilockerPopup(res.digilocker_url, res.client_id);
        } else {
          this.toastWarn('Failed to generate DigiLocker URL.');
        }
      },
      error: () => {
        this.verifyingAadhaar.set(false);
        this.toastError(this.verification.error() ?? 'DigiLocker init failed.');
      },
    });
  }

  checkDigilockerNow(): void {
    const clientId = this.digilockerClientId();
    if (!clientId) {
      this.startDigilocker();
      return;
    }
    this.checkAndFetchDigilocker(clientId, true);
  }

  private listenForDigilockerMessage(): void {
    if (typeof window === 'undefined') return;
    this.digilockerMessageHandler = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; client_id?: string | null };
      if (data?.type !== 'lendcraft-digilocker-complete') return;
      const clientId = data.client_id || this.digilockerClientId();
      if (clientId && !this.aadhaarVerified()) {
        this.checkAndFetchDigilocker(clientId, true);
      }
    };
    window.addEventListener('message', this.digilockerMessageHandler);
  }

  private openDigilockerPopup(url: string, clientId: string): void {
    const width = 500;
    const height = 750;
    const left = window.innerWidth / 2 - width / 2;
    const top = window.innerHeight / 2 - height / 2;
    const popup = window.open(
      url,
      'DigiLockerVerification',
      `width=${width},height=${height},top=${top},left=${left},scrollbars=yes,resizable=yes`,
    );

    if (!popup || popup.closed || typeof popup.closed === 'undefined') {
      this.toastWarn(
        'Popup blocked. Opening DigiLocker in a new tab — keep this page open.',
      );
      const tab = window.open(url, '_blank', 'noopener,noreferrer');
      if (!tab) {
        this.toastError(
          'Unable to open DigiLocker. Please allow popups/new tabs and try again.',
        );
        this.digilockerStep.set('enter');
        return;
      }
      this.startPollingDigilocker(clientId);
      return;
    }

    this.startPollingDigilocker(clientId, popup);
  }

  private startPollingDigilocker(clientId: string, popup?: Window): void {
    this.stopPollingDigilocker();
    let attempts = 0;
    const maxAttempts = 100; // 5 mins at 3s interval

    this.pollIntervalId = setInterval(() => {
      attempts++;
      if (popup && popup.closed) {
        this.stopPollingDigilocker();
        this.checkAndFetchDigilocker(clientId, true);
        return;
      }
      this.checkAndFetchDigilocker(clientId, false, popup);

      if (attempts >= maxAttempts) {
        this.stopPollingDigilocker();
        this.toastWarn('DigiLocker verification timed out. You can retry from this page.');
        this.digilockerStep.set('redirect');
        this.verifyingAadhaar.set(false);
      }
    }, 3000);
  }

  checkAndFetchDigilocker(clientId: string, isFinal = false, popup?: Window): void {
    if (this.aadhaarVerified()) return;
    if (isFinal) this.verifyingAadhaar.set(true);
    this.verification.digilockerFetch(clientId).subscribe({
      next: (res) => {
        if (res.verified) {
          this.stopPollingDigilocker();
          if (popup && !popup.closed) {
            try {
              popup.close();
            } catch {
              /* ignore */
            }
          }
          this.verifyingAadhaar.set(false);
          this.clearDigilockerClientId();
          this.digilockerKycData.set({
            name: res.name,
            gender: res.gender,
            dob: res.dob,
            masked_aadhaar: res.masked_aadhaar,
            father_name: res.father_name,
            profile_image: res.profile_image,
            address: res.address,
          });
          this.aadhaarVerified.set(true);
          this.maskedAadhaar.set(res.masked_aadhaar);
          this.digilockerStep.set('done');
          this.toastSuccess('Aadhaar verified successfully via DigiLocker.');
          void this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { client_id: null },
            queryParamsHandling: 'merge',
            replaceUrl: true,
          });
          this.loadStatus();
          this.activeStep.set(2);
        } else if (isFinal) {
          this.verifyingAadhaar.set(false);
          this.digilockerStep.set('redirect');
          this.toastWarn(
            'DigiLocker authorization is not complete yet. Finish in DigiLocker, then wait or tap Check Status Now.',
          );
        }
      },
      error: () => {
        if (isFinal) {
          this.stopPollingDigilocker();
          this.verifyingAadhaar.set(false);
          this.digilockerStep.set('redirect');
          this.toastError(
            this.verification.error() ??
              'Could not confirm DigiLocker yet. Stay on this page and retry.',
          );
        }
      },
    });
  }

  private stopPollingDigilocker(): void {
    if (this.pollIntervalId) {
      clearInterval(this.pollIntervalId);
      this.pollIntervalId = null;
    }
  }

  /** Re-open DigiLocker without navigating the current /verification tab away. */
  continueDigilockerRedirect(): void {
    const url = this.digilockerUrl();
    const clientId = this.digilockerClientId();
    if (url && clientId) {
      this.openDigilockerPopup(url, clientId);
      return;
    }
    if (clientId && !url) {
      this.startDigilocker();
      return;
    }
    this.toastWarn('DigiLocker session expired. Please start verification again.');
    this.digilockerStep.set('enter');
  }

  private clearDigilockerClientId(): void {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('digilocker_client_id');
    }
  }

  // --- Step 2: Cashfree PAN Verification Flow ---

  onPanInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 10);
    this.experianForm.controls.pan.setValue(value);
    input.value = value;
  }

  verifyPanAndCredit(): void {
    if (this.panVerified()) return;

    this.experianForm.markAllAsTouched();
    if (this.experianForm.invalid) {
      this.toastWarn('Please fill out all required PAN verification fields correctly.');
      return;
    }

    this.verifyingPan.set(true);

    this.verification
      .verifyPanAndCredit(this.experianForm.getRawValue())
      .subscribe({
        next: (res) => {
          this.verifyingPan.set(false);
          this.panVerified.set(true);
          this.maskedPan.set(res.panNumberMasked || this.maskString(this.experianForm.value.pan));
          const score = Number(res.score ?? 0);
          this.creditScore.set(score > 0 ? score : null);
          this.panSuccessPulse.set(true);
          setTimeout(() => this.panSuccessPulse.set(false), 2000);
          this.toastSuccess(
            score > 0
              ? 'PAN verified & credit report fetched successfully.'
              : 'PAN verified successfully via Cashfree.',
          );

          this.hydrateBankSection(false);
          this.goToStep(3);
        },
        error: () => {
          this.verifyingPan.set(false);
          this.toastError(this.verification.error() ?? 'PAN verification failed.');
        },
      });
  }

  // --- Step 3: Document Photos (Aadhaar Front, Aadhaar Back, PAN Card) Flow ---

  private hydrateDocuments(): void {
    this.verification.getDocuments().subscribe({
      next: (docs) => {
        if (docs.aadhaarFrontImage) this.aadhaarFrontImage.set(docs.aadhaarFrontImage);
        if (docs.aadhaarBackImage) this.aadhaarBackImage.set(docs.aadhaarBackImage);
        if (docs.panCardImage) this.panCardImage.set(docs.panCardImage);
        if (docs.documentsUploaded) {
          this.documentsUploaded.set(true);
        }
      },
      error: () => undefined,
    });
  }

  onDocumentPhotoSelected(
    field: 'aadhaarFront' | 'aadhaarBack' | 'panCard',
    event: Event,
  ): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.documentsError.set('Please select a valid image file (JPG or PNG).');
      return;
    }

    this.documentsError.set(null);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 1200;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.82);
        if (field === 'aadhaarFront') {
          this.aadhaarFrontImage.set(compressed);
        } else if (field === 'aadhaarBack') {
          this.aadhaarBackImage.set(compressed);
        } else {
          this.panCardImage.set(compressed);
        }
      };
      img.onerror = () => {
        this.documentsError.set('Could not read the selected image. Please try another photo.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  clearDocumentPhoto(field: 'aadhaarFront' | 'aadhaarBack' | 'panCard'): void {
    if (field === 'aadhaarFront') this.aadhaarFrontImage.set(null);
    else if (field === 'aadhaarBack') this.aadhaarBackImage.set(null);
    else this.panCardImage.set(null);
  }

  submitDocumentPhotos(): void {
    const aadhaarFrontImage = this.aadhaarFrontImage();
    const aadhaarBackImage = this.aadhaarBackImage();
    const panCardImage = this.panCardImage();

    if (!aadhaarFrontImage || !aadhaarBackImage || !panCardImage) {
      this.documentsError.set(
        'Please upload all 3 photos: Aadhaar Front, Aadhaar Back, and PAN Card.',
      );
      return;
    }
    if (this.uploadingDocuments()) return;

    this.documentsError.set(null);
    this.uploadingDocuments.set(true);

    this.verification
      .uploadDocuments({ aadhaarFrontImage, aadhaarBackImage, panCardImage })
      .subscribe({
        next: () => {
          this.uploadingDocuments.set(false);
          this.documentsUploaded.set(true);
          this.documentsSuccessPulse.set(true);
          setTimeout(() => this.documentsSuccessPulse.set(false), 2000);
          this.toastSuccess('Aadhaar Front, Back & PAN photos uploaded successfully!');
          this.goToStep(4);
        },
        error: () => {
          this.uploadingDocuments.set(false);
          const msg =
            this.verification.error() ?? 'Failed to upload document photos. Please retry.';
          this.documentsError.set(msg);
          this.toastError(msg);
        },
      });
  }

  // --- Step 4: Cashfree Bank Account Verification Flow ---

  onIfscInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 11);
    this.bankForm.controls.ifscCode.setValue(value);
    input.value = value;
  }

  onBankAccountInput(control: 'accountNumber' | 'confirmAccountNumber', event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.replace(/\D/g, '').slice(0, 18);
    this.bankForm.controls[control].setValue(value);
    input.value = value;
  }

  verifyBank(): void {
    if (this.bankVerified()) return;

    this.bankForm.markAllAsTouched();
    if (this.bankForm.invalid) {
      this.bankFormError.set('Please correct the highlighted fields.');
      return;
    }

    const { accountNumber, confirmAccountNumber } = this.bankForm.getRawValue();
    if (accountNumber !== confirmAccountNumber) {
      this.bankFormError.set('Account number and confirm account number must match.');
      return;
    }

    this.bankFormError.set(null);
    this.verifyingBank.set(true);
    const payload = this.bankForm.getRawValue();

    this.verification.verifyBank(payload).subscribe({
      next: (res) => {
        this.verifyingBank.set(false);
        this.bankVerified.set(true);
        this.maskedBankAccount.set(res.accountNumberMasked ?? null);
        this.verifiedBankName.set(res.bankName ?? payload.bankName);
        this.bankSuccessPulse.set(true);
        setTimeout(() => this.bankSuccessPulse.set(false), 2000);
        this.toastSuccess('Bank Account Verified Successfully via Cashfree.');
        this.hydrateKycFeeStatus();
        this.goToStep(5);
      },
      error: () => {
        this.verifyingBank.set(false);
        this.bankFormError.set(this.verification.error());
        this.toastError(this.verification.error() ?? 'Bank verification failed.');
      },
    });
  }

  // --- Step 5: Cashfree Face Liveness Verification Flow ---

  async startFaceCamera(): Promise<void> {
    if (this.cameraStarting() || this.verifyingFace()) return;
    this.faceError.set(null);
    this.cameraError.set(null);
    this.capturedSelfie.set(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      this.cameraError.set(
        'Live camera is not available in this browser. Use the "Capture / Upload Selfie" button below instead.',
      );
      return;
    }

    this.cameraStarting.set(true);
    try {
      this.stopFaceCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 720 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      this.mediaStream = stream;
      this.cameraActive.set(true);
      this.cameraStarting.set(false);

      window.setTimeout(() => {
        const video = this.faceVideoRef?.nativeElement;
        if (video && this.mediaStream) {
          video.srcObject = this.mediaStream;
          void video.play().catch(() => undefined);
        }
      }, 60);
    } catch (err: any) {
      this.cameraStarting.set(false);
      this.cameraActive.set(false);
      const name = String(err?.name || '');
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        this.cameraError.set(
          'Camera permission was denied. Allow camera access in your browser address bar, or use "Capture / Upload Selfie" below.',
        );
      } else if (name === 'NotFoundError') {
        this.cameraError.set(
          'No camera found on this device. Use "Capture / Upload Selfie" below.',
        );
      } else {
        this.cameraError.set(
          'Unable to start camera. Please check permissions or use "Capture / Upload Selfie" below.',
        );
      }
    }
  }

  stopFaceCamera(): void {
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
      this.mediaStream = null;
    }
    const video = this.faceVideoRef?.nativeElement;
    if (video) {
      video.srcObject = null;
    }
    this.cameraActive.set(false);
  }

  captureFaceSelfie(): void {
    const video = this.faceVideoRef?.nativeElement;
    if (!video || !this.cameraActive()) return;

    const vw = video.videoWidth || 640;
    const vh = video.videoHeight || 480;
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(vw * scale);
    canvas.height = Math.round(vh * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      this.faceError.set('Unable to capture image from camera. Please try again.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    this.capturedSelfie.set(dataUrl);
    this.faceError.set(null);
    this.stopFaceCamera();
  }

  retakeFaceSelfie(): void {
    this.capturedSelfie.set(null);
    this.faceError.set(null);
    void this.startFaceCamera();
  }

  onSelfieFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      this.faceError.set('Please select a valid JPEG or PNG selfie image.');
      return;
    }

    this.stopFaceCamera();
    this.faceError.set(null);
    this.cameraError.set(null);

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 800;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        this.capturedSelfie.set(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.onerror = () => {
        this.faceError.set('Could not read the selected image. Please try another photo.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  submitFaceLiveness(): void {
    const selfie = this.capturedSelfie();
    if (!selfie || this.verifyingFace()) return;

    this.faceError.set(null);
    this.verifyingFace.set(true);

    this.verification.verifyFaceLiveness({ capturedImage: selfie }).subscribe({
      next: (res) => {
        this.verifyingFace.set(false);
        this.faceVerified.set(true);
        if (res?.score != null && Number(res.score) > 0) {
          this.faceLivenessScore.set(Number(res.score));
        }
        this.capturedSelfie.set(null);
        this.stopFaceCamera();
        this.faceSuccessPulse.set(true);
        setTimeout(() => this.faceSuccessPulse.set(false), 2000);
        this.toastSuccess('Face Liveness verified successfully via Cashfree!');
        this.hydrateKycFeeStatus();
        this.goToStep(this.kycFeePaid() ? 7 : 6);
      },
      error: () => {
        this.verifyingFace.set(false);
        const msg =
          this.verification.error() ??
          'Face liveness check failed. Please retake a clear selfie in good lighting.';
        this.faceError.set(msg);
        this.toastError(msg);
      },
    });
  }

  // --- Step 5: Cashfree PG ₹399 KYC Fee Payment Flow ---

  payKycFee(): void {
    if (!this.bankVerified() || !this.faceVerified() || this.kycFeeLoading()) return;
    this.kycFeeError.set(null);
    this.kycFeeLoading.set(true);

    this.paymentApi.createKycFeeOrder().subscribe({
      next: (order) => {
        this.kycFeeOrderId.set(order.orderId);
        if (order.paymentDevBypass) {
          this.verifyKycFeeWithRetry(order.orderId, 0, false);
          return;
        }
        void this.launchCashfreeKycPayment(order);
      },
      error: (err: unknown) => {
        const httpErr = err as {
          status?: number;
          error?: { code?: string; message?: string; details?: { code?: string } };
        };
        const code = httpErr?.error?.code;
        const detailCode = httpErr?.error?.details?.code;
        if (
          code === 'KYC_FEE_ALREADY_PAID' ||
          detailCode === 'KYC_FEE_ALREADY_PAID' ||
          httpErr?.status === 409
        ) {
          this.kycFeePaid.set(true);
          this.kycFeeLoading.set(false);
          this.activeStep.set(7);
          this.completeKyc(true);
          this.toastSuccess('₹399 KYC fee is already paid. KYC is locked & complete!');
          return;
        }
        const msg =
          httpErr?.error?.message ||
          this.paymentApi.error() ||
          'Unable to create ₹399 Cashfree order.';
        this.kycFeeLoading.set(false);
        this.kycFeeError.set(msg);
        this.toastError(msg);
      },
    });
  }

  private async launchCashfreeKycPayment(order: CreateKycFeeOrderResponse): Promise<void> {
    try {
      if (!order.paymentSessionId) {
        throw new Error('Cashfree did not return a payment session.');
      }
      const outcome = await openCashfreeCheckout(
        order.paymentSessionId,
        order.cashfreeMode ?? 'production',
      );
      if (outcome === 'redirected') {
        return;
      }
      this.verifyKycFeeWithRetry(order.orderId, 0, outcome === 'dismissed');
    } catch (err: any) {
      const msg = err?.message || 'Unable to open Cashfree checkout. Please try again.';
      this.kycFeeLoading.set(false);
      this.kycFeeError.set(msg);
      this.toastError(msg);
    }
  }

  private verifyKycFeeWithRetry(orderId: string, attempt: number, fromDismiss: boolean): void {
    this.paymentApi.verifyKycFee({ orderId }).subscribe({
      next: (res) => {
        this.kycFeePaid.set(true);
        this.kycFeePaidAt.set(res?.paidAt ?? new Date().toISOString());
        this.kycFeeLoading.set(false);
        this.kycFeeError.set(null);
        this.activeStep.set(7);
        this.completeKyc(true);
        this.toastSuccess('₹399 KYC verification fee paid! Your KYC is now locked & complete.');
      },
      error: (err: unknown) => {
        const httpErr = err as {
          error?: { code?: string; message?: string; details?: { code?: string } };
        };
        const code = httpErr?.error?.code || httpErr?.error?.details?.code;
        if (code === 'PAYMENT_NOT_PAID' && attempt < 3) {
          window.setTimeout(() => this.verifyKycFeeWithRetry(orderId, attempt + 1, fromDismiss), 1500);
          return;
        }
        this.kycFeeLoading.set(false);
        const msg = fromDismiss
          ? 'Payment was not completed. Tap Pay ₹399 via Cashfree to retry, or Check Payment Status if debited.'
          : httpErr?.error?.message ||
            this.paymentApi.error() ||
            'Unable to verify ₹399 payment yet.';
        this.kycFeeError.set(msg);
        this.toastWarn(msg);
      },
    });
  }

  recheckKycFeeStatus(): void {
    if (this.kycFeeLoading()) return;
    this.kycFeeError.set(null);
    this.kycFeeLoading.set(true);
    const orderId = this.kycFeeOrderId();
    if (orderId) {
      this.paymentApi.verifyKycFee({ orderId }).subscribe({
        next: (res) => {
          this.kycFeePaid.set(true);
          this.kycFeePaidAt.set(res?.paidAt ?? new Date().toISOString());
          this.kycFeeLoading.set(false);
          this.activeStep.set(7);
          this.completeKyc(true);
          this.toastSuccess('₹399 KYC payment confirmed! Your KYC is now locked & complete.');
        },
        error: () => this.fallbackCheckKycStatus(),
      });
      return;
    }
    this.fallbackCheckKycStatus();
  }

  private fallbackCheckKycStatus(): void {
    this.paymentApi.getKycFeeStatus().subscribe({
      next: (fee) => {
        this.kycFeeLoading.set(false);
        if (fee?.paid) {
          this.kycFeePaid.set(true);
          this.kycFeePaidAt.set(fee.paidAt ?? null);
          this.activeStep.set(7);
          this.completeKyc(true);
          this.toastSuccess('₹399 KYC payment confirmed! Your KYC is now locked & complete.');
        } else {
          const msg = 'Payment not confirmed yet. Complete ₹399 payment via Cashfree to continue.';
          this.kycFeeError.set(msg);
          this.toastWarn(msg);
        }
      },
      error: () => {
        this.kycFeeLoading.set(false);
        this.toastError(this.paymentApi.error() ?? 'Unable to check payment status.');
      },
    });
  }

  // --- Step 6: Complete KYC ---

  completeKyc(silent = false): void {
    if (
      !this.aadhaarVerified() ||
      !this.panVerified() ||
      !this.bankVerified() ||
      !this.kycFeePaid() ||
      this.completingKyc()
    ) {
      return;
    }
    this.completingKyc.set(true);
    this.verification.completeKyc().subscribe({
      next: (res) => {
        this.completingKyc.set(false);
        this.kycCompleted.set(true);
        this.kycCompletedAt.set(res?.kycCompletedAt ?? new Date().toISOString());
        this.auth.fetchMe().subscribe({ error: () => undefined });
        if (!silent) {
          this.toastSuccess('KYC Completed! Your account is now fully verified.');
          const returnUrl = this.appReturnUrl();
          if (returnUrl && typeof window !== 'undefined') {
            window.setTimeout(() => {
              window.location.href = returnUrl;
            }, 1200);
          }
        }
      },
      error: () => {
        this.completingKyc.set(false);
        if (!silent) {
          this.toastError(this.verification.error() ?? 'Failed to complete KYC.');
        }
      },
    });
  }

  returnToMobileApp(): void {
    const returnUrl = this.appReturnUrl();
    if (returnUrl && typeof window !== 'undefined') {
      window.location.href = returnUrl;
    }
  }

  private readAppHandoffReturnUrl(completed: boolean): string | null {
    if (typeof window === 'undefined' || typeof sessionStorage === 'undefined') {
      return null;
    }
    try {
      const raw = (sessionStorage.getItem('lx_app_handoff_return') || '').trim();
      if (!raw.startsWith('lendcraft://')) return null;
      if (!completed || raw.includes('kycCompleted=')) return raw;
      return `${raw}${raw.includes('?') ? '&' : '?'}kycCompleted=1`;
    } catch {
      return null;
    }
  }

  // --- Utils ---

  private formatIndianMobile(value: string | null | undefined): string {
    if (!value) return '';
    const digits = value.replace(/\D/g, '');
    if (digits.length >= 10) {
      const main = digits.slice(-10);
      return `+91 ${main.slice(0, 5)} ${main.slice(5)}`;
    }
    return value;
  }

  private maskString(val: string | null | undefined): string {
    if (!val || val.length < 4) return val || '';
    return 'X'.repeat(val.length - 4) + val.slice(-4);
  }

  private toastSuccess(msg: string) {
    this.messages.add({ severity: 'success', summary: 'Success', detail: msg });
  }

  private toastError(msg: string) {
    this.messages.add({ severity: 'error', summary: 'Error', detail: msg });
  }

  private toastWarn(msg: string) {
    this.messages.add({ severity: 'warn', summary: 'Warning', detail: msg });
  }
}
