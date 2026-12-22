import crypto from 'node:crypto';
import sharp from 'sharp';
import { BadRequestError, ConflictError, NotFoundError } from '../../../common/errors/app-error';
import { env } from '../../../config/env';
import { getMongoDb } from '../../../config/mongo';
import { getSupabase } from '../../../config/supabase';
import { KYC_FEE_AMOUNT_INR } from '../../payment/kyc-fee.constants';
import { createCashfreeOrder, verifyCashfreeOrderPaid } from '../../payment/service/cashfree.service';
import { paymentRepository } from '../../payment/repository/payment.repository';
import { AuthkeySmsProvider } from '../../notifications/providers/authkey-sms.provider';
import { authkeySmsService } from '../../../common/services/authkey-sms.service';
import { authRepository } from '../../auth/auth.repository';
import { generateOtp } from '../../../common/utils/otp';
import { hashPassword } from '../../../common/utils/password';
import { hashAccountNumber, maskAccountNumber } from '../../../common/utils/bank';
import {
  createDigiLockerSession,
  createKycPaymentLink,
  fetchDigiLockerAadhaar,
  fetchDigiLockerStatus,
  fetchKycPaymentLink,
  verifyBankAccount,
  verifyPan,
} from './cashfree-kyc.service';
import { adminAssistedKycRepository as repository } from './admin-assisted-kyc.repository';

const PRIVATE_PROOF_BUCKET = 'kyc-payment-proofs';
const PROOF_MAX_BYTES = 5 * 1024 * 1024;

function fingerprint(label: string, value: string): string {
  return crypto
    .createHmac('sha256', process.env.JWT_ACCESS_SECRET ?? '')
    .update(`${label}:${value}`)
    .digest('hex');
}

