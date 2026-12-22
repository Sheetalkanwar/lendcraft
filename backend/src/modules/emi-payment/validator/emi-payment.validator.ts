import { z } from 'zod';

export const createEmiPaymentOrderSchema = z.object({
  emiId: z.string().uuid(),
});

export const verifyEmiPaymentBodySchema = z.object({
  emiId: z.string().uuid(),
  orderId: z.string().trim().min(1).optional(),
  razorpayOrderId: z.string().trim().min(1).optional(),
  razorpayPaymentId: z.string().trim().min(1).optional(),
  razorpaySignature: z.string().trim().min(1).optional(),
}).refine(
  (body) =>
    Boolean(body.orderId) ||
    Boolean(body.razorpayOrderId && body.razorpayPaymentId && body.razorpaySignature),
  { message: 'Send orderId (Cashfree) or the Razorpay payment details.', path: ['orderId'] },
);

export const devBypassEmiPaymentSchema = z.object({
  razorpayOrderId: z.string().min(1),
});
