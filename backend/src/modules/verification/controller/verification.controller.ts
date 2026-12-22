import { Request, Response } from 'express';
import { sendSuccess } from '../../../common/utils/api-response';
import type { AuthenticatedRequest } from '../../../common/middleware/authenticate';
import { verificationService } from '../service/verification.service';

function requireUserId(req: AuthenticatedRequest): string {
  return req.user!.sub;
}

export class VerificationController {
  getStatus = async (req: Request, res: Response) => {
    const data = await verificationService.getStatus(requireUserId(req as AuthenticatedRequest));
    return sendSuccess(res, data, 'Verification status fetched');
  };

  getMobileStatus = async (req: Request, res: Response) => {
    const data = await verificationService.getMobileStatus(
      requireUserId(req as AuthenticatedRequest),
    );
    return sendSuccess(res, data, 'Mobile verification status fetched');
  };

  // Mobile OTP — registration/login OTP is handled by /auth. No fake success here.
  sendMobileOtp = async (_req: Request, res: Response) => {
    res.status(400).json({
      success: false,
      message: 'Use POST /api/v1/auth/send-otp for mobile OTP. Fake mobile KYC OTP is disabled.',
      code: 'MOBILE_OTP_USE_AUTH',
    });
  };

  verifyMobileOtp = async (_req: Request, res: Response) => {
    res.status(400).json({
      success: false,
      message: 'Use POST /api/v1/auth/verify-otp for mobile OTP. Fake mobile KYC OTP is disabled.',
      code: 'MOBILE_OTP_USE_AUTH',
    });
  };

  // Aadhaar status
  getAadhaarStatus = async (req: Request, res: Response) => {
    const data = await verificationService.getAadhaarStatus(
      requireUserId(req as AuthenticatedRequest),
    );
    return sendSuccess(res, data, 'Aadhaar verification status fetched');
  };

  // DigiLocker: Generate token → returns redirect URL
  digilockerGenerate = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const body = (req.body ?? {}) as {
      aadhaar_number?: string;
      frontendOrigin?: string;
      frontend_origin?: string;
      userFlow?: 'signin' | 'signup';
      user_flow?: 'signin' | 'signup';
      source?: string;
    };
    const cleanAadhaar = body.aadhaar_number ? body.aadhaar_number.replace(/\s/g, '') : '';
    const frontendOrigin =
      (typeof body.frontendOrigin === 'string' && body.frontendOrigin) ||
      (typeof body.frontend_origin === 'string' && body.frontend_origin) ||
      undefined;
    const rawFlow = body.userFlow ?? body.user_flow;
    const userFlow = rawFlow === 'signup' ? 'signup' : 'signin';
    const source = body.source === 'app' ? 'app' : undefined;
    const data = await verificationService.digilockerGenerate(userId, cleanAadhaar, {
      frontendOrigin,
      userFlow,
      source,
    });
    return sendSuccess(res, data, data.message);
  };

  // DigiLocker: Fetch details after user completes flow
  digilockerFetch = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const { client_id } = req.body as { client_id: string };
    if (!client_id) {
      res.status(400).json({ success: false, message: 'client_id is required' });
      return;
    }
    const data = await verificationService.digilockerFetch(userId, client_id);
    return sendSuccess(res, data, data.message);
  };

  // Legacy Aadhaar OTP stubs — DigiLocker only; never fake-verify.
  sendAadhaarOtp = async (_req: Request, res: Response) => {
    res.status(400).json({
      success: false,
      message: 'Use DigiLocker: POST /aadhaar/digilocker/generate',
      code: 'USE_DIGILOCKER',
    });
  };

  verifyAadhaar = async (_req: Request, res: Response) => {
    res.status(400).json({
      success: false,
      message: 'Use DigiLocker: POST /aadhaar/digilocker/fetch',
      code: 'USE_DIGILOCKER',
    });
  };

  verifyPanAndCredit = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);

    if (!req.body.pan) {
      throw new Error('PAN number is required');
    }

    const data = await verificationService.verifyPanAndCreditScore(userId, req.body);
    return sendSuccess(res, data, data.message);
  };

  completeKyc = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const data = await verificationService.completeKyc(userId);
    return sendSuccess(res, data, data.message);
  };

  getDocuments = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const data = await verificationService.getDocumentPhotos(userId);
    return sendSuccess(res, data, 'Document photos fetched');
  };

  uploadDocuments = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const body = (req.body ?? {}) as {
      aadhaarFrontImage?: string;
      aadhaarBackImage?: string;
      panCardImage?: string;
    };
    const data = await verificationService.uploadDocumentPhotos(userId, body);
    return sendSuccess(res, data, data.message);
  };

  faceLiveness = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const body = (req.body ?? {}) as { capturedImage?: string; image?: string };
    const capturedImage = body.capturedImage || body.image;

    if (!capturedImage) {
      res.status(400).json({ success: false, message: 'capturedImage is required' });
      return;
    }

    const data = await verificationService.verifyFaceLiveness(userId, capturedImage);
    return sendSuccess(res, data, data.message);
  };

  faceMatch = async (req: Request, res: Response) => {
    const userId = requireUserId(req as AuthenticatedRequest);
    const { capturedImage } = req.body as { capturedImage: string };
    
    if (!capturedImage) {
      res.status(400).json({ success: false, message: 'capturedImage is required' });
      return;
    }
    
    const data = await verificationService.verifyFaceMatch(userId, capturedImage);
    return sendSuccess(res, data, data.message);
  };
}

export const verificationController = new VerificationController();
