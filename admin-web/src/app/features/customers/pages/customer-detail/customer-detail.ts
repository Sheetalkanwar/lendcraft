import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ButtonModule } from 'primeng/button';
import { TooltipModule } from 'primeng/tooltip';
import { MessageService } from 'primeng/api';
import { forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { PageHeader } from '../../../../shared/components/page-header/page-header';
import { BrandedLoader } from '../../../../shared/components/branded-loader/branded-loader';
import { ErrorState } from '../../../../shared/components/error-state/error-state';
import { StatusBadge } from '../../../../shared/components/status-badge/status-badge';
import { CustomerService } from '../../services/customer.service';
import { OrderService } from '../../../orders/services/order.service';
import { Order, orderDisplayId, paymentMethodLabel } from '../../../orders/models/order.models';
import { DialogModule } from 'primeng/dialog';
import { CanDirective } from '../../../../shared/directives/can.directive';
import {
  AdminAssistedKycService,
  AdminAssistedKycState,
} from '../../../candidate-kyc/admin-assisted-kyc.service';
import {
  downloadAadhaarHtmlDocument,
  downloadCompleteKycDocument,
  openCompleteKycDocument,
} from '../../../candidate-kyc/kyc-document.util';
import {
  Customer,
  CustomerActivity,
  CustomerEmiApplication,
  CustomerLoan,
  customerDisplayName,
  customerEmail,
  customerKycStatus,
  customerPhone,
  displayAadhaar,
  displayPan,
  formatKycAddress,
  humanizeAction,
  initialsFromName,
  kycAadhaarVerified,
  kycCibilScore,
  kycPanVerified,
} from '../../models/customer.models';

@Component({
  selector: 'app-customer-detail',
  standalone: true,
  imports: [
    CurrencyPipe,
    DatePipe,
    ButtonModule,
    TooltipModule,
    DialogModule,
    PageHeader,
    BrandedLoader,
    ErrorState,
    StatusBadge,
    CanDirective,
  ],
  templateUrl: './customer-detail.html',
  styleUrl: './customer-detail.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CustomerDetail {
  private readonly customers = inject(CustomerService);
  private readonly ordersApi = inject(OrderService);
  private readonly assistedKycApi = inject(AdminAssistedKycService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly messages = inject(MessageService);

  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly customer = signal<Customer | undefined>(undefined);
  readonly assistedKyc = signal<AdminAssistedKycState | null>(null);
  readonly activity = signal<CustomerActivity[]>([]);
  readonly loans = signal<CustomerLoan[]>([]);
  readonly emiApplications = signal<CustomerEmiApplication[]>([]);
  readonly orders = signal<Order[]>([]);
  readonly customerId = this.route.snapshot.paramMap.get('id')!;

  readonly title = computed(() => {
    const customer = this.customer();
    return customer ? customerDisplayName(customer) : 'Customer';
  });

  readonly initials = computed(() => initialsFromName(this.title()));
  readonly phone = computed(() => {
    const customer = this.customer();
    return customer ? customerPhone(customer) : '—';
  });
  readonly email = computed(() => {
    const customer = this.customer();
    return customer ? customerEmail(customer) : '—';
  });
  readonly kycStatus = computed(() => {
    const customer = this.customer();
    return customer ? customerKycStatus(customer) : 'Not Available';
  });
  readonly accountStatus = computed(() => {
    const customer = this.customer();
    if (!customer) return 'active';
    return customer.blocked ? 'blocked' : customer.status || 'active';
  });
  readonly address = computed(() => formatKycAddress(this.customer()?.kyc));
  readonly aadhaarVerified = computed(
    () =>
      kycAadhaarVerified(this.customer()?.kyc) ||
      this.assistedKyc()?.kyc.aadhaar?.status === 'VERIFIED',
  );
  readonly panVerified = computed(
    () =>
      kycPanVerified(this.customer()?.kyc) ||
      this.assistedKyc()?.kyc.pan?.status === 'VERIFIED',
  );
  readonly bankVerified = computed(() => this.assistedKyc()?.kyc.bank?.status === 'VERIFIED');
  readonly paymentVerified = computed(() =>
    ['PAID', 'PAID_MANUAL'].includes(String(this.assistedKyc()?.kyc.payment?.status ?? '')),
  );
  readonly aadhaarDisplay = computed(() => {
    const val = displayAadhaar(this.customer()?.kyc);
    return val !== '—' ? val : this.assistedKyc()?.kyc.aadhaar?.maskedAadhaar || '—';
  });
  readonly panDisplay = computed(() => {
    const val = displayPan(this.customer()?.kyc);
    return val !== '—' ? val : this.assistedKyc()?.kyc.pan?.maskedPan || '—';
  });
  readonly kycDocuments = computed(() => this.assistedKyc()?.kyc.documents ?? []);
  readonly cibilScore = computed(() => kycCibilScore(this.customer()?.kyc));

  readonly finance = computed(() => {
    const loans = this.loans();
    const active = loans.filter((l) => String(l.loanStatus).toUpperCase() === 'ACTIVE');
    const completed = loans.filter((l) =>
      ['CLOSED', 'COMPLETED', 'SETTLED'].includes(String(l.loanStatus).toUpperCase()),
    );
    return {
      totalLoans: loans.length,
      activeLoans: active.length,
      completedLoans: completed.length,
      outstanding: loans.reduce((sum, l) => sum + (l.outstandingAmount || 0), 0),
      paid: loans.reduce((sum, l) => sum + (l.paidAmount || 0), 0),
      totalOrders: this.orders().length,
      emiApps: this.emiApplications().length,
    };
  });

  readonly copyTooltip = {
    tooltipPosition: 'top' as const,
    appendTo: 'body',
    showDelay: 150,
    hideDelay: 0,
    tooltipEvent: 'hover' as const,
    tooltipStyleClass: 'catalog-tooltip',
  };

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);

    forkJoin({
      detail: this.customers.getDetail(this.customerId),
      orders: this.ordersApi.list().pipe(catchError(() => of([] as Order[]))),
      assistedKyc: this.assistedKycApi.get(this.customerId).pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ detail, orders, assistedKyc }) => {
        if (!detail) {
          this.customer.set(undefined);
          this.assistedKyc.set(null);
          this.activity.set([]);
          this.loans.set([]);
          this.emiApplications.set([]);
          this.orders.set([]);
          this.loading.set(false);
          return;
        }

        this.customer.set(detail.customer);
        this.assistedKyc.set(assistedKyc);
        this.activity.set(detail.activity);
        this.loans.set(detail.loans);
        this.emiApplications.set(detail.emiApplications);

        const phone = customerPhone(detail.customer);
        const phones = new Set(
          [detail.customer.phone, detail.customer.profile?.mobile_number, phone]
            .map((p) => String(p ?? '').trim())
            .filter((p) => p && p !== '—'),
        );

        this.orders.set(
          orders.filter((order) => {
            if (order.customerId === this.customerId || order.userId === this.customerId) {
              return true;
            }
            const orderPhone = String(order.customerPhone ?? '').trim();
            return !!orderPhone && phones.has(orderPhone);
          }),
        );
        this.loading.set(false);
      },
      error: (err: unknown) => {
        this.error.set(this.extractMessage(err));
        this.loading.set(false);
      },
    });
  }

  back(): void {
    this.router.navigate(['/customers']);
  }

  startAssistedKyc(): void {
    this.router.navigate(['/candidate-kyc', this.customerId]);
  }

  private enrichedKycState(): AdminAssistedKycState | null {
    const c = this.customer();
    if (!c) return this.assistedKyc();
    const kyc = c.kyc;
    const fallbackAddr = this.address();
    const state = this.assistedKyc() ?? {
      user: {
        id: this.customerId,
        name: this.title(),
        mobile: this.phone(),
        email: this.email(),
        kycStatus: this.kycStatus(),
      },
      kyc: {
        status: this.isKycVerified() ? 'verified' : this.kycStatus().toLowerCase(),
        aadhaar: kyc
          ? {
              status: this.aadhaarVerified() ? 'VERIFIED' : 'NOT_STARTED',
              maskedAadhaar: this.aadhaarDisplay() !== '—' ? this.aadhaarDisplay() : undefined,
              fullName: kyc.fullName || this.title(),
              dob: kyc.dob || undefined,
              gender: kyc.gender || undefined,
              address: fallbackAddr !== '—' ? fallbackAddr : undefined,
            }
          : null,
        pan: kyc
          ? {
              status: this.panVerified() ? 'VERIFIED' : 'NOT_STARTED',
              maskedPan: this.panDisplay() !== '—' ? this.panDisplay() : undefined,
              registeredName: kyc.fullName || this.title(),
            }
          : null,
        bank: null,
        payment: null,
        documents: [],
      },
      feeAmount: 399,
    };
    const existing = state.kyc.aadhaar;
    if (!existing) return state;
    return {
      ...state,
      kyc: {
        ...state.kyc,
        aadhaar: {
          ...existing,
          fullName: existing.fullName || kyc?.fullName || this.title(),
          dob: existing.dob || kyc?.dob || undefined,
          gender: existing.gender || kyc?.gender || undefined,
          address: existing.address || (fallbackAddr !== '—' ? fallbackAddr : undefined),
        },
      },
    };
  }

  viewFullKycDocument(): void {
    const state = this.enrichedKycState();
    if (state) openCompleteKycDocument(state);
  }

  downloadFullKycDocument(): void {
    const state = this.enrichedKycState();
    if (state) downloadCompleteKycDocument(state);
  }

  downloadAadhaarDocument(): void {
    const state = this.enrichedKycState();
    if (state) downloadAadhaarHtmlDocument(state);
  }

  docDownloadName(label: string): string {
    return label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'document';
  }

  isKycVerified(): boolean {
    return ['verified', 'approved'].includes(this.kycStatus().toLowerCase());
  }

  orderLabel(order: Order): string {
    return orderDisplayId(order);
  }

  methodLabel(order: Order): string {
    return paymentMethodLabel(order.paymentMethod);
  }

  viewOrder(order: Order): void {
    this.router.navigate(['/orders', order.id]);
  }

  actionLabel(action: string): string {
    return humanizeAction(action);
  }

  async copyId(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.customerId);
      this.messages.add({ severity: 'success', summary: 'Customer ID copied' });
    } catch {
      this.messages.add({ severity: 'warn', summary: 'Could not copy customer ID' });
    }
  }

    readonly savingKyc = signal(false);
  readonly kycConfirmTarget = signal<'Approved' | 'Rejected' | null>(null);

  askUpdateKyc(status: 'Approved' | 'Rejected'): void {
    if (this.savingKyc()) return;
    this.kycConfirmTarget.set(status);
  }

  cancelUpdateKyc(): void {
    if (this.savingKyc()) return;
    this.kycConfirmTarget.set(null);
  }

  confirmUpdateKyc(): void {
    const status = this.kycConfirmTarget();
    if (!status || this.savingKyc()) return;

    this.savingKyc.set(true);
    this.customers.updateKycStatus(this.customerId, status).subscribe({
      next: () => {
        this.savingKyc.set(false);
        this.kycConfirmTarget.set(null);
        this.customer.update((c) => {
          if (!c) return c;
          const profile = c.profile
            ? { ...c.profile, kyc_status: status }
            : {
                id: c.id,
                mobile_number: '',
                fullName: '',
                email: '',
                dob: '',
                gender: '',
                kyc_status: status,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
          return { ...c, profile };
        });
        this.messages.add({
          severity: 'success',
          summary: status === 'Approved' ? 'KYC approved' : 'KYC rejected',
          detail: this.title(),
        });
      },
      error: (err: unknown) => {
        this.savingKyc.set(false);
        this.messages.add({
          severity: 'error',
          summary: 'Could not update KYC status',
          detail: this.extractMessage(err),
        });
      },
    });
  }

  private extractMessage(err: unknown): string {
    if (err instanceof HttpErrorResponse) {
      const body = err.error as { message?: string } | undefined;
      return body?.message || 'Unable to load this customer.';
    }
    return 'Unable to load this customer.';
  }
}