function maskAadhaar(value: unknown): string {
  const raw = String(value ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  const lastFour = digits.length >= 4 ? digits.slice(-4) : raw.match(/\d{4}$/)?.[0];
  if (!lastFour) {
    throw new BadRequestError('Cashfree did not return a masked Aadhaar identifier.');
  }
  return `XXXX-XXXX-${lastFour}`;
}

function formatAadhaarAddress(raw: unknown): string {
  if (!raw) return '';
  if (typeof raw === 'string') return raw.trim();
  if (typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    return [
      obj.house ?? obj.addressLine1,
      obj.street ?? obj.addressLine2,
      obj.landmark,
      obj.loc,
      obj.vtc ?? obj.city,
      obj.subdist,
      obj.dist,
      obj.state,
      obj.country,
      obj.pincode ?? obj.zip,
    ]
      .map((part) => String(part ?? '').trim())
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function safeFailureReason(error: unknown): string {
  if (error instanceof BadRequestError || error instanceof ConflictError) {
    return error.message;
  }
  return 'The verification could not be completed. Please retry.';
}

function phoneDigits(value: unknown): string {
  return String(value ?? '').replace(/\D/g, '').slice(-10);
}

function isDuplicateKeyError(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && 'code' in error && error.code === 11000);
}

export class AdminAssistedKycService {
  private async getCustomer(userId: string) {
    const db = await getMongoDb();
    const user = await db.collection('users').findOne({ id: userId });
    const profile = await db.collection('profiles').findOne({ id: userId });
    if (
      !user ||
      user.roleId ||
      user.role_id ||
      !['customer', 'authenticated', 'user'].includes(
        String(user.role ?? 'customer').toLowerCase(),
      )
    ) {
      throw new NotFoundError('Existing customer not found.');
    }
    return {
      user,
      profile,
      name: String(profile?.fullName ?? user.fullName ?? '').trim(),
      mobile: phoneDigits(user.phone ?? user.mobile ?? profile?.mobile_number),
      email: String(user.email ?? profile?.email ?? '').trim(),
    };
  }

  private async audited<T>(
    adminId: string,
    userId: string,
    step: string,
    operation: () => Promise<T>,
    referenceId?: () => string | null | undefined,
  ): Promise<T> {
    try {
      const result = await operation();
      await repository.audit({
        adminId,
        userId,
        step,
        outcome: 'success',
        referenceId: referenceId?.() ?? null,
      });
      return result;
    } catch (error) {
      await repository.audit({
        adminId,
        userId,
        step,
        outcome: 'failure',
        referenceId: referenceId?.() ?? null,
        reason: safeFailureReason(error),
      });
      throw error;
    }
  }

  async sendNewCustomerOtp(
    adminId: string,
    input: { fullName: string; mobile: string; email?: string },
  ) {
    const mobile = phoneDigits(input.mobile);
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      throw new BadRequestError('Enter a valid 10-digit Indian mobile number.');
    }
    const existingMobile = await authRepository.findByMobile(mobile);
    if (existingMobile) {
      throw new ConflictError(
        'An account with this mobile number already exists. Please use Existing User.',
      );
    }
    const cleanEmail = String(input.email ?? '').trim().toLowerCase();
    if (cleanEmail) {
      const existingEmail = await authRepository.findByEmail(cleanEmail);
      if (existingEmail) {
        throw new ConflictError(
          'An account with this email already exists. Please use Existing User.',
        );
      }
    }

    const otp = generateOtp(6);
    const expiresAt = Date.now() + 10 * 60_000;
    const payloadStr = Buffer.from(
      JSON.stringify({ mobile, otpHash: fingerprint('new-kyc-otp', `${mobile}:${otp}`), expiresAt }),
      'utf8',
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', env.JWT_ACCESS_SECRET)
      .update(payloadStr)
      .digest('base64url');
    const challengeToken = `${payloadStr}.${sig}`;

    if (!authkeySmsService.isConfigured()) {
      throw new BadRequestError('OTP SMS gateway is not configured on the server.');
    }
    await authkeySmsService.sendOtpSms(mobile, otp);

    await repository.audit({
      adminId,
      userId: `pending:${mobile}`,
      step: 'new_customer_otp_send',
      outcome: 'success',
    });

    return {
      challengeToken,
      mobile,
      expiresInSeconds: 600,
    };
  }

  async verifyNewCustomerOtp(
    adminId: string,
    input: {
      challengeToken: string;
      otp: string;
      fullName: string;
      mobile: string;
      email?: string;
    },
  ) {
    const mobile = phoneDigits(input.mobile);
    const [payloadStr, sig] = String(input.challengeToken ?? '').split('.');
    if (!payloadStr || !sig) {
      throw new BadRequestError('OTP session is invalid or expired. Please request a new OTP.');
    }
    const expectedSig = crypto
      .createHmac('sha256', env.JWT_ACCESS_SECRET)
      .update(payloadStr)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      throw new BadRequestError('OTP session is invalid. Please request a new OTP.');
    }
    let parsed: { mobile: string; otpHash: string; expiresAt: number };
    try {
      parsed = JSON.parse(Buffer.from(payloadStr, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestError('OTP session is invalid. Please request a new OTP.');
    }
    if (parsed.mobile !== mobile || Date.now() > Number(parsed.expiresAt ?? 0)) {
      throw new BadRequestError('OTP has expired. Please request a new OTP.');
    }
    const givenHash = fingerprint('new-kyc-otp', `${mobile}:${input.otp.trim()}`);
    const givenBuf = Buffer.from(givenHash);
    const actualBuf = Buffer.from(String(parsed.otpHash ?? ''));
    if (givenBuf.length !== actualBuf.length || !crypto.timingSafeEqual(givenBuf, actualBuf)) {
      throw new BadRequestError('Invalid OTP. Please check the 6-digit code and try again.');
    }

    const existingMobile = await authRepository.findByMobile(mobile);
    if (existingMobile) {
      throw new ConflictError(
        'An account with this mobile number already exists. Please use Existing User.',
      );
    }
    const cleanEmail = String(input.email ?? '').trim().toLowerCase();
    if (cleanEmail) {
      const existingEmail = await authRepository.findByEmail(cleanEmail);
      if (existingEmail) {
        throw new ConflictError(
          'An account with this email already exists. Please use Existing User.',
        );
      }
    }

    const passwordHash = await hashPassword(crypto.randomBytes(16).toString('hex'));
    const created = await authRepository.createUser({
      fullName: input.fullName.trim(),
      email: cleanEmail || `${mobile}@lendcraft.demo`,
      mobile,
      password: passwordHash,
      status: 'ACTIVE',
      mobileVerified: true,
    });

    await repository.audit({
      adminId,
      userId: String(created.id),
      step: 'new_customer_signup',
      outcome: 'success',
    });

    return {
      id: String(created.id),
      name: input.fullName.trim(),
      mobile,
      kycStatus: 'Pending',
    };
  }

  async searchCustomers(query: string) {
    const search = query.trim().toLowerCase();
    if (search.length < 2) throw new BadRequestError('Enter at least 2 characters to search.');
    const db = await getMongoDb();
    const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const expression = new RegExp(escaped, 'i');
    const digits = search.replace(/\D/g, '');
    const mobileExpression = digits.length >= 2 ? new RegExp(digits) : null;
    const [directUsers, profiles] = await Promise.all([
      db
        .collection('users')
        .find({
          $or: [
            { phone: expression },
            { mobile: expression },
            ...(mobileExpression ? [{ phone: mobileExpression }, { mobile: mobileExpression }] : []),
            { fullName: expression },
          ],
        })
        .limit(50)
        .toArray(),
      db
        .collection('profiles')
        .find({
          $or: [
            { fullName: expression },
            { mobile_number: expression },
            ...(mobileExpression ? [{ mobile_number: mobileExpression }] : []),
          ],
        })
        .limit(50)
        .toArray(),
    ]);
    const profileUsers =
      profiles.length > 0
        ? await db
            .collection('users')
            .find({ id: { $in: profiles.map((profile: any) => profile.id) } })
            .toArray()
        : [];
    const users = Array.from(
      new Map(
        [...directUsers, ...profileUsers].map((user: any) => [String(user.id), user]),
      ).values(),
    );
    const profileById = new Map(profiles.map((profile: any) => [String(profile.id), profile]));
    const matches = users
      .filter(
        (user: any) =>
          !user.roleId &&
          !user.role_id &&
          ['customer', 'authenticated', 'user'].includes(
            String(user.role ?? 'customer').toLowerCase(),
          ),
      )
      .map((user: any) => {
        const profile: any = profileById.get(String(user.id));
        return {
          id: String(user.id),
          name: String(profile?.fullName ?? user.fullName ?? ''),
          mobile: String(profile?.mobile_number ?? user.phone ?? user.mobile ?? ''),
          kycStatus: String(profile?.kyc_status ?? 'Pending'),
        };
      })
      .filter((user: any) => {
        const name = user.name.toLowerCase();
        const mobile = user.mobile.replace(/\D/g, '');
        return name.includes(search) || (digits.length >= 2 && mobile.includes(digits));
      })
      .slice(0, 20);
    return matches;
  }

  async get(userId: string, adminId: string) {
    return this.audited(adminId, userId, 'kyc_sensitive_data_view', async () => {
      const customer = await this.getCustomer(userId);
      let record = await repository.findByUserId(userId);
      const db = await getMongoDb();

      const profileLookupIds = Array.from(
        new Set([userId, customer.profile?.id].filter(Boolean).map(String)),
      );
      const [
        paidTransaction,
        customerKyc,
        customerVerif,
        digilockerReport,
        digilockerLegacy,
        panVerifs,
        bankVerifs,
        userProfileDoc,
        userAddresses,
      ] = await Promise.all([
        paymentRepository.findSuccessKycVerification(userId),
        db.collection('customer_kyc').findOne({ userId }),
        db.collection('customerVerification').findOne({ userId }),
        db
          .collection('digilocker_reports')
          .find({ $or: [{ profileId: { $in: profileLookupIds } }, { userId }] })
          .sort({ updatedAt: -1, createdAt: -1 })
          .limit(1)
          .toArray(),
        db
          .collection('digilocker_verifications')
          .find({ $or: [{ profileId: { $in: profileLookupIds } }, { userId }] })
          .sort({ updatedAt: -1, createdAt: -1 })
          .limit(1)
          .toArray(),
        db
          .collection('panVerification')
          .find({ userId, status: 'VERIFIED' })
          .sort({ verifiedAt: -1, createdAt: -1 })
          .limit(1)
          .toArray(),
        db
          .collection('bankVerification')
          .find({ userId, status: 'VERIFIED' })
          .sort({ verifiedAt: -1, createdAt: -1 })
          .limit(1)
          .toArray(),
        db.collection('profiles').findOne({ $or: [{ id: userId }, { userId }] }),
        db
          .collection('addresses')
          .find({ userId })
          .sort({ isDefault: -1, updatedAt: -1, createdAt: -1 })
          .limit(1)
          .toArray(),
      ]);

      const dl = digilockerReport[0] ?? digilockerLegacy[0] ?? null;
      const aadhaarXml =
        dl?.rawData?.aadhaar_xml_data ??
        customerKyc?.aadharRawData?.aadhaar_xml_data ??
        null;
      const aadhaarRaw =
        dl?.rawData?.raw ??
        customerKyc?.aadharRawData?.raw ??
        customerKyc?.aadharRawData ??
        null;
      const profileDoc = customer.profile ?? userProfileDoc ?? null;
      const defaultAddressDoc = userAddresses[0] ?? null;
      const panVerif = panVerifs[0] ?? null;
      const bankVerif = bankVerifs[0] ?? null;

      const patch: Record<string, unknown> = {};

      // Hydrate payment from self-service transactions
      if (paidTransaction && record?.payment?.status !== 'PAID') {
        patch.payment = {
          ...(record?.payment ?? {}),
          status: 'PAID',
          source: 'existing-cashfree-payment',
          paymentReference:
            paidTransaction.razorpayPaymentId ?? paidTransaction.razorpayOrderId ?? null,
          paidAt: paidTransaction.paidAt ?? paidTransaction.updatedAt ?? new Date().toISOString(),
        };
      }

      // Hydrate Aadhaar from self-service DigiLocker / customer_kyc / flags
      const selfAadhaarVerified = Boolean(
        customer.user.aadhaarVerified ||
          customerVerif?.aadhaarVerified ||
          customerKyc?.aadharVerified ||
          dl?.masked_aadhaar ||
          aadhaarXml?.masked_aadhaar,
      );
      const needsAadhaarDetails =
        !record?.aadhaar?.fullName ||
        !record?.aadhaar?.dob ||
        !record?.aadhaar?.address ||
        !record?.aadhaar?.profileImage;
      if (selfAadhaarVerified && (record?.aadhaar?.status !== 'VERIFIED' || needsAadhaarDetails)) {
        const maskedRaw = String(
          dl?.masked_aadhaar ??
            aadhaarXml?.masked_aadhaar ??
            customerKyc?.masked_aadhaar ??
            customerKyc?.aadhar_number ??
            customerKyc?.aadhaar_number ??
            record?.aadhaar?.maskedAadhaar ??
            '',
        ).trim();
        const digits = maskedRaw.replace(/\D/g, '');
        const lastFour = digits.length >= 4 ? digits.slice(-4) : maskedRaw.match(/\d{4}$/)?.[0];
        let hydratedFullName = String(
          dl?.name ??
            aadhaarXml?.full_name ??
            aadhaarRaw?.name ??
            aadhaarRaw?.full_name ??
            customerKyc?.fullName ??
            profileDoc?.fullName ??
            record?.aadhaar?.fullName ??
            customer.name ??
            '',
        ).trim();
        let hydratedDob = String(
          dl?.dob ??
            aadhaarXml?.dob ??
            aadhaarRaw?.dob ??
            customerKyc?.dob ??
            profileDoc?.dob ??
            profileDoc?.date_of_birth ??
            record?.aadhaar?.dob ??
            '',
        ).trim();
        let hydratedGender = String(
          dl?.gender ??
            aadhaarXml?.gender ??
            aadhaarRaw?.gender ??
            customerKyc?.gender ??
            profileDoc?.gender ??
            record?.aadhaar?.gender ??
            '',
        ).trim();
        let hydratedCareOf = String(
          dl?.careOf ??
            dl?.father_name ??
            aadhaarXml?.care_of ??
            aadhaarXml?.father_name ??
            aadhaarRaw?.care_of ??
            aadhaarRaw?.father_name ??
            record?.aadhaar?.careOf ??
            '',
        ).trim();
        let hydratedAddress =
          formatAadhaarAddress(
            dl?.fullAddress ??
              aadhaarXml?.full_address ??
              aadhaarXml?.address ??
              aadhaarRaw?.split_address ??
              aadhaarRaw?.address ??
              customerKyc?.address ??
              profileDoc?.address ??
              defaultAddressDoc,
          ) ||
          String(record?.aadhaar?.address ?? '').trim();
        let hydratedPhoto = String(
          dl?.profileImage ??
            aadhaarXml?.profile_image ??
            aadhaarRaw?.photo_link ??
            aadhaarRaw?.profile_image ??
            aadhaarRaw?.img ??
            record?.aadhaar?.profileImage ??
            '',
        ).trim();
        let hydratedXmlUrl = String(
          dl?.xml_url ??
            dl?.rawData?.xml_url ??
            customerKyc?.aadharRawData?.xml_url ??
            aadhaarRaw?.xml_file ??
            record?.aadhaar?.xmlUrl ??
            '',
        ).trim();

        const verifId = String(
          dl?.clientId ??
            customerKyc?.aadhaarVerificationId ??
            record?.aadhaar?.verificationId ??
            '',
        ).trim();
        const refId = String(
          customerKyc?.aadhaarReferenceId ??
            customerKyc?.aadharRawData?.reference_id ??
            record?.aadhaar?.referenceId ??
            '',
        ).trim();

        // Fallback 1: Supabase tables if MongoDB lacked DOB/gender/address/photo
        if (!hydratedDob || !hydratedGender || !hydratedAddress || !hydratedPhoto) {
          try {
            const supabase = getSupabase();
            if (supabase) {
              const [sbKyc, sbDl, sbProfile, sbAddr] = await Promise.all([
                supabase.from('customer_kyc').select('*').eq('user_id', userId).maybeSingle(),
                supabase
                  .from('digilocker_reports')
                  .select('*')
                  .in('profile_id', profileLookupIds)
                  .order('created_at', { ascending: false })
                  .limit(1)
                  .maybeSingle(),
                supabase.from('profiles').select('*').eq('id', userId).maybeSingle(),
                supabase
                  .from('addresses')
                  .select('*')
                  .eq('user_id', userId)
                  .order('is_default', { ascending: false })
                  .limit(1)
                  .maybeSingle(),
              ]);
              const kRow: any = sbKyc?.data;
              const dRow: any = sbDl?.data;
              const pRow: any = sbProfile?.data;
              const aRow: any = sbAddr?.data;
              hydratedFullName ||= String(dRow?.name ?? kRow?.full_name ?? pRow?.full_name ?? '').trim();
              hydratedDob ||= String(dRow?.dob ?? kRow?.dob ?? pRow?.dob ?? pRow?.date_of_birth ?? '').trim();
              hydratedGender ||= String(dRow?.gender ?? kRow?.gender ?? pRow?.gender ?? '').trim();
              hydratedCareOf ||= String(dRow?.care_of ?? dRow?.father_name ?? '').trim();
              hydratedAddress ||= formatAadhaarAddress(
                dRow?.full_address ?? kRow?.address ?? aRow,
              );
              hydratedPhoto ||= String(dRow?.profile_image ?? '').trim();
              hydratedXmlUrl ||= String(dRow?.xml_url ?? '').trim();
            }
          } catch {
            // Ignore Supabase fallback failures
          }
        }

        // Fallback 2: Fetch directly from Cashfree DigiLocker if verificationId or referenceId is present
        if ((!hydratedDob || !hydratedGender || !hydratedAddress || !hydratedPhoto) && (verifId || refId)) {
          try {
            const docResp: any = await fetchDigiLockerAadhaar(verifId || undefined, refId || undefined);
            const doc = docResp?.data ?? docResp?.document ?? docResp ?? {};
            hydratedFullName ||= String(doc?.name ?? doc?.full_name ?? '').trim();
            hydratedDob ||= String(doc?.dob ?? '').trim();
            hydratedGender ||= String(doc?.gender ?? '').trim();
            hydratedCareOf ||= String(doc?.care_of ?? doc?.father_name ?? '').trim();
            hydratedAddress ||= formatAadhaarAddress(doc?.split_address ?? doc?.address);
            hydratedPhoto ||= String(doc?.photo_link ?? doc?.profile_image ?? doc?.img ?? '').trim();
            hydratedXmlUrl ||= String(doc?.xml_file ?? '').trim();
          } catch {
            // Ignore Cashfree fetch failures during passive read
          }
        }
        patch.aadhaar = {
          ...(record?.aadhaar ?? {}),
          status: 'VERIFIED',
          maskedAadhaar: lastFour ? `XXXX-XXXX-${lastFour}` : maskedRaw || 'Verified',
          fullName: hydratedFullName,
          dob: hydratedDob,
          gender: hydratedGender,
          careOf: hydratedCareOf,
          address: hydratedAddress,
          profileImage: hydratedPhoto,
          xmlUrl: hydratedXmlUrl,
          referenceId:
            String(
              customerKyc?.aadhaarReferenceId ??
                customerKyc?.aadharRawData?.reference_id ??
                dl?.clientId ??
                record?.aadhaar?.referenceId ??
                '',
            ).trim() || null,
          consentedAt:
            record?.aadhaar?.consentedAt ??
            dl?.updatedAt ??
            customerKyc?.updatedAt ??
            new Date().toISOString(),
        };
      }

      // Hydrate PAN from self-service panVerification / customer_kyc / flags
      const selfPanVerified = Boolean(
        customer.user.panVerified ||
          customerVerif?.panVerified ||
          customerKyc?.pan_verified ||
          panVerif,
      );
      if (selfPanVerified && record?.pan?.status !== 'VERIFIED') {
        const rawPan = String(
          panVerif?.panNumberMasked ??
            customerKyc?.masked_pan ??
            customerKyc?.panNumber ??
            customerKyc?.pan_number ??
            '',
        ).trim();
        const maskedPan =
          rawPan.length === 10 && !rawPan.includes('*')
            ? `${rawPan.slice(0, 2)}*******${rawPan.slice(-1)}`
            : rawPan || 'Verified';
        patch.pan = {
          ...(record?.pan ?? {}),
          status: 'VERIFIED',
          valid: true,
          registeredName: String(
            panVerif?.fullName ?? customerKyc?.fullName ?? customer.name ?? '',
          ).trim(),
          nameMatchResult: 'VERIFIED',
          nameMatchScore: null,
          maskedPan,
          referenceId: String(customerKyc?.panVerificationReferenceId ?? panVerif?.id ?? '').trim() || null,
        };
      }

      // Hydrate Bank from self-service bankVerification / customer_kyc / flags
      const selfBankVerified = Boolean(
        customer.user.bankVerified ||
          customerVerif?.bankVerified ||
          customerKyc?.bankVerified ||
          bankVerif,
      );
      if (selfBankVerified && record?.bank?.status !== 'VERIFIED') {
        patch.bank = {
          ...(record?.bank ?? {}),
          status: 'VERIFIED',
          accountStatus: 'VALID',
          accountHolderName: String(bankVerif?.accountHolderName ?? customer.name ?? '').trim(),
          bankRegisteredName: String(bankVerif?.accountHolderName ?? customer.name ?? '').trim(),
          bankName: String(bankVerif?.bankName ?? '').trim(),
          accountMasked: String(bankVerif?.accountNumberMasked ?? 'Verified').trim(),
          ifsc: String(bankVerif?.ifscCode ?? '').trim(),
          nameMatchResult: 'VERIFIED',
          nameMatchScore: null,
          referenceId: String(bankVerif?.providerReferenceId ?? bankVerif?.id ?? '').trim() || null,
        };
      }

      // Hydrate overall verified status if customer already completed KYC on website
      const profileKycStatus = String(customer.profile?.kyc_status ?? '').toLowerCase();
      const selfCompleted =
        ['verified', 'approved'].includes(profileKycStatus) ||
        Boolean(customerKyc?.kycCompleted) ||
        String(customerVerif?.verificationStatus ?? '').toUpperCase() === 'COMPLETED';
      if (selfCompleted && record?.status !== 'verified') {
        patch.status = 'verified';
        patch.verifiedAt =
          record?.verifiedAt ?? customerKyc?.kycCompletedAt ?? customer.profile?.kyc_verified_at ?? new Date().toISOString();
      }

      if (Object.keys(patch).length > 0) {
        record = await repository.save(userId, patch);
      }

      // Collect submitted documents / media references from self-service & admin KYC
      const documents: Array<{ label: string; url: string; kind: string }> = [];
      const aadhaarData = record?.aadhaar ?? null;
      if (aadhaarData?.profileImage) {
        const img = String(aadhaarData.profileImage);
        documents.push({
          label: 'Aadhaar Photo',
          url: img.startsWith('data:') || img.startsWith('http') ? img : `data:image/jpeg;base64,${img}`,
          kind: 'image',
        });
      }
      if (aadhaarData?.xmlUrl) {
        documents.push({ label: 'DigiLocker Aadhaar XML', url: String(aadhaarData.xmlUrl), kind: 'link' });
      }
      const docFields: Array<[string, unknown]> = [
        ['Aadhaar Front', customerKyc?.aadhaar_front_url ?? customerKyc?.aadharFrontUrl],
        ['Aadhaar Back', customerKyc?.aadhaar_back_url ?? customerKyc?.aadharBackUrl],
        ['PAN Card', customerKyc?.pan_card_url ?? customerKyc?.panCardUrl],
        ['Selfie', customerKyc?.selfie_url ?? customerKyc?.selfieUrl],
        ['Bank Proof', customerKyc?.bank_proof_url ?? customerKyc?.bankProofUrl],
      ];
      for (const [label, value] of docFields) {
        if (typeof value === 'string' && value.trim()) {
          documents.push({ label, url: value.trim(), kind: 'image' });
        }
      }

      return {
        user: {
          id: userId,
          name: customer.name,
          mobile: customer.mobile,
          email: customer.email,
          kycStatus: String(
            customer.profile?.kyc_status ??
              (record?.status === 'verified' ? 'verified' : 'Pending'),
          ),
        },
        kyc: record
          ? {
              status: record.status ?? 'in_progress',
              aadhaar: record.aadhaar ?? null,
              pan: record.pan ?? null,
              bank: record.bank ?? null,
              payment: record.payment ?? null,
              verifiedBy: record.verifiedBy ?? null,
              verifiedAt: record.verifiedAt ?? null,
              documents,
            }
          : {
              status: 'in_progress',
              aadhaar: null,
              pan: null,
              bank: null,
              payment: null,
              documents,
            },
        feeAmount: KYC_FEE_AMOUNT_INR,
      };
    });
  }

  async startDigiLocker(
    userId: string,
    adminId: string,
    userFlow: 'signin' | 'signup',
  ) {
    const customer = await this.getCustomer(userId);
    const current = await repository.findByUserId(userId);
    if (current?.aadhaar?.status === 'VERIFIED') {
      throw new ConflictError('Aadhaar verification is already complete.');
    }
    if (
      current?.aadhaar?.status === 'PENDING' &&
      current.aadhaar.url &&
      new Date(current.aadhaar.expiresAt ?? 0).getTime() > Date.now()
    ) {
      await repository.audit({
        adminId,
        userId,
        step: 'aadhaar_digilocker_link_reused',
        outcome: 'success',
        referenceId: current.aadhaar.referenceId ?? current.aadhaar.verificationId,
      });
      return {
        verificationId: current.aadhaar.verificationId,
        referenceId: current.aadhaar.referenceId,
        url: current.aadhaar.url,
        expiresAt: current.aadhaar.expiresAt,
        customerOtpDirectToDigiLocker: true,
      };
    }
    const lastRequestAt = current?.aadhaar?.lastRequestedAt
      ? new Date(current.aadhaar.lastRequestedAt).getTime()
      : 0;
    if (Date.now() - lastRequestAt < 60_000) {
      throw new ConflictError('Please wait one minute before requesting another DigiLocker link.');
    }
    const verificationId = `lxkyc_${crypto.randomUUID().replace(/-/g, '')}`;
    let providerReference: string | null = null;
    let result: any;
    const callbackBase = (env.API_PUBLIC_URL || 'https://lendcraft-api.vercel.app').replace(/\/+$/, '');
    const callbackUrl = `${callbackBase}${env.API_PREFIX}/candidate-kyc/digilocker-callback`;
    await this.audited(
      adminId,
      userId,
      'aadhaar_digilocker_start',
      async () => {
        result = await createDigiLockerSession({
          verificationId,
          userFlow,
          redirectUrl: callbackUrl,
        });
        providerReference = String(result.reference_id ?? result.id ?? verificationId);
        const url = String(result.url ?? result.verification_url ?? '');
        if (!url.startsWith('https://')) {
          throw new BadRequestError('Cashfree did not return a valid DigiLocker link.');
        }
        await repository.save(userId, {
          status: 'in_progress',
          aadhaar: {
            status: 'PENDING',
            verificationId,
            referenceId: providerReference,
            url,
            userFlow,
            lastRequestedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
            consentedAt: null,
          },
        });
        return result;
      },
      () => providerReference ?? verificationId,
    );
    return {
      verificationId,
      referenceId: providerReference,
      url: String(result.url ?? result.verification_url),
      expiresAt: new Date(Date.now() + 10 * 60_000).toISOString(),
      customerOtpDirectToDigiLocker: true,
    };
  }

  private hasAadhaarConsent(status: any): boolean {
    const consent = status?.document_consent ?? status?.documents_consented ?? [];
    if (Array.isArray(consent)) {
      return consent.some((item: any) =>
        String(typeof item === 'string' ? item : item?.document_type ?? item?.document ?? '')
          .toUpperCase()
          .includes('AADHAAR'),
      );
    }
    if (consent && typeof consent === 'object') {
      return Object.entries(consent).some(
        ([key, value]) => key.toUpperCase().includes('AADHAAR') && Boolean(value),
      );
    }
    return String(consent).toUpperCase().includes('AADHAAR');
  }

  async refreshDigiLocker(userId: string, adminId: string) {
    const current = await repository.findByUserId(userId);
    const verificationId = String(current?.aadhaar?.verificationId ?? '');
    if (!verificationId) throw new ConflictError('Generate a DigiLocker link first.');
    let referenceId = String(current?.aadhaar?.referenceId ?? verificationId);
    return this.audited(
      adminId,
      userId,
      'aadhaar_digilocker_status',
      async () => {
        const status = await fetchDigiLockerStatus(verificationId);
        const providerStatus = String(
          status.verification_status ?? status.status ?? status.verification_status_description ?? '',
        ).toUpperCase();
        const isAuthenticated = ['AUTHENTICATED', 'SUCCESS', 'VERIFIED', 'COMPLETED'].includes(
          providerStatus,
        );
        if (!isAuthenticated || !this.hasAadhaarConsent(status)) {
          await repository.save(userId, {
            aadhaar: {
              ...current.aadhaar,
              status: providerStatus === 'FAILED' ? 'FAILED' : 'PENDING',
              lastError: providerStatus === 'FAILED' ? 'DigiLocker verification failed.' : null,
            },
          });
          return {
            status: providerStatus === 'FAILED' ? 'FAILED' : 'PENDING',
            consentRecorded: false,
          };
        }
        const documentResponse: any = await fetchDigiLockerAadhaar(verificationId);
        const document = documentResponse.data ?? documentResponse.document ?? documentResponse;
        const maskedAadhaar = maskAadhaar(
          document.uid ??
            document.aadhaar_number ??
            document.aadhaar ??
            document.masked_aadhaar ??
            document.masked_uid,
        );
        const fullName = String(document.name ?? document.full_name ?? '').trim();
        const dob = String(document.dob ?? '').trim();
        const gender = String(document.gender ?? '').trim();
        const careOf = String(document.care_of ?? document.father_name ?? '').trim();
        const address = formatAadhaarAddress(document.split_address ?? document.address);
        const profileImage = String(
          document.photo_link ?? document.profile_image ?? document.img ?? '',
        ).trim();
        const xmlUrl = String(document.xml_file ?? document.xml_url ?? '').trim();

        const aadhaarFingerprint = fingerprint('aadhaar-mask', maskedAadhaar);
        const existingFingerprint = await repository.findByFingerprint(
          'aadhaarFingerprint',
          aadhaarFingerprint,
        );
        const db = await getMongoDb();
        if (existingFingerprint && existingFingerprint.userId !== userId) {
          const otherUser =
            existingFingerprint.aadhaar?.status === 'VERIFIED'
              ? await db.collection('users').findOne({ id: existingFingerprint.userId })
              : null;
          if (otherUser) {
            throw new ConflictError('This masked Aadhaar is already associated with another account.');
          }
          await db
            .collection('admin_assisted_kyc')
            .updateOne({ userId: existingFingerprint.userId }, { $unset: { aadhaarFingerprint: '' } });
        }
        const lastFour = maskedAadhaar.slice(-4);
        const legacyMatch = await db.collection('customer_kyc').findOne({
          userId: { $ne: userId },
          aadharVerified: true,
          $or: [
            { masked_aadhaar: { $regex: `${lastFour}$` } },
            { aadhar_number: { $regex: `${lastFour}$` } },
            { aadhaar_number: { $regex: `${lastFour}$` } },
          ],
        });
        if (legacyMatch) {
          const otherUser = await db.collection('users').findOne({ id: legacyMatch.userId });
          if (otherUser) {
            throw new ConflictError('This Aadhaar ending is already associated with another account.');
          }
        }
        referenceId = String(status.reference_id ?? current.aadhaar.referenceId ?? verificationId);
        const verifiedAadhaar = {
          ...current.aadhaar,
          status: 'VERIFIED',
          maskedAadhaar,
          fullName,
          dob,
          gender,
          careOf,
          address,
          profileImage,
          xmlUrl,
          referenceId,
          consentedAt: new Date().toISOString(),
          lastError: null,
        };
        try {
          await repository.save(userId, {
            aadhaarFingerprint,
            aadhaar: verifiedAadhaar,
          });
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw new ConflictError('This masked Aadhaar is already associated with another account.');
          }
          throw error;
        }
        await repository.updateCustomerKyc(userId, {
          aadharVerified: true,
          masked_aadhaar: maskedAadhaar,
          aadhaarReferenceId: referenceId,
          verificationMode: 'admin-assisted',
        });
        return {
          status: 'VERIFIED',
          maskedAadhaar,
          fullName,
          dob,
          gender,
          careOf,
          address,
          profileImage,
          xmlUrl,
          consentRecorded: true,
        };
      },
      () => referenceId,
    );
  }

  async verifyCustomerPan(userId: string, adminId: string, inputPan: string) {
    const customer = await this.getCustomer(userId);
    const current = await repository.findByUserId(userId);
    if (current?.pan?.status === 'VERIFIED') {
      throw new ConflictError('PAN verification is already complete.');
    }
    const pan = inputPan.trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      throw new BadRequestError('Enter a valid PAN in the format ABCDE1234F.');
    }
    let referenceId: string | null = null;
    return this.audited(
      adminId,
      userId,
      'pan_verify',
      async () => {
        const panFingerprint = fingerprint('pan', pan);
        const existing = await repository.findByFingerprint('panFingerprint', panFingerprint);
        const db = await getMongoDb();
        if (existing && existing.userId !== userId) {
          const otherUser =
            existing.pan?.status === 'VERIFIED'
              ? await db.collection('users').findOne({ id: existing.userId })
              : null;
          if (otherUser) {
            throw new ConflictError('This PAN is already associated with another account.');
          }
          await db
            .collection('admin_assisted_kyc')
            .updateOne({ userId: existing.userId }, { $unset: { panFingerprint: '' } });
        }
        const legacy = await db.collection('customer_kyc').findOne({
          userId: { $ne: userId },
          pan_verified: true,
          $or: [
            { panNumber: { $regex: `^${pan}$`, $options: 'i' } },
            { pan_number: { $regex: `^${pan}$`, $options: 'i' } },
          ],
        });
        if (legacy) {
          const otherUser = await db.collection('users').findOne({ id: legacy.userId });
          if (otherUser) {
            throw new ConflictError('This PAN is already associated with another account.');
          }
        }
        const response: any = await verifyPan({ pan, name: customer.name });
        referenceId = String(response.reference_id ?? response.ref_id ?? '');
        const valid =
          response.valid === true ||
          String(response.valid ?? response.pan_status ?? '').toUpperCase() === 'VALID' ||
          String(response.valid ?? '').toLowerCase() === 'true';
        const score = Number(response.name_match_score ?? response.name_match_score_percentage);
        const nameMatchResult = String(response.name_match_result ?? response.name_match ?? '').trim();
        const registeredName = String(
          response.registered_name ?? response.name ?? response.full_name ?? '',
        ).trim();
        const maskedPan = `${pan.slice(0, 2)}*******${pan.slice(-1)}`;
        const result = {
          status: valid ? 'VERIFIED' : 'FAILED',
          valid,
          registeredName,
          nameMatchResult: nameMatchResult || (valid ? 'VERIFIED' : 'INVALID'),
          nameMatchScore: Number.isFinite(score) ? score : null,
          referenceId,
          maskedPan,
        };
        try {
          await repository.save(userId, {
            ...(valid ? { panFingerprint } : {}),
            pan: result,
          });
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw new ConflictError('This PAN is already associated with another account.');
          }
          throw error;
        }
        if (valid) {
          await repository.updateCustomerKyc(userId, {
            pan_verified: true,
            masked_pan: maskedPan,
            panVerificationReferenceId: referenceId,
            verificationMode: 'admin-assisted',
          });
        }
        if (!valid) {
          throw new BadRequestError(
            'Invalid PAN number. Please check the 10-character PAN and try again.',
            { code: 'PAN_INVALID' },
          );
        }
        return result;
      },
      () => referenceId,
    );
  }

  async verifyCustomerBank(
    userId: string,
    adminId: string,
    input: { accountHolderName: string; accountNumber: string; ifsc: string },
  ) {
    const customer = await this.getCustomer(userId);
    const current = await repository.findByUserId(userId);
    if (current?.bank?.status === 'VERIFIED') {
      throw new ConflictError('Bank account verification is already complete.');
    }
    const accountNumber = input.accountNumber.replace(/\s/g, '');
    const ifsc = input.ifsc.trim().toUpperCase();
    if (!/^\d{9,18}$/.test(accountNumber)) {
      throw new BadRequestError('Enter a valid bank account number.');
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      throw new BadRequestError('Enter a valid IFSC code.');
    }
    if (input.accountHolderName.trim().length < 2) {
      throw new BadRequestError('Enter the account holder name.');
    }
    const accountFingerprint = fingerprint('bank-account', accountNumber);
    const accountNumberHash = hashAccountNumber(accountNumber);
    let referenceId: string | null = null;
    return this.audited(
      adminId,
      userId,
      'bank_verify',
      async () => {
        const existing = await repository.findByFingerprint(
          'bankAccountFingerprint',
          accountFingerprint,
        );
        const db = await getMongoDb();
        if (existing && existing.userId !== userId) {
          const otherUser =
            existing.bank?.status === 'VERIFIED'
              ? await db.collection('users').findOne({ id: existing.userId })
              : null;
          if (otherUser) {
            throw new ConflictError('This bank account is already associated with another account.');
          }
          await db
            .collection('admin_assisted_kyc')
            .updateOne({ userId: existing.userId }, { $unset: { bankAccountFingerprint: '' } });
        }
        const legacyAccount = await db.collection('bankVerification').findOne({
          accountNumberHash,
          status: 'VERIFIED',
          userId: { $ne: userId },
        });
        if (legacyAccount) {
          const otherUser = await db.collection('users').findOne({ id: legacyAccount.userId });
          if (otherUser) {
            throw new ConflictError('This bank account is already associated with another account.');
          }
        }
        const response: any = await verifyBankAccount({
          accountNumber,
          ifsc,
          name: input.accountHolderName.trim(),
          ...(customer.mobile.length === 10 ? { phone: customer.mobile } : {}),
        });
        referenceId = String(response.reference_id ?? response.ref_id ?? '');
        const accountStatus = String(response.account_status ?? response.status ?? '').toUpperCase();
        const nameMatchResult = String(response.name_match_result ?? response.name_match ?? '').trim();
        const score = Number(response.name_match_score ?? response.name_match_score_percentage);
        const valid =
          response.valid === true ||
          String(response.valid ?? '').toLowerCase() === 'true' ||
          ['VALID', 'ACTIVE', 'SUCCESS'].includes(accountStatus);
        const normalizedMatchResult = nameMatchResult.toUpperCase().replace(/[\s-]+/g, '_');
        const explicitNameMismatch =
          ['NO_MATCH', 'NOT_MATCHED', 'UNMATCHED', 'POOR_PARTIAL_MATCH'].includes(
            normalizedMatchResult,
          );
        const passed = valid && !explicitNameMismatch;
        const bankRegisteredName = String(
          response.name_at_bank ?? response.registered_name ?? '',
        ).trim();
        const result = {
          status: passed ? 'VERIFIED' : 'FAILED',
          accountStatus,
          accountHolderName: input.accountHolderName.trim(),
          bankRegisteredName,
          nameMatchResult: nameMatchResult || (passed ? 'VERIFIED' : 'FAILED'),
          nameMatchScore: Number.isFinite(score) ? score : null,
          accountMasked: `****${accountNumber.slice(-4)}`,
          ifsc,
          bankName: String(response.bank_name ?? '').trim(),
          referenceId,
        };
        try {
          await repository.save(userId, {
            ...(passed ? { bankAccountFingerprint: accountFingerprint } : {}),
            bank: result,
          });
        } catch (error) {
          if (isDuplicateKeyError(error)) {
            throw new ConflictError('This bank account is already associated with another account.');
          }
          throw error;
        }
        if (passed) {
          await repository.insertRow('bankVerification', {
            userId,
            accountHolderName: result.accountHolderName,
            bankName: result.bankName,
            accountNumberMasked: maskAccountNumber(accountNumber),
            accountNumberHash,
            ifscCode: ifsc,
            accountType: 'SAVINGS',
            status: 'VERIFIED',
            verifiedAt: new Date().toISOString(),
            provider: 'CASHFREE',
            providerReferenceId: referenceId,
          });
          await repository.updateRow('users', { id: userId }, { bankVerified: true });
          await repository.updateRow(
            'customerVerification',
            { userId },
            { bankVerified: true, mobileVerified: true },
            true,
          );
        }
        if (!valid) {
          throw new BadRequestError(
            'Bank account verification failed. Please check the account number and IFSC code and try again.',
            { code: 'BANK_VERIFICATION_FAILED' },
          );
        }
        if (explicitNameMismatch) {
          throw new BadRequestError(
            bankRegisteredName
              ? `Account holder name does not match the name registered with the bank (${bankRegisteredName}). Please enter the exact name on the bank account.`
              : 'Account holder name does not match the name registered with the bank. Please check and try again.',
            { code: 'BANK_NAME_MISMATCH' },
          );
        }
        return result;
      },
      () => referenceId,
    );
  }

  async clearFailedStep(userId: string, adminId: string, step: 'pan' | 'bank') {
    await this.getCustomer(userId);
    const current = await repository.findByUserId(userId);
    const existing = current?.[step];
    if (existing?.status === 'VERIFIED') {
      throw new ConflictError(`Verified ${step.toUpperCase()} details cannot be cleared.`);
    }
    return this.audited(adminId, userId, `${step}_failed_history_clear`, async () => {
      await repository.save(userId, { [step]: null });
      return { cleared: step };
    });
  }

  async createPaymentLink(userId: string, adminId: string, mobileOverride?: string) {
    const customer = await this.getCustomer(userId);
    const existing = await repository.findByUserId(userId);
    if (existing?.payment?.status === 'PAID' || existing?.payment?.status === 'PAID_MANUAL') {
      throw new ConflictError('The KYC fee is already marked as paid.');
    }
    const overrideDigits = phoneDigits(mobileOverride);
    const targetMobile = overrideDigits.length === 10 ? overrideDigits : customer.mobile;
    if (
      existing?.payment?.status === 'PENDING' &&
      existing.payment.linkId &&
      existing.payment.linkUrl &&
      (!overrideDigits || existing.payment.mobile === targetMobile)
    ) {
      return {
        status: 'PENDING',
        linkId: existing.payment.linkId,
        linkUrl: existing.payment.linkUrl,
        mobile: existing.payment.mobile ?? targetMobile,
        amount: KYC_FEE_AMOUNT_INR,
      };
    }
    const transaction = await paymentRepository.findSuccessKycVerification(userId);
    if (transaction) {
      await repository.save(userId, {
        payment: {
          status: 'PAID',
          source: 'existing-cashfree-payment',
          paymentReference: transaction.razorpayPaymentId ?? transaction.razorpayOrderId ?? null,
          paidAt: transaction.paidAt ?? transaction.updatedAt ?? new Date().toISOString(),
        },
      });
      throw new ConflictError('The KYC fee has already been paid for this account.');
    }
    const openTransactions = await paymentRepository.findOpenKycVerifications(userId);
    if (
      openTransactions.some((item: any) =>
        ['CREATED', 'PENDING'].includes(
          String(item.paymentStatus ?? item.status ?? '').toUpperCase(),
        ),
      )
    ) {
      throw new ConflictError(
        'An existing KYC payment is still pending. Ask the customer to finish it in the app before creating another request.',
      );
    }
    let referenceId: string | null = null;
    return this.audited(
      adminId,
      userId,
      'payment_link_create',
      async () => {
        if (targetMobile.length !== 10) {
          throw new BadRequestError('Enter a valid 10-digit mobile number for the payment link.');
        }
        const linkId = `lxkyc_${crypto.randomUUID().replace(/-/g, '').slice(0, 24)}`;
        try {
          const response: any = await createKycPaymentLink({
            linkId,
            name: customer.name,
            mobile: targetMobile,
            email: customer.email || undefined,
          });
          referenceId = String(response.link_id ?? linkId);
          const url = String(response.link_url ?? '');
          if (!url.startsWith('https://')) {
            throw new BadRequestError('Cashfree did not return a valid payment link.');
          }
          await repository.save(userId, {
            payment: {
              status: 'PENDING',
              source: 'cashfree-payment-link',
              linkId: referenceId,
              linkUrl: url,
              mobile: targetMobile,
              amount: KYC_FEE_AMOUNT_INR,
              currency: 'INR',
              createdAt: new Date().toISOString(),
            },
          });
          return {
            status: 'PENDING',
            linkId: referenceId,
            linkUrl: url,
            mobile: targetMobile,
            amount: KYC_FEE_AMOUNT_INR,
          };
        } catch (linkError) {
          const details =
            linkError && typeof linkError === 'object' && 'details' in linkError
              ? (linkError as { details?: { providerCode?: string; providerType?: string } }).details
              : undefined;
          const isFeatureNotEnabled =
            details?.providerType === 'feature_not_enabled' ||
            details?.providerCode === 'PaymentLink_link_creation_api_failed';
          if (!isFeatureNotEnabled) {
            throw linkError;
          }
          // Fallback to Cashfree Payment Gateway Order + hosted checkout link when Payment Links API is disabled.
          const apiBase = (env.API_PUBLIC_URL || 'https://lendcraft-api.vercel.app').replace(/\/+$/, '');
          const order = await createCashfreeOrder({
            amountInr: KYC_FEE_AMOUNT_INR,
            receipt: `cf_kyc_adm_${userId.slice(0, 12)}`,
            customerId: userId,
            customerPhone: targetMobile,
            customerEmail: customer.email || undefined,
            returnUrl: `${apiBase}${env.API_PREFIX}/candidate-kyc/pay/{order_id}?status=return`,
            notes: { purpose: 'KYC_VERIFICATION', userId },
          });
          referenceId = order.id;
          const hostedUrl = `${apiBase}${env.API_PREFIX}/candidate-kyc/pay/${encodeURIComponent(order.id)}`;
          await repository.save(userId, {
            payment: {
              status: 'PENDING',
              source: 'cashfree-order',
              linkId: order.id,
              orderId: order.id,
              paymentSessionId: order.paymentSessionId,
              linkUrl: hostedUrl,
              mobile: targetMobile,
              amount: KYC_FEE_AMOUNT_INR,
              currency: 'INR',
              createdAt: new Date().toISOString(),
            },
          });
          return {
            status: 'PENDING',
            linkId: order.id,
            linkUrl: hostedUrl,
            mobile: targetMobile,
            amount: KYC_FEE_AMOUNT_INR,
          };
        }
      },
      () => referenceId,
    );
  }

  async sendPaymentLinkSms(userId: string, adminId: string, mobileOverride?: string) {
    const customer = await this.getCustomer(userId);
    const current = await repository.findByUserId(userId);
    const linkUrl = String(current?.payment?.linkUrl ?? '').trim();
    if (!linkUrl) {
      throw new ConflictError('Create a payment link first.');
    }
    const overrideDigits = phoneDigits(mobileOverride);
    const targetMobile =
      overrideDigits.length === 10
        ? overrideDigits
        : phoneDigits(current?.payment?.mobile) || customer.mobile;
    if (targetMobile.length !== 10) {
      throw new BadRequestError('Enter a valid 10-digit mobile number to send SMS.');
    }
    return this.audited(
      adminId,
      userId,
      'payment_link_sms',
      async () => {
        if (!env.AUTHKEY_API_KEY?.trim() || !env.NOTIFY_SMS_TEMPLATE_ID?.trim()) {
          throw new BadRequestError(
            'Automatic SMS is not configured on the server yet (NOTIFY_SMS_TEMPLATE_ID missing). Please use WhatsApp or Copy link.',
          );
        }
        const sms = new AuthkeySmsProvider();
        await sms.sendSms({
          title: 'LendCraft KYC Fee',
          body: `LendCraft KYC fee Rs.${KYC_FEE_AMOUNT_INR}: ${linkUrl}`,
          toMobile: targetMobile,
        });
        await repository.save(userId, {
          payment: {
            ...current.payment,
            mobile: targetMobile,
            smsSentAt: new Date().toISOString(),
          },
        });
        return { sent: true, mobile: targetMobile };
      },
      () => String(current?.payment?.linkId ?? ''),
    );
  }

  async refreshPaymentLink(userId: string, adminId: string) {
    const current = await repository.findByUserId(userId);
    const linkId = String(current?.payment?.linkId ?? '');
    if (!linkId) throw new ConflictError('Create a Cashfree payment link first.');
    let referenceId = linkId;
    return this.audited(
      adminId,
      userId,
      'payment_link_status',
      async () => {
        if (current?.payment?.source === 'cashfree-order' || current?.payment?.orderId) {
          const orderId = String(current.payment.orderId ?? linkId);
          const check = await verifyCashfreeOrderPaid(orderId);
          const payment = {
            ...current.payment,
            status: check.paid ? 'PAID' : check.status || 'PENDING',
            paymentReference: check.paymentId ?? current.payment.paymentReference ?? null,
            paymentMethod: check.method ?? current.payment.paymentMethod ?? null,
            paidAt: check.paid ? current.payment.paidAt ?? new Date().toISOString() : null,
          };
          await repository.save(userId, { payment });
          return {
            status: payment.status,
            paymentReference: payment.paymentReference,
            paidAt: payment.paidAt,
          };
        }
        const response: any = await fetchKycPaymentLink(linkId);
        const paid = String(response.link_status ?? '').toUpperCase() === 'PAID';
        const payment = {
          ...current.payment,
          status: paid ? 'PAID' : String(response.link_status ?? 'PENDING').toUpperCase(),
          paymentReference: response.cf_payment_id ?? response.payment_id ?? null,
          paidAt: paid ? new Date().toISOString() : null,
        };
        await repository.save(userId, { payment });
        return {
          status: payment.status,
          paymentReference: payment.paymentReference,
          paidAt: payment.paidAt,
        };
      },
      () => referenceId,
    );
  }

  private async storeProof(userId: string, file: Express.Multer.File) {
    if (!file || file.size < 1 || file.size > PROOF_MAX_BYTES) {
      throw new BadRequestError('Upload a payment screenshot up to 5 MB.');
    }
    const signatures = [
      { type: 'image/jpeg', ext: 'jpg', matches: file.buffer[0] === 0xff && file.buffer[1] === 0xd8 },
      {
        type: 'image/png',
        ext: 'png',
        matches: file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
      },
      {
        type: 'image/webp',
        ext: 'webp',
        matches:
          file.buffer.toString('ascii', 0, 4) === 'RIFF' &&
          file.buffer.toString('ascii', 8, 12) === 'WEBP',
      },
    ];
    const image = signatures.find((signature) => signature.matches);
    if (!image || file.mimetype !== image.type) {
      throw new BadRequestError('Payment proof must be a JPEG, PNG, or WebP image.');
    }
    const supabase = getSupabase();
    if (!supabase) {
      throw new BadRequestError('Private payment-proof storage is not configured.', {
        code: 'KYC_PROOF_STORAGE_NOT_CONFIGURED',
      });
    }
    const { data: bucket, error: bucketError } =
      await supabase.storage.getBucket(PRIVATE_PROOF_BUCKET);
    if (bucketError || !bucket || bucket.public) {
      throw new BadRequestError('Payment-proof storage must be a configured private bucket.', {
        code: 'KYC_PROOF_BUCKET_NOT_PRIVATE',
      });
    }
    let safeImage: Buffer;
    try {
      const outputFormat: 'jpeg' | 'png' | 'webp' =
        image.ext === 'jpg' ? 'jpeg' : image.ext === 'png' ? 'png' : 'webp';
      safeImage = await sharp(file.buffer, { limitInputPixels: 20_000_000 })
        .rotate()
        .toFormat(outputFormat)
        .toBuffer();
    } catch {
      throw new BadRequestError('Payment proof is not a valid image.');
    }
    const path = `${userId}/${crypto.randomUUID()}.${image.ext}`;
    const { error } = await supabase.storage
      .from(PRIVATE_PROOF_BUCKET)
      .upload(path, safeImage, { contentType: image.type, upsert: false });
    if (error) {
      throw new BadRequestError('Payment proof could not be stored securely.', {
        code: 'KYC_PROOF_UPLOAD_FAILED',
      });
    }
    return path;
  }

  async recordManualPayment(
    userId: string,
    adminId: string,
    reference: string,
    file: Express.Multer.File,
  ) {
    if (!reference.trim()) throw new BadRequestError('Payment reference is required.');
    const existing = await repository.findByUserId(userId);
    if (existing?.payment?.status === 'PENDING') {
      throw new ConflictError(
        'A Cashfree payment link is still active. Refresh its status before recording a manual payment.',
      );
    }
    let proofPath = '';
    return this.audited(adminId, userId, 'payment_manual_review', async () => {
      proofPath = await this.storeProof(userId, file);
      await repository.save(userId, {
        payment: {
          status: 'PAID_MANUAL',
          source: 'admin-manual-review',
          paymentReference: reference.trim().slice(0, 100),
          proofPath,
          amount: KYC_FEE_AMOUNT_INR,
          currency: 'INR',
          paidAt: new Date().toISOString(),
          verifiedBy: adminId,
        },
      });
      return { status: 'PAID_MANUAL', amount: KYC_FEE_AMOUNT_INR };
    }, () => reference.trim().slice(0, 100));
  }

  async getPaymentProof(userId: string, adminId: string) {
    return this.audited(adminId, userId, 'payment_proof_view', async () => {
      const record = await repository.findByUserId(userId);
      const path = String(record?.payment?.proofPath ?? '');
      if (!path) throw new NotFoundError('No manual payment proof is available.');
      const supabase = getSupabase();
      if (!supabase) throw new BadRequestError('Private payment-proof storage is not configured.');
      const { data: bucket, error: bucketError } =
        await supabase.storage.getBucket(PRIVATE_PROOF_BUCKET);
      if (bucketError || !bucket || bucket.public) {
        throw new BadRequestError('Payment-proof storage must be a configured private bucket.');
      }
      const { data, error } = await supabase.storage
        .from(PRIVATE_PROOF_BUCKET)
        .createSignedUrl(path, 60);
      if (error || !data?.signedUrl) {
        throw new BadRequestError('Payment proof could not be retrieved securely.');
      }
      return { signedUrl: data.signedUrl, expiresInSeconds: 60 };
    });
  }

  async complete(userId: string, adminId: string) {
    return this.audited(adminId, userId, 'complete_kyc', async () => {
      const customer = await this.getCustomer(userId);
      const record = await repository.findByUserId(userId);
      const requirements = [
        record?.aadhaar?.status === 'VERIFIED' && Boolean(record?.aadhaar?.consentedAt),
        record?.pan?.status === 'VERIFIED',
        record?.bank?.status === 'VERIFIED',
        ['PAID', 'PAID_MANUAL'].includes(String(record?.payment?.status)),
      ];
      if (requirements.some((passed) => !passed)) {
        throw new ConflictError('Complete Aadhaar, PAN, bank, and payment steps before final review.');
      }
      const now = new Date().toISOString();
      await repository.updateRow(
        'profiles',
        { id: userId },
        {
          kyc_status: 'verified',
          kyc_verified_by: adminId,
          kyc_verified_at: now,
          verification_mode: 'admin-assisted',
        },
        true,
      );
      await repository.updateCustomerKyc(userId, {
        aadharVerified: true,
        masked_aadhaar: record.aadhaar.maskedAadhaar,
        aadhaarReferenceId: record.aadhaar.referenceId,
        pan_verified: true,
        panVerificationReferenceId: record.pan.referenceId,
        bankVerified: true,
        kycCompleted: true,
        kycCompletedAt: now,
        kyc_verified_by: adminId,
        kyc_verified_at: now,
        verificationMode: 'admin-assisted',
        cashfreeReferenceIds: {
          aadhaar: record.aadhaar.referenceId,
          pan: record.pan.referenceId,
          bank: record.bank.referenceId,
          paymentLink: record.payment.linkId ?? null,
          payment: record.payment.paymentReference ?? record.payment.linkId ?? null,
        },
      });
      await repository.updateRow(
        'users',
        { id: userId },
        {
          aadhaarVerified: true,
          panVerified: true,
          bankVerified: true,
          kyc_status: 'verified',
          kyc_verified_by: adminId,
          kyc_verified_at: now,
          verification_mode: 'admin-assisted',
        },
      );
      await repository.updateRow(
        'customerVerification',
        { userId },
        {
          mobileVerified: true,
          aadhaarVerified: true,
          panVerified: true,
          bankVerified: true,
          verificationStatus: 'COMPLETED',
        },
        true,
      );
      await repository.save(userId, {
        status: 'verified',
        verifiedBy: adminId,
        verifiedAt: now,
        verificationMode: 'admin-assisted',
        cashfreeReferenceIds: {
          aadhaar: record.aadhaar.referenceId,
          pan: record.pan.referenceId,
          bank: record.bank.referenceId,
          paymentLink: record.payment.linkId ?? null,
          payment: record.payment.paymentReference ?? record.payment.linkId ?? null,
        },
      });
      return { userId, status: 'verified', verifiedBy: adminId, verifiedAt: now };
    });
  }

  async handlePaymentWebhook(payload: any) {
    const linkId = String(payload?.data?.link_id ?? payload?.link_id ?? '');
    if (!linkId) throw new BadRequestError('Payment link webhook has no link ID.');
    const record = await repository.findByPaymentLinkId(linkId);
    if (!record) return;
    const linkStatus = String(
      payload?.data?.link_status ?? payload?.data?.payment_status ?? payload?.type ?? '',
    ).toUpperCase();
    const paid = linkStatus.includes('PAID') || linkStatus.includes('SUCCESS');
    if (!paid) return;
    await repository.save(record.userId, {
      payment: {
        ...record.payment,
        status: 'PAID',
        source: 'cashfree-payment-link',
        paymentReference:
          payload?.data?.cf_payment_id ?? payload?.data?.payment_id ?? record.payment?.paymentReference ?? null,
        paidAt: new Date().toISOString(),
      },
    });
    await repository.audit({
      adminId: 'cashfree-webhook',
      userId: record.userId,
      step: 'payment_link_webhook',
      outcome: 'success',
      referenceId: linkId,
    });
  }

  async handleDigiLockerWebhook(payload: any) {
    const verificationId = String(
      payload?.data?.verification_id ?? payload?.verification_id ?? '',
    );
    if (!verificationId) throw new BadRequestError('DigiLocker webhook has no verification ID.');
    const record = await repository.findByVerificationId(verificationId);
    if (!record) return;
    await this.refreshDigiLocker(record.userId, 'cashfree-webhook');
  }
}

export const adminAssistedKycService = new AdminAssistedKycService();
