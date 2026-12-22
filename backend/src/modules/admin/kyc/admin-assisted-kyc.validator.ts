import { z } from 'zod';

export const digiLockerStartSchema = z.object({
  userFlow: z.enum(['signin', 'signup']).default('signin'),
});

export const panVerificationSchema = z.object({
  panNumber: z.string().trim().regex(/^[A-Za-z]{5}[0-9]{4}[A-Za-z]$/, 'Enter a valid PAN.'),
});

export const bankVerificationSchema = z.object({
  accountHolderName: z.string().trim().min(2).max(120),
  accountNumber: z.string().trim().regex(/^[0-9 ]{9,22}$/, 'Enter a valid bank account number.'),
  ifsc: z.string().trim().regex(/^[A-Za-z]{4}0[A-Za-z0-9]{6}$/, 'Enter a valid IFSC code.'),
});

export const manualPaymentSchema = z.object({
  paymentReference: z.string().trim().min(1).max(100),
});
