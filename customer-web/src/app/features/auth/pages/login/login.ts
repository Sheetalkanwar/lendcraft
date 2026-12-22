import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { FormFieldErrorComponent } from '../../../../shared/components/form-field-error/form-field-error';
import { indianMobileValidator } from '../../../../shared/validators/auth.validators';
import { OtpVerificationDialogComponent } from '../../components/otp-verification-dialog/otp-verification-dialog';

@Component({
  selector: 'app-login',
  imports: [
    ReactiveFormsModule,
    RouterLink,
    FormFieldErrorComponent,
    OtpVerificationDialogComponent,
  ],
  templateUrl: './login.html',
  styleUrl: './login.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  readonly loading = this.auth.loading;
  readonly error = this.auth.error;
  readonly otpOpen = signal(false);
  readonly otpMobile = signal('');
  readonly otpError = signal<string | null>(null);
  readonly otpChallenge = signal<string | null>(null);
  readonly cooldownSeconds = signal(30);

  readonly form = this.fb.nonNullable.group({
    mobile: ['', [Validators.required, indianMobileValidator()]],
  });

  constructor() {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    this.auth.setReturnUrl(returnUrl);
  }

  get routeReturnParams(): Record<string, string> {
    const returnUrl = this.auth.getReturnUrl();
    return returnUrl && returnUrl !== '/' ? { returnUrl } : {};
  }

  onMobileInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = input.value.replace(/\D/g, '').slice(0, 10);
    this.form.controls.mobile.setValue(value);
    input.value = value;
  }

  submit(): void {
    this.auth.clearError();
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const mobile = this.form.controls.mobile.value.trim();
    this.otpMobile.set(mobile);
    this.otpError.set(null);
    this.otpChallenge.set(null);

    this.auth.sendOtp({ mobile, purpose: 'LOGIN' }).subscribe({
      next: (res) => {
        this.otpChallenge.set(res.otpChallenge ?? null);
        this.cooldownSeconds.set(res.resendAvailableIn ?? 30);
        this.otpOpen.set(true);
      },
    });
  }

  onOtpVerified(otp: string): void {
    this.otpError.set(null);
    const challenge = this.otpChallenge();
    this.auth
      .verifyOtp({
        mobile: this.otpMobile(),
        otp,
        purpose: 'LOGIN',
        ...(challenge ? { otpChallenge: challenge } : {}),
      })
      .subscribe({
        next: (data) => {
          if (!data.accessToken || !data.user) {
            this.otpError.set(data.message || 'Unable to sign in. Please try again.');
            return;
          }
          this.otpOpen.set(false);
          this.auth.redirectAfterAuth();
        },
        error: (err: {
          error?: { message?: string; details?: { otpChallenge?: string } };
        }) => {
          const nextChallenge = err?.error?.details?.otpChallenge;
          if (nextChallenge) {
            this.otpChallenge.set(nextChallenge);
          }
          this.otpError.set(err?.error?.message ?? 'Invalid or expired OTP');
        },
      });
  }

  onResendOtp(): void {
    this.otpError.set(null);
    const challenge = this.otpChallenge();
    this.auth
      .sendOtp({
        mobile: this.otpMobile(),
        purpose: 'LOGIN',
        ...(challenge ? { otpChallenge: challenge } : {}),
      })
      .subscribe({
        next: (res) => {
          this.otpChallenge.set(res.otpChallenge ?? null);
          this.cooldownSeconds.set(res.resendAvailableIn ?? 30);
        },
        error: (err: { error?: { message?: string } }) => {
          this.otpError.set(err?.error?.message ?? 'Unable to resend OTP');
        },
      });
  }
}
