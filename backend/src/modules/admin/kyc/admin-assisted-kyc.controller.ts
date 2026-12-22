import { Request, Response } from 'express';
import type { AuthenticatedRequest } from '../../../common/middleware/authenticate';
import { BadRequestError } from '../../../common/errors/app-error';
import { sendSuccess } from '../../../common/utils/api-response';
import {
  verifyPaymentLinkWebhookSignature,
  verifySecureIdWebhookSignature,
} from './cashfree-kyc.service';
import { adminAssistedKycService } from './admin-assisted-kyc.service';

function requireAdminId(req: Request): string {
  const adminId = (req as AuthenticatedRequest).user?.sub;
  if (!adminId) throw new BadRequestError('Admin authentication is required.');
  return adminId;
}

function userIdParam(req: Request): string {
  const value = req.params.userId;
  return Array.isArray(value) ? String(value[0] ?? '') : String(value ?? '');
}

export class AdminAssistedKycController {
  searchCustomers = async (req: Request, res: Response) => {
    const query = String(req.query.q ?? '');
    return sendSuccess(res, await adminAssistedKycService.searchCustomers(query), 'Customers fetched');
  };

  get = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.get(userIdParam(req), requireAdminId(req)),
      'KYC fetched',
    );
  };

  startDigiLocker = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.startDigiLocker(
        userIdParam(req),
        requireAdminId(req),
        req.body.userFlow,
      ),
      'DigiLocker link created',
    );
  };

  refreshDigiLocker = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.refreshDigiLocker(userIdParam(req), requireAdminId(req)),
      'Aadhaar status refreshed',
    );
  };

  verifyPan = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.verifyCustomerPan(
        userIdParam(req),
        requireAdminId(req),
        req.body.panNumber,
      ),
      'PAN verification completed',
    );
  };

  verifyBank = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.verifyCustomerBank(
        userIdParam(req),
        requireAdminId(req),
        req.body,
      ),
      'Bank verification completed',
    );
  };

  createPaymentLink = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.createPaymentLink(userIdParam(req), requireAdminId(req)),
      'Payment link created',
    );
  };

  refreshPaymentLink = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.refreshPaymentLink(userIdParam(req), requireAdminId(req)),
      'Payment status refreshed',
    );
  };

  manualPayment = async (req: Request, res: Response) => {
    const reference = String(req.body.paymentReference ?? '');
    return sendSuccess(
      res,
      await adminAssistedKycService.recordManualPayment(
        userIdParam(req),
        requireAdminId(req),
        reference,
        req.file as Express.Multer.File,
      ),
      'Manual payment recorded',
    );
  };

  paymentProof = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.getPaymentProof(userIdParam(req), requireAdminId(req)),
      'Payment proof link created',
    );
  };

  complete = async (req: Request, res: Response) => {
    return sendSuccess(
      res,
      await adminAssistedKycService.complete(userIdParam(req), requireAdminId(req)),
      'KYC completed',
    );
  };

  paymentWebhook = async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const timestamp = String(req.headers['x-webhook-timestamp'] ?? '');
    const signature = String(req.headers['x-webhook-signature'] ?? '');
    if (
      !rawBody ||
      !verifyPaymentLinkWebhookSignature(rawBody, timestamp, signature)
    ) {
      res.status(401).json({ success: false, message: 'Invalid Cashfree webhook signature.' });
      return;
    }
    await adminAssistedKycService.handlePaymentWebhook(req.body);
    res.json({ success: true });
  };

  digiLockerWebhook = async (req: Request, res: Response) => {
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const timestamp = String(req.headers['x-webhook-timestamp'] ?? '');
    const signature = String(req.headers['x-webhook-signature'] ?? '');
    if (!rawBody || !verifySecureIdWebhookSignature(rawBody, timestamp, signature)) {
      res.status(401).json({ success: false, message: 'Invalid Cashfree webhook signature.' });
      return;
    }
    if (!req.body || typeof req.body !== 'object') {
      throw new BadRequestError('Invalid DigiLocker webhook payload.');
    }
    await adminAssistedKycService.handleDigiLockerWebhook(req.body);
    res.json({ success: true });
  };
}

export const adminAssistedKycController = new AdminAssistedKycController();
