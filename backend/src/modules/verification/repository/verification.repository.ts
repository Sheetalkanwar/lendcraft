import { jsonDb } from '../../../config/json-db';
import { authRepository } from '../../auth/auth.repository';
import { paymentRepository } from '../../payment/repository/payment.repository';
import { adminAssistedKycRepository } from '../../admin/kyc/admin-assisted-kyc.repository';

export class VerificationRepository {
  // ─── KYC status from customer_kyc ───────────────────────────────────────────

  /**
   * Targeted Mongo lookup by userId — avoids full customer_kyc collection refresh.
   */
  async findKycByUserId(userId: string) {
    return jsonDb.findOneFromMongo('customer_kyc', { userId });
  }

  async upsertKyc(
    userId: string,
    data: {
      aadharVerified?: boolean;
      aadhar_number?: string;
      masked_aadhaar?: string;
      aadhaarReferenceId?: string;
      aadharRawData?: any;
      fullName?: string;
      dob?: string;
      gender?: string;
      address?: any;
      pan_verified?: boolean;
      panNumber?: string;
      masked_pan?: string;
      panVerificationReferenceId?: string;
      panProvider?: string;
      panRawData?: any;
      cibil_score?: number;
      experianRawData?: any;
      verificationMode?: string;
      kycCompleted?: boolean;
      kycCompletedAt?: Date;
      face_verified?: boolean;
      faceMatchScore?: number;
      faceRawData?: any;
      documentsUploaded?: boolean;
      documentsUploadedAt?: Date;
      aadhaarFrontImage?: string;
      aadhaarBackImage?: string;
      panCardImage?: string;
    },
  ) {
    const existing = await this.findKycByUserId(userId);
    if (existing) {
      return jsonDb.updateAwaited('customer_kyc', { id: existing.id }, data);
    }
    return jsonDb.insertAwaited('customer_kyc', { userId, ...data });
  }

  // ─── DigiLocker reports ──────────────────────────────────────────────────────

  async findDigilockerByProfileId(profileId: string) {
    return jsonDb.findLatestFromMongo('digilocker_reports', { profileId }, 'createdAt');
  }

  async findDigilockerByClientId(clientId: string) {
    return jsonDb.findOneFromMongo('digilocker_reports', { clientId });
  }

  async upsertDigilocker(
    profileId: string,
    data: {
      clientId?: string;
      name?: string;
      gender?: string;
      dob?: string;
      careOf?: string;
      yob?: string;
      zip?: string;
      masked_aadhaar?: string;
      fullAddress?: string;
      father_name?: string;
      profileImage?: string;
      xml_url?: string;
      rawData?: any;
    },
  ) {
    const existing = await this.findDigilockerByProfileId(profileId);
    if (existing) {
      return jsonDb.updateAwaited('digilocker_reports', { id: existing.id }, data);
    }
    return jsonDb.insertAwaited('digilocker_reports', { profileId, ...data });
  }

  // ─── User helpers ────────────────────────────────────────────────────────────

  /**
   * Use auth repository so serverless instances that hydrated before this
   * user was created still resolve the account from Supabase (same as login).
   */
  async findUserById(userId: string) {
    return authRepository.findById(userId);
  }

  findProfileById(userId: string) {
    return jsonDb.findOne('profiles', { id: userId });
  }

  // ─── KYC status summary ──────────────────────────────────────────────────────

