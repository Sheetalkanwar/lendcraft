import { Routes } from '@angular/router';
import { authGuard } from './core/guards/auth.guard';
import { AuthLayout } from './layout/auth-layout/auth-layout';
import { Shell } from './layout/shell/shell';

/**
 * LendCraft application routes.
 */
export const routes: Routes = [
  {
    path: '',
    component: Shell,
    children: [
      {
        path: '',
        loadComponent: () => import('./features/home/home').then((m) => m.Home),
        title: 'LendCraft — Shop What You Need. Pay in Easy EMIs.',
      },
      {
        path: 'products',
        loadChildren: () =>
          import('./features/products/products.routes').then((m) => m.PRODUCTS_ROUTES),
      },
      {
        path: 'checkout',
        loadChildren: () =>
          import('./features/checkout/checkout.routes').then((m) => m.CHECKOUT_ROUTES),
      },
      {
        path: 'cart',
        loadChildren: () =>
          import('./features/cart/cart.routes').then((m) => m.CART_ROUTES),
      },
      {
        path: 'wishlist',
        loadChildren: () =>
          import('./features/wishlist/wishlist.routes').then((m) => m.WISHLIST_ROUTES),
      },
      {
        path: 'my-orders',
        loadChildren: () =>
          import('./features/orders/orders.routes').then((m) => m.ORDERS_ROUTES),
      },
      {
        path: 'my-orders/:orderId',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/orders/pages/order-details/order-details').then(
            (m) => m.OrderDetailsComponent,
          ),
        title: 'Order Details — LendCraft',
      },
      {
        path: 'orders',
        pathMatch: 'full',
        redirectTo: 'my-orders',
      },
      {
        path: 'support',
        loadChildren: () =>
          import('./features/support/support.routes').then((m) => m.SUPPORT_ROUTES),
      },
      {
        path: 'careers',
        loadChildren: () =>
          import('./features/careers/careers.routes').then((m) => m.CAREERS_ROUTES),
      },
      {
        path: 'profile',
        loadChildren: () =>
          import('./features/profile/profile.routes').then((m) => m.PROFILE_ROUTES),
      },
      {
        path: 'verification',
        loadChildren: () =>
          import('./features/verification/verification.routes').then(
            (m) => m.VERIFICATION_ROUTES,
          ),
      },
      {
        path: 'mobile-verification',
        redirectTo: '/verification',
        pathMatch: 'full',
      },
      {
        path: 'aadhaar-verification',
        redirectTo: '/verification',
        pathMatch: 'full',
      },
      {
        path: 'pan-verification',
        redirectTo: '/verification',
        pathMatch: 'full',
      },
      {
        path: 'bank-verification',
        redirectTo: '/verification',
        pathMatch: 'full',
      },
      {
        path: 'application/pending',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/pending-review/pending-review').then(
            (m) => m.PendingReviewComponent,
          ),
        title: 'Application Pending Review — LendCraft',
      },
      {
        path: 'application/approved',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/approved-loan-offer/approved-loan-offer').then(
            (m) => m.ApprovedLoanOfferComponent,
          ),
        title: 'Approved Loan Offer — LendCraft',
      },
      {
        path: 'application/rejected',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/application-rejected/application-rejected').then(
            (m) => m.ApplicationRejectedComponent,
          ),
        title: 'Application Rejected — LendCraft',
      },
      {
        path: 'application/down-payment',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/down-payment/down-payment').then(
            (m) => m.DownPaymentComponent,
          ),
        title: 'Down Payment — LendCraft',
      },
      {
        path: 'payment-status',
        loadComponent: () =>
          import('./features/emi/pages/payment-status/payment-status').then(
            (m) => m.PaymentStatusComponent,
          ),
        title: 'Payment Status — LendCraft',
      },
      {
        path: 'application/order-confirmation',
        redirectTo: '/order/confirmation',
        pathMatch: 'full',
      },
      {
        path: 'order/confirmation',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/order-confirmation/order-confirmation').then(
            (m) => m.OrderConfirmationComponent,
          ),
        title: 'Order Confirmation — LendCraft',
      },
      {
        path: 'orders/:orderId',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/orders/pages/order-details/order-details').then(
            (m) => m.OrderDetailsComponent,
          ),
        title: 'Order Details — LendCraft',
      },
      {
        path: 'my-emi',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/my-emi/my-emi').then((m) => m.EmiDashboardComponent),
        title: 'My EMI — LendCraft',
      },
      {
        path: 'my-emis',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/my-emis/my-emis').then((m) => m.MyEmisComponent),
        title: 'My EMIs — LendCraft',
      },
      {
        path: 'my-emi/pay/:emiId',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/emi-payment/emi-payment').then(
            (m) => m.EmiPaymentComponent,
          ),
        title: 'Pay EMI — LendCraft',
      },
      {
        path: 'my-emi/payment-history',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/payment-history/payment-history').then(
            (m) => m.PaymentHistoryComponent,
          ),
        title: 'Payment History — LendCraft',
      },
      {
        path: 'my-emi/statement',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/loan-statement/loan-statement').then(
            (m) => m.LoanStatementComponent,
          ),
        title: 'Loan Statement — LendCraft',
      },
      {
        path: 'my-emi/autopay',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/emi/pages/autopay/autopay').then((m) => m.AutopayComponent),
        title: 'AutoPay — LendCraft',
      },
      {
        path: 'notifications',
        canActivate: [authGuard],
        loadComponent: () =>
          import('./features/notifications/pages/notification-center/notification-center').then(
            (m) => m.NotificationCenterComponent,
          ),
        title: 'Notifications — LendCraft',
      },
      {
        path: 'emi',
        pathMatch: 'full',
        redirectTo: 'verification',
      },
      {
        path: 'emi/pending-review',
        redirectTo: '/application/pending',
        pathMatch: 'full',
      },
      {
        path: 'terms-of-use',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'terms' },
        title: 'Terms & Conditions — LendCraft',
      },
      {
        path: 'terms-and-conditions',
        redirectTo: 'terms-of-use',
        pathMatch: 'full',
      },
      {
        path: 'privacy-policy',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'privacy' },
        title: 'Privacy Policy — LendCraft',
      },
      {
        path: 'refund-policy',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'refund' },
        title: 'Refund & Cancellation Policy — LendCraft',
      },
      {
        path: 'shipping-policy',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'shipping' },
        title: 'Shipping & Delivery Policy — LendCraft',
      },
      {
        path: 'contact-us',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'contact' },
        title: 'Contact Us — LendCraft',
      },
      {
        path: 'grievance-redressal',
        loadComponent: () =>
          import('./features/legal/legal-policy').then((m) => m.LegalPolicyComponent),
        data: { policy: 'contact' },
        title: 'Grievance Redressal — LendCraft',
      },
    ],
  },
  {
    path: 'auth',
    component: AuthLayout,
    loadChildren: () => import('./features/auth/auth.routes').then((m) => m.AUTH_ROUTES),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
