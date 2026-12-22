import { z } from 'zod';

/**
 * Body of /verify and /kyc-fee/verify.
 *  - Cashfree: frontend sends only `orderId` (backend asks Cashfree for the status).
 *  - Razorpay (old orders): frontend sends all three razorpay* fields.
 */
export const verifyPaymentBodySchema = z
  .object({
    orderId: z.string().trim().min(1).optional(),
    razorpayOrderId: z.string().trim().min(1).optional(),
    razorpayPaymentId: z.string().trim().min(1).optional(),
    razorpaySignature: z.string().trim().min(1).optional(),
  })
  .refine(
    (body) =>
      Boolean(body.orderId) ||
      Boolean(body.razorpayOrderId && body.razorpayPaymentId && body.razorpaySignature),
    {
      message:
        'Send orderId (Cashfree) or razorpayOrderId, razorpayPaymentId and razorpaySignature (Razorpay).',
      path: ['orderId'],
    },
  );

export type VerifyPaymentBody = z.infer<typeof verifyPaymentBodySchema>;

export const verifyRazorpayPaymentBodySchema = z.object({
  razorpayOrderId: z.string().trim().min(1),
  razorpayPaymentId: z.string().trim().min(1),
  razorpaySignature: z.string().trim().min(1),
});

export type VerifyRazorpayPaymentBody = z.infer<typeof verifyRazorpayPaymentBodySchema>;



// import { z } from 'zod';

// export const verifyPaymentBodySchema = z.object({
//   razorpayOrderId: z.string().min(1),
//   razorpayPaymentId: z.string().min(1),
//   razorpaySignature: z.string().min(1),
// });

// export type VerifyPaymentBody = z.infer<typeof verifyPaymentBodySchema>;