  async getStatus(userId: string) {
    const [kyc, customer, user, paidTx, assistedKyc] = await Promise.all([
      jsonDb.findOneFromMongo('customer_kyc', { userId }),
      jsonDb.findOneFromMongo('customerVerification', { userId }),
      jsonDb.findOneFromMongo('users', { id: userId }),
      paymentRepository.findSuccessKycVerification(userId).catch(() => null),
      adminAssistedKycRepository.findByUserId(userId).catch(() => null),
    ]);

    const mobileVerified = true; // OTP login = mobile verified
    const aadhaarVerified = Boolean(kyc?.aadharVerified || customer?.aadhaarVerified || user?.aadhaarVerified);
    const panVerified = Boolean(kyc?.pan_verified || customer?.panVerified || user?.panVerified);
    const documentsUploaded = Boolean(
      kyc?.documentsUploaded ||
      customer?.documentsUploaded ||
      (kyc?.aadhaarFrontImage && kyc?.aadhaarBackImage && kyc?.panCardImage),
    );
    const faceVerified = Boolean(kyc?.face_verified);
    const bankVerified = Boolean(customer?.bankVerified || user?.bankVerified);
    const assistedPaid = ['PAID', 'PAID_MANUAL'].includes(String(assistedKyc?.payment?.status));
    const kycFeePaid = Boolean(
      paidTx ||
      assistedPaid ||
      kyc?.kycCompleted ||
      customer?.kycCompleted ||
      user?.kycCompleted ||
      user?.kyc_status === 'verified',
    );
    const kycFeePaidAt =
      paidTx?.paidAt ??
      paidTx?.updatedAt ??
      assistedKyc?.payment?.paidAt ??
      kyc?.kycCompletedAt ??
      null;

    // Auto-lock KYC only when Steps 1–5 (Aadhaar + PAN + ID Photos + Bank + Face Liveness) + ₹399 Fee are all done
    const allStepsVerified =
      aadhaarVerified &&
      panVerified &&
      documentsUploaded &&
      bankVerified &&
      faceVerified &&
      kycFeePaid;
    const isKycCompleted = Boolean(
      allStepsVerified ||
      kyc?.kycCompleted ||
      customer?.kycCompleted ||
      user?.kycCompleted ||
      user?.kyc_status === 'verified',
    );

    if (allStepsVerified && (!kyc?.kycCompleted || !customer?.kycCompleted || !user?.kycCompleted)) {
      const now = new Date();
      const nowIso = now.toISOString();
      void Promise.all([
        this.upsertKyc(userId, {
          kycCompleted: true,
          kycCompletedAt: kyc?.kycCompletedAt ? new Date(kyc.kycCompletedAt) : now,
        }),
        jsonDb.updateAwaited('users', { id: userId }, {
          aadhaarVerified: true,
          panVerified: true,
          bankVerified: true,
          kycCompleted: true,
          kyc_status: 'verified',
          kyc_verified_at: user?.kyc_verified_at ?? nowIso,
        }),
        jsonDb.updateAwaited('profiles', { id: userId }, {
          kyc_status: 'verified',
          kyc_verified_at: user?.kyc_verified_at ?? nowIso,
        }),
        jsonDb.updateAwaited('customerVerification', { userId }, {
          mobileVerified: true,
          aadhaarVerified: true,
          panVerified: true,
          bankVerified: true,
          kycCompleted: true,
          verificationStatus: 'COMPLETED',
        }),
      ]).catch(() => undefined);
    }

    const coreSteps = [mobileVerified, aadhaarVerified, panVerified, bankVerified].filter(
      Boolean,
    ).length;
    const totalSteps = 4;
    const overallProgress = Math.round((coreSteps / totalSteps) * 100);

    return {
      mobileVerified,
      aadhaarVerified,
      panVerified,
      documentsUploaded,
      faceVerified,
      bankVerified,
      kycFeePaid,
      kycFeePaidAt,
      overallProgress,
      completedSteps: coreSteps,
      totalSteps,
      verificationStatus:
        coreSteps === 0
          ? 'NOT_STARTED'
          : isKycCompleted
            ? 'COMPLETED'
            : 'IN_PROGRESS',
      kycCompleted: isKycCompleted,
      // Never return Aadhaar photo / Experian blobs on the status poll.
      kyc: kyc
        ? {
            fullName: kyc.fullName ?? null,
            dob: kyc.dob ?? null,
            gender: kyc.gender ?? null,
            panNumber: kyc.panNumber ?? kyc.masked_pan ?? null,
            aadharNumber: kyc.masked_aadhaar ?? kyc.aadhar_number ?? null,
            cibil_score: kyc.cibil_score ?? null,
            cibilScore: kyc.cibil_score ?? null,
            pan_verified: Boolean(kyc.pan_verified),
            panVerified: Boolean(kyc.pan_verified),
            aadharVerified: Boolean(kyc.aadharVerified),
            aadhaarVerified: Boolean(kyc.aadharVerified),
            documentsUploaded,
            documentsUploadedAt: kyc.documentsUploadedAt ?? null,
            bankVerified,
            faceVerified,
            faceLivenessScore: kyc.faceMatchScore ?? null,
            kycFeePaid,
            kycCompleted: isKycCompleted,
            kycCompletedAt: kyc.kycCompletedAt ?? kycFeePaidAt ?? null,
            maskedAadhaar: kyc.masked_aadhaar ?? kyc.aadhar_number ?? null,
            maskedPan: kyc.masked_pan ?? (kyc.panNumber ? this.maskPan(kyc.panNumber) : null),
          }
        : null,
      message: 'Status fetched',
    };
  }

  /** In-memory user lookup — no Mongo. */
  findUserByIdLocal(userId: string) {
    return jsonDb.findOne('users', { id: userId });
  }

  private maskPan(value: string): string {
    const pan = value.trim().toUpperCase();
    return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan) ? `${pan.slice(0, 2)}*******${pan.slice(-1)}` : '';
  }
}

export const verificationRepository = new VerificationRepository();
