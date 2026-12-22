import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth.service';
import { FormFieldErrorComponent } from '../../../../shared/components/form-field-error/form-field-error';

@Component({
  selector: 'app-complete-profile',
  imports: [ReactiveFormsModule, RouterLink, FormFieldErrorComponent],
  templateUrl: './complete-profile.html',
  styleUrl: './complete-profile.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CompleteProfile {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly loading = this.auth.loading;
  readonly error = this.auth.error;
  readonly formError = signal<string | null>(null);
  readonly submitted = signal(0);
  readonly mobile = signal('');
  private registrationToken = '';

  readonly form = this.fb.nonNullable.group({
    fullName: ['', [Validators.required, Validators.minLength(2)]],
    email: ['', [Validators.required, Validators.email]],
    dob: [''],
    gender: ['' as '' | 'MALE' | 'FEMALE' | 'OTHER' | 'PREFER_NOT_TO_SAY'],
  });

  constructor() {
    const returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
    this.auth.setReturnUrl(returnUrl);

    this.registrationToken = this.route.snapshot.queryParamMap.get('token') ?? '';
    this.mobile.set(this.route.snapshot.queryParamMap.get('mobile') ?? '');

    if (!this.registrationToken) {
      void this.router.navigate(['/auth/signup'], {
        queryParams: returnUrl ? { returnUrl } : undefined,
      });
    }
  }

  isInvalid(
    name: 'fullName' | 'email' | 'dob' | 'gender',
  ): boolean {
    const ctrl = this.form.controls[name];
    return ctrl.invalid && (ctrl.touched || ctrl.dirty || this.submitted() > 0);
  }

  submit(): void {
    this.auth.clearError();
    this.formError.set(null);
    this.form.markAllAsTouched();
    this.form.updateValueAndValidity();
    this.submitted.update((n) => n + 1);

    if (this.form.invalid) {
      this.formError.set('Please fix the highlighted fields.');
      return;
    }

    const { fullName, email, dob, gender } = this.form.getRawValue();
    this.auth
      .completeRegistration({
        registrationToken: this.registrationToken,
        fullName: fullName.trim(),
        email: email.trim(),
        password: this.generateFallbackPassword(),
        ...(dob ? { dob } : {}),
        ...(gender ? { gender } : {}),
      })
      .subscribe({
        next: () => this.auth.redirectAfterAuth(),
      });
  }

  /**
   * Generates a strong random password for OTP-only signup so both current and
   * legacy /complete-registration schemas accept the request.
   */
  private generateFallbackPassword(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const bytes = new Uint8Array(16);
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    let token = '';
    for (const b of bytes) {
      token += chars[b % chars.length];
    }
    return `Lx1a${token}`;
  }
}
