import crypto from 'node:crypto';
import axios from 'axios';
import FormData from 'form-data';
import { env } from '../../../config/env';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
} from '../../../common/errors/app-error';
import { hashPan, maskPan, normalizePan } from '../../../common/utils/pan';
import { jsonDb } from '../../../config/json-db';
import {
  createDigiLockerSession,
  fetchDigiLockerAadhaar,
  fetchDigiLockerStatus,
  isCashfreeSecureIdConfigured,
  verifyFaceLiveness as verifyCashfreeFaceLiveness,
  verifyPan as verifyCashfreePan,
} from '../../admin/kyc/cashfree-kyc.service';
import { panVerificationRepository } from '../../pan-verification/repository/pan-verification.repository';
import { paymentService } from '../../payment/service/payment.service';
import { verificationRepository } from '../repository/verification.repository';
import { auditLogService } from './audit-log.service';

const DIGILOCKER_BASE = 'https://javabackend.idspay.in/api/v1/prod';
const DIGILOCKER_ENDPOINT = '/srv2/validation/digilocker-digital-kyc';
const FACE_MATCH_ENDPOINT = `${DIGILOCKER_BASE}/srv2/face-api/match`;

function hasIdspayCredentials(): boolean {
  const api_id = env.DIGILOCKER_API_ID?.trim() || process.env['DIGILOCKER_API_ID']?.trim() || '';
  const api_key =
    env.DIGILOCKER_API_KEY?.trim() || process.env['DIGILOCKER_API_KEY']?.trim() || '';
  const token_id =
    env.DIGILOCKER_TOKEN_ID?.trim() || process.env['DIGILOCKER_TOKEN_ID']?.trim() || '';
  return Boolean(api_id && api_key && token_id);
}

/**
 * Resolve which KYC provider to use for customer self-service verification.
 * Prefers Cashfree Secure ID when KYC_PROVIDER='cashfree' or when configured in 'auto' mode.
 */
export function resolveKycProvider(): 'cashfree' | 'idspay' {
  if (env.KYC_PROVIDER === 'cashfree') return 'cashfree';
  if (env.KYC_PROVIDER === 'idspay') return 'idspay';
  if (isCashfreeSecureIdConfigured()) return 'cashfree';
  if (hasIdspayCredentials()) return 'idspay';
  return 'cashfree';
}

function formatMaskedAadhaar(rawValue: unknown): string {
  const raw = String(rawValue ?? '').trim();
  const digits = raw.replace(/\D/g, '');
  const lastFour = digits.length >= 4 ? digits.slice(-4) : raw.match(/\d{4}$/)?.[0];
  return lastFour ? `XXXX-XXXX-${lastFour}` : '';
}

function hasCashfreeAadhaarConsent(status: any): boolean {
  const consent = status?.document_consent ?? status?.documents_consented ?? [];
  if (Array.isArray(consent)) {
    if (consent.length === 0) return false;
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

function formatCashfreeAddress(split: any): {
  fullAddress: string;
  address: Record<string, any>;
} {
  if (!split || typeof split !== 'object') {
    return { fullAddress: '', address: {} };
  }
  const parts = [
    split.house,
    split.street,
    split.landmark,
    split.loc,
    split.vtc,
    split.subdist,
    split.dist,
    split.state,
    split.pincode ?? split.zip,
    split.country,
  ]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  return {
    fullAddress: parts.join(', '),
    address: split,
  };
}

function normalizeDobIso(dob: unknown): string {
  const raw = String(dob ?? '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const ddmmyyyy = raw.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
  if (ddmmyyyy) {
    return `${ddmmyyyy[3]}-${ddmmyyyy[2]}-${ddmmyyyy[1]}`;
  }
  return raw;
}

function isPanNameMatchAcceptable(response: any): boolean {
  const result = String(response?.name_match_result ?? response?.name_match ?? '')
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  const score = Number(response?.name_match_score ?? response?.name_match_score_percentage);
  // If Cashfree did not return name match (e.g. Name Match add-on not enabled), do not block a valid PAN.
  if (!result && !Number.isFinite(score)) return true;
  if (['NO_MATCH', 'NOT_MATCHED', 'UNMATCHED'].includes(result)) return false;
  if (Number.isFinite(score) && score < 60) return false;
  return true;
}

function requireDigilockerCredentials(): {
  api_id: string;
  api_key: string;
  token_id: string;
} {
  const api_id = env.DIGILOCKER_API_ID?.trim() || process.env['DIGILOCKER_API_ID']?.trim() || '';
  const api_key =
    env.DIGILOCKER_API_KEY?.trim() || process.env['DIGILOCKER_API_KEY']?.trim() || '';
  const token_id =
    env.DIGILOCKER_TOKEN_ID?.trim() || process.env['DIGILOCKER_TOKEN_ID']?.trim() || '';

  if (!api_id || !api_key || !token_id) {
    throw new BadRequestError(
      'DigiLocker / IDSPay credentials are not configured. KYC cannot proceed.',
      { code: 'KYC_PROVIDER_NOT_CONFIGURED' },
    );
  }

  return { api_id, api_key, token_id };
}

/** Strip data-URI prefix; return raw base64 for Buffer conversion. */
function stripImageDataUri(value: string): string {
  return value.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
}

/**
 * Build IDSPay face-match multipart body.
 * Provider requires `person` and `card` as uploaded files (not JSON base64 strings).
 */
function buildFaceMatchFormData(input: {
  api_id: string;
  api_key: string;
  token_id: string;
  personBase64: string;
  cardBase64: string;
}): FormData {
  const form = new FormData();
  form.append('api_id', input.api_id);
  form.append('api_key', input.api_key);
  form.append('token_id', input.token_id);
  form.append('person', Buffer.from(stripImageDataUri(input.personBase64), 'base64'), {
    filename: 'person.jpg',
    contentType: 'image/jpeg',
  });
  form.append('card', Buffer.from(stripImageDataUri(input.cardBase64), 'base64'), {
    filename: 'card.jpg',
    contentType: 'image/jpeg',
  });
  return form;
}

function extractIdsPayErrorMessage(err: any): string {
  return (
    err?.response?.data?.status?.message ||
    err?.response?.data?.message ||
    err?.message ||
    'Face verification failed'
  );
}

export class VerificationService {
  async completeDigilockerByClientId(clientId: string): Promise<boolean> {
    const cleanId = String(clientId ?? '').trim();
    if (!cleanId.startsWith('lxkyc_') || !isCashfreeSecureIdConfigured()) {
      return false;
    }
    try {
      const report = await verificationRepository.findDigilockerByClientId(cleanId);
      if (!report?.profileId) {
        return false;
      }
      let userId = String(report.profileId);
      const directUser = await verificationRepository.findUserById(userId);
      if (!directUser) {
        const profile = await jsonDb.findOneFromMongo('profiles', { id: report.profileId });
        if (profile?.userId) {
          userId = String(profile.userId);
        }
      }
      await this.digilockerFetch(userId, cleanId);
      return true;
    } catch {
      return false;
    }
  }

  async reconcilePendingCashfreeDigilocker(userId: string): Promise<boolean> {
    if (!isCashfreeSecureIdConfigured()) {
      return false;
    }
    try {
      const report = await verificationRepository.findDigilockerByProfileId(userId);
      const clientId = String(report?.clientId ?? '').trim();
      if (!clientId.startsWith('lxkyc_')) {
        return false;
      }
      const rawTs = report?.updatedAt ?? report?.createdAt;
      const ts = rawTs ? new Date(rawTs).getTime() : 0;
      if (!Number.isFinite(ts) || Date.now() - ts > 2 * 60 * 60 * 1000) {
        return false;
      }
      return await Promise.race([
        this.digilockerFetch(userId, clientId).then(
          () => true,
          () => false,
        ),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
      ]);
    } catch {
      return false;
    }
  }

  async getStatus(userId: string) {
    // JWT already authenticated this user — do not block status on a Mongo user fetch.
    const status = await verificationRepository.getStatus(userId);
    if (!status.aadhaarVerified) {
      const synced = await this.reconcilePendingCashfreeDigilocker(userId);
      if (synced) {
        return verificationRepository.getStatus(userId);
      }
    }
    return status;
  }

  async getMobileStatus(userId: string) {
    const user = await verificationRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');
    const mobileVerified = Boolean(
      user.mobileVerified === true ||
        user.mobile_verified === true ||
        String(user.status ?? '').toUpperCase() === 'ACTIVE',
    );
    return {
      mobile: user.phone ?? '',
      mobileVerified,
    };
  }

  /**
   * Prefer the caller's browsing origin when it is in CORS_ORIGINS / FRONTEND_URL.
   * Never invent an arbitrary host — prevents DigiLocker returning to a different
   * origin than the one holding the customer's auth tokens.
   */
  private resolveFrontendOrigin(requestedOrigin?: string): string {
    const fallback = (env.FRONTEND_URL || 'https://www.lendcraft.demo').replace(/\/$/, '');
    const allowed = String(env.CORS_ORIGINS || '')
      .split(',')
      .map((s) => s.trim().replace(/\/$/, ''))
      .filter(Boolean);

    let fallbackOrigin = fallback;
    try {
      fallbackOrigin = new URL(fallback).origin;
    } catch {
      /* keep fallback string */
    }

    if (!requestedOrigin?.trim()) {
      return fallbackOrigin;
    }

    try {
      const parsed = new URL(requestedOrigin.trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return fallbackOrigin;
      }
      const origin = parsed.origin;
      if (
        origin === fallbackOrigin ||
        allowed.includes(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('http://127.0.0.1:')
      ) {
        return origin;
      }
    } catch {
      /* ignore invalid */
    }

    return fallbackOrigin;
  }

  async digilockerGenerate(
    userId: string,
    aadhaarNumber?: string,
    options?: { frontendOrigin?: string; userFlow?: 'signin' | 'signup'; source?: 'app' },
  ) {
    const user = await verificationRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');

    const existingKyc = await verificationRepository.findKycByUserId(userId);
    if (existingKyc?.aadharVerified) {
      const status = await this.getAadhaarStatus(userId);
      return {
        alreadyVerified: true as const,
        verified: true as const,
        client_id: status.client_id,
        digilocker_url: null,
        url: null,
        token: status.client_id,
        expiry_seconds: 0,
        masked_aadhaar: status.masked_aadhaar,
        name: status.name,
        message: 'Aadhaar is already verified for this account.',
      };
    }

    const profileId = user.profiles?.id ?? user.id;
    if (!profileId) {
      throw new BadRequestError('Please complete your profile before KYC.');
    }

    const frontend = this.resolveFrontendOrigin(options?.frontendOrigin);
    const provider = resolveKycProvider();

    if (provider === 'cashfree') {
      const verificationId = `lxkyc_${crypto.randomUUID().replace(/-/g, '')}`;
      // Cashfree requires redirect_url to start with https://.
      // Route mobile app & localhost redirects directly to the lightweight API callback
      // (proxied via lendcraft.demo) so the app never loads the Angular web SPA.
      const isMobileApp = options?.source === 'app';
      const isLocalOrigin =
        frontend.startsWith('http://localhost') || frontend.startsWith('http://127.0.0.1');
      const apiCallbackBase =
        process.env.DIGILOCKER_CALLBACK_URL?.trim() ||
        'https://www.lendcraft.demo/api/v1/verification/digilocker-callback';
      const appQuery = isMobileApp ? '&source=app' : '';
      const redirectUrl =
        isMobileApp || isLocalOrigin
          ? `${apiCallbackBase}?client_id=${encodeURIComponent(verificationId)}${appQuery}`
          : `${frontend}/verification/digilocker-callback?client_id=${encodeURIComponent(verificationId)}`;
      const result: any = await createDigiLockerSession({
        verificationId,
        userFlow: options?.userFlow ?? 'signin',
        redirectUrl,
      });
      const url = String(result?.url ?? result?.verification_url ?? '');
      if (!url.startsWith('https://')) {
        throw new BadRequestError('Cashfree did not return a valid DigiLocker URL.');
      }

      await verificationRepository.upsertDigilocker(profileId, {
        clientId: verificationId,
        rawData: { provider: 'CASHFREE', referenceId: result?.reference_id ?? null },
      });

      await auditLogService.log({
        userId,
        action: 'DIGILOCKER_TOKEN_GENERATED',
        entity: 'digilocker_reports',
        metadata: { client_id: verificationId, provider: 'CASHFREE' },
      });

      return {
        client_id: verificationId,
        digilocker_url: url,
        url,
        token: verificationId,
        expiry_seconds: 600,
        provider: 'cashfree' as const,
        message: 'DigiLocker URL generated via Cashfree. Redirect user to complete Aadhaar verification.',
      };
    }

    const creds = requireDigilockerCredentials();
    // Dedicated callback so DigiLocker returns never hit the app `**` → Home catch-all.
    const isMobileApp = options?.source === 'app';
    const apiCallbackBase =
      process.env.DIGILOCKER_CALLBACK_URL?.trim() ||
      'https://www.lendcraft.demo/api/v1/verification/digilocker-callback';
    const redirectUrl = isMobileApp
      ? `${apiCallbackBase}?source=app`
      : `${frontend}/verification/digilocker-callback`;
    const logoUrl = `${frontend}/assets/logo.png`;

    const payload: Record<string, any> = {
      ...creds,
      methodName: 'generateToken',
      mobile_number: user.phone ?? '',
      redirectUrl,
      logoUrl,
    };

    if (aadhaarNumber && aadhaarNumber.length === 12) {
      payload['aadhaar_number'] = aadhaarNumber;
    }

    const resp = await axios.post(`${DIGILOCKER_BASE}${DIGILOCKER_ENDPOINT}`, payload, {
      headers: { 'Content-Type': 'application/json' },
      timeout: 30_000,
    });

    const data = resp.data;
    const clientId = data?.data?.client_id;
    const url = data?.data?.url ?? data?.data?.digilocker_url;

    if (!data?.success && data?.status?.code !== 200) {
      throw new BadRequestError(data?.status?.message ?? 'DigiLocker token generation failed.');
    }

    if (!clientId) {
      throw new BadRequestError('DigiLocker token generation failed: missing client_id');
    }

    await verificationRepository.upsertDigilocker(profileId, { clientId });

    await auditLogService.log({
      userId,
      action: 'DIGILOCKER_TOKEN_GENERATED',
      entity: 'digilocker_reports',
      metadata: { client_id: clientId, provider: 'IDSPAY' },
    });

    return {
      client_id: clientId,
      digilocker_url: url ?? null,
      url: url ?? null,
      token: clientId,
      expiry_seconds: 600,
      provider: 'idspay' as const,
      message: 'DigiLocker URL generated. Redirect user to complete Aadhaar verification.',
    };
  }

  private async markCustomerAadhaarSynced(userId: string) {
    await jsonDb.updateAwaited('users', { id: userId }, { aadhaarVerified: true });
    const existing = await jsonDb.findOneFromMongo('customerVerification', { userId });
    if (!existing) {
      await jsonDb.insertAwaited('customerVerification', {
        userId,
        mobileVerified: true,
        aadhaarVerified: true,
        panVerified: false,
        bankVerified: false,
        verificationStatus: 'IN_PROGRESS',
      });
    } else {
      await jsonDb.updateAwaited(
        'customerVerification',
        { userId },
        {
          aadhaarVerified: true,
          verificationStatus:
            existing.panVerified && existing.bankVerified ? 'COMPLETED' : 'IN_PROGRESS',
        },
      );
    }
  }

  async digilockerFetch(userId: string, clientId: string) {
    const user = await verificationRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');

    const existingKyc = await verificationRepository.findKycByUserId(userId);
    if (existingKyc?.aadharVerified) {
      const status = await this.getAadhaarStatus(userId);
      return {
        alreadyVerified: true as const,
        verified: true as const,
        status: 'ok',
        data: existingKyc.aadharRawData ?? null,
        name: status.name ?? existingKyc.fullName ?? '',
        gender: status.gender ?? existingKyc.gender ?? '',
        dob: status.dob ?? existingKyc.dob ?? '',
        masked_aadhaar: status.masked_aadhaar ?? existingKyc.aadhar_number ?? '',
        father_name: '',
        address: existingKyc.address ?? {},
        profile_image: status.profileImage ?? '',
        message: 'Aadhaar is already verified for this account.',
      };
    }

    const profileId = user.profiles?.id ?? user.id;
    if (!profileId) {
      throw new BadRequestError('Please complete your profile before KYC.');
    }

    const useCashfree =
      resolveKycProvider() === 'cashfree' || clientId.startsWith('lxkyc_');

    if (useCashfree) {
      const status: any = await fetchDigiLockerStatus(clientId);
      const providerStatus = String(
        status?.verification_status ?? status?.status ?? status?.verification_status_description ?? '',
      ).toUpperCase();

      if (providerStatus === 'CONSENT_DENIED') {
        throw new BadRequestError(
          'DigiLocker Aadhaar consent was denied or unchecked. Please restart and allow Aadhaar access in DigiLocker.',
          { code: 'DIGILOCKER_CONSENT_DENIED' },
        );
      }

      if (['FAILED', 'EXPIRED', 'CANCELLED'].includes(providerStatus)) {
        throw new BadRequestError(
          'DigiLocker verification failed or expired. Please restart Aadhaar verification.',
          { code: 'DIGILOCKER_FAILED' },
        );
      }

      const isAuthenticated = ['AUTHENTICATED', 'SUCCESS', 'VERIFIED', 'COMPLETED'].includes(
        providerStatus,
      );
      if (!isAuthenticated || !hasCashfreeAadhaarConsent(status)) {
        throw new BadRequestError(
          'DigiLocker authorization pending. Please complete login and consent in DigiLocker.',
        );
      }

      const docResp: any = await fetchDigiLockerAadhaar(clientId);
      const doc = docResp?.data ?? docResp?.document ?? docResp ?? {};
      const maskedAadhaar = formatMaskedAadhaar(
        doc.uid ?? doc.aadhaar_number ?? doc.aadhaar ?? doc.masked_aadhaar,
      );
      const fullName = String(doc.name ?? doc.full_name ?? '').trim();
      const dob = normalizeDobIso(doc.dob ?? '');
      const gender = String(doc.gender ?? '').trim();
      const careOf = String(doc.care_of ?? doc.father_name ?? '').trim();
      const profileImage = String(doc.photo_link ?? doc.profile_image ?? doc.img ?? '').trim();
      const { fullAddress, address } = formatCashfreeAddress(doc.split_address ?? doc.address);
      const zip = String(doc.split_address?.pincode ?? doc.zip ?? '').trim();
      const yob = String(doc.year_of_birth ?? doc.yob ?? '').trim();
      const referenceId = String(
        status?.reference_id ?? doc?.reference_id ?? clientId,
      );

      if (!fullName && !maskedAadhaar) {
        throw new BadRequestError(
          'DigiLocker authorization pending. Aadhaar details are not ready yet.',
        );
      }

      const normalizedRaw = {
        provider: 'CASHFREE',
        client_id: clientId,
        reference_id: referenceId,
        xml_url: doc.xml_file ?? '',
        aadhaar_xml_data: {
          full_name: fullName,
          dob,
          gender,
          care_of: careOf,
          father_name: careOf,
          masked_aadhaar: maskedAadhaar,
          full_address: fullAddress,
          address,
          zip,
          yob,
          profile_image: profileImage,
        },
        raw: doc,
      };

      await verificationRepository.upsertDigilocker(profileId, {
        clientId,
        name: fullName,
        gender,
        dob,
        careOf,
        yob,
        zip,
        masked_aadhaar: maskedAadhaar,
        fullAddress,
        father_name: careOf,
        profileImage,
        xml_url: String(doc.xml_file ?? ''),
        rawData: normalizedRaw,
      });

      await verificationRepository.upsertKyc(userId, {
        aadharVerified: true,
        aadhar_number: maskedAadhaar,
        masked_aadhaar: maskedAadhaar,
        aadhaarReferenceId: referenceId,
        verificationMode: 'self-service-cashfree',
        aadharRawData: normalizedRaw,
        fullName,
        dob,
        gender,
        address,
      });

      await this.markCustomerAadhaarSynced(userId);

      await auditLogService.log({
        userId,
        action: 'DIGILOCKER_AADHAAR_VERIFIED',
        entity: 'customer_kyc',
        metadata: { masked_aadhaar: maskedAadhaar, provider: 'CASHFREE', referenceId },
      });

      return {
        verified: true,
        status: 'ok',
        data: normalizedRaw,
        name: fullName,
        gender,
        dob,
        masked_aadhaar: maskedAadhaar,
        father_name: careOf,
        address,
        profile_image: profileImage,
        message: 'Aadhaar verified successfully via Cashfree DigiLocker.',
      };
    }

    const creds = requireDigilockerCredentials();
    const payload = {
      ...creds,
      methodName: 'fetchDetails',
      client_id: clientId,
    };

    let resp;
    try {
      resp = await axios.post(`${DIGILOCKER_BASE}${DIGILOCKER_ENDPOINT}`, payload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 30_000,
      });
    } catch (err: any) {
      const msg =
        err.response?.data?.status?.message ||
        err.response?.data?.message ||
        'DigiLocker verification incomplete or not yet authorized.';
      throw new BadRequestError(msg);
    }

    const data = resp.data;
    if (!data?.success && data?.status?.code !== 200) {
      throw new BadRequestError(data?.status?.message ?? 'DigiLocker fetch failed.');
    }

    const d = data.data ?? {};
    const xml = d?.aadhaar_xml_data ?? {};
    const meta = d?.digilocker_metadata ?? {};
    const name = xml.full_name ?? meta.name ?? '';

    if (!name && !xml.masked_aadhaar) {
      throw new BadRequestError(
        'DigiLocker authorization pending. Please complete login in the popup window.',
      );
    }

    await verificationRepository.upsertDigilocker(profileId, {
      clientId: d.client_id ?? clientId,
      name: xml.full_name ?? meta.name ?? '',
      gender: xml.gender ?? meta.gender ?? '',
      dob: xml.dob ?? meta.dob ?? '',
      careOf: xml.care_of ?? '',
      yob: xml.yob ?? '',
      zip: xml.zip ?? '',
      masked_aadhaar: xml.masked_aadhaar ?? '',
      fullAddress: xml.full_address ?? '',
      father_name: xml.father_name ?? '',
      profileImage: xml.profile_image ?? '',
      xml_url: d.xml_url ?? '',
      rawData: d,
    });

    await verificationRepository.upsertKyc(userId, {
      aadharVerified: true,
      aadhar_number: xml.masked_aadhaar ?? '',
      aadharRawData: d,
      fullName: xml.full_name ?? meta.name ?? '',
      dob: normalizeDobIso(xml.dob ?? meta.dob ?? ''),
      gender: xml.gender ?? meta.gender ?? '',
      address: xml.address ?? {},
    });

    await this.markCustomerAadhaarSynced(userId);

    await auditLogService.log({
      userId,
      action: 'DIGILOCKER_AADHAAR_VERIFIED',
      entity: 'customer_kyc',
      metadata: { masked_aadhaar: xml.masked_aadhaar, provider: 'IDSPAY' },
    });

    return {
      verified: true,
      status: 'ok',
      data: d,
      name: xml.full_name ?? meta.name ?? '',
      gender: xml.gender ?? meta.gender ?? '',
      dob: normalizeDobIso(xml.dob ?? meta.dob ?? ''),
      masked_aadhaar: xml.masked_aadhaar ?? '',
      father_name: xml.father_name ?? '',
      address: xml.address ?? {},
      profile_image: xml.profile_image ?? '',
      message: 'Aadhaar verified successfully via DigiLocker.',
    };
  }

  async getAadhaarStatus(userId: string) {
    let user = verificationRepository.findUserByIdLocal(userId);
    if (!user) {
      user = await verificationRepository.findUserById(userId);
    }
    if (!user) throw new NotFoundError('User not found');

    const profileId = user.profiles?.id ?? user.id;
    const [kyc, digilocker] = await Promise.all([
      verificationRepository.findKycByUserId(userId),
      profileId
        ? verificationRepository.findDigilockerByProfileId(profileId)
        : Promise.resolve(null),
    ]);

    return {
      aadhaarVerified: Boolean(kyc?.aadharVerified),
      masked_aadhaar:
        kyc?.masked_aadhaar ?? kyc?.aadhar_number ?? digilocker?.masked_aadhaar ?? null,
      name: kyc?.fullName ?? digilocker?.name ?? null,
      gender: kyc?.gender ?? digilocker?.gender ?? null,
      dob: kyc?.dob ?? digilocker?.dob ?? null,
      client_id: digilocker?.clientId ?? null,
      profileImage: digilocker?.profileImage ?? null,
    };
  }

  async verifyPanAndCreditScore(userId: string, payload: any) {
    const user = await verificationRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');

    const kyc = await verificationRepository.findKycByUserId(userId);
    if (!kyc?.aadharVerified) {
      throw new BadRequestError('Aadhaar must be verified before verifying PAN.');
    }

    if (kyc.pan_verified) {
      return {
        alreadyVerified: true as const,
        verified: true as const,
        score: Number(kyc.cibil_score ?? 0),
        message: 'PAN is already verified for this account.',
        data: null,
        nextStep: 'BANK_VERIFICATION' as const,
      };
    }

    const { mobile_no, pan: rawPan, first_name, last_name, dob } = payload;
    if (!rawPan) {
      throw new BadRequestError('PAN is required.');
    }
    const pan = normalizePan(String(rawPan));
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) {
      throw new BadRequestError('Enter a valid PAN in the format ABCDE1234F.');
    }

    const panHash = hashPan(pan);
    const taken = await panVerificationRepository.findVerifiedByHash(panHash, userId);
    if (taken) {
      throw new ConflictError('This PAN is already linked to another account.');
    }

    const provider = resolveKycProvider();
    const enteredName = [first_name, last_name].filter(Boolean).join(' ').trim();
    const fullName = enteredName || String(kyc.fullName ?? user.fullName ?? '').trim();

    if (provider === 'cashfree') {
      const cfResponse: any = await verifyCashfreePan({ pan, name: fullName });
      const valid =
        cfResponse?.valid === true ||
        String(cfResponse?.valid ?? cfResponse?.pan_status ?? '').toUpperCase() === 'VALID' ||
        String(cfResponse?.valid ?? '').toLowerCase() === 'true';

      if (!valid) {
        throw new BadRequestError(
          cfResponse?.message || 'PAN could not be verified. Please check your PAN number.',
          { code: 'PAN_INVALID' },
        );
      }

      if (!isPanNameMatchAcceptable(cfResponse)) {
        throw new BadRequestError(
          'PAN registered name does not sufficiently match your verified name.',
          { code: 'PAN_NAME_MISMATCH' },
        );
      }

      // Optional Experian enrichment when IDSPay credentials are also present;
      // never blocks Cashfree PAN verification if Experian is unconfigured or unavailable.
      let score = 0;
      let experianData: any = null;
      if (hasIdspayCredentials()) {
        try {
          const creds = requireDigilockerCredentials();
          const expResp = await axios.post(
            'https://javabackend.idspay.in/api/v1/prod/srv2/credit-report/experian',
            {
              ...creds,
              mobile_no: mobile_no ? String(mobile_no).replace(/\D/g, '').slice(-10) : '',
              pan,
              first_name: first_name || fullName.split(/\s+/)[0] || '',
              last_name: last_name || fullName.split(/\s+/).slice(1).join(' ') || '',
              dob: dob || kyc.dob || '',
            },
            { headers: { 'Content-Type': 'application/json' }, timeout: 20_000 },
          );
          const expBody = expResp.data;
          const ok =
            expBody?.status?.code === 200 ||
            expBody?.statuscode === '200' ||
            expBody?.statusCode === 200 ||
            expBody?.status === true;
          if (ok) {
            const findScore = (obj: any): string | null => {
              if (!obj || typeof obj !== 'object') return null;
              if (obj.BureauScore) return String(obj.BureauScore);
              for (const key in obj) {
                const found = findScore(obj[key]);
                if (found) return found;
              }
              return null;
            };
            const extracted = findScore(expBody.data?.result_json) || expBody.data?.BureauScore || '0';
            const parsed = parseInt(extracted, 10);
            if (Number.isFinite(parsed) && parsed > 0) score = parsed;
            experianData = expBody.data ?? expBody;
          }
        } catch (err) {
          console.warn('[KYC] Optional Experian lookup skipped after Cashfree PAN verify:', (err as Error).message);
        }
      }

      const referenceId = String(cfResponse?.reference_id ?? cfResponse?.ref_id ?? '');
      const maskedPan = maskPan(pan);
      const registeredName = String(cfResponse?.registered_name ?? cfResponse?.name ?? fullName).trim();
      const dobIso = normalizeDobIso(dob || kyc.dob || '1990-01-01');
      const parsedDob = /^\d{4}-\d{2}-\d{2}$/.test(dobIso)
        ? new Date(`${dobIso}T00:00:00.000Z`)
        : new Date('1990-01-01T00:00:00.000Z');

      await verificationRepository.upsertKyc(userId, {
        pan_verified: true,
        panNumber: pan,
        masked_pan: maskedPan,
        panVerificationReferenceId: referenceId,
        panProvider: 'CASHFREE',
        panRawData: cfResponse,
        cibil_score: score,
        ...(experianData ? { experianRawData: experianData } : {}),
      });

      await panVerificationRepository.create({
        userId,
        panNumberMasked: maskedPan,
        panHash,
        fullName: registeredName || fullName,
        dateOfBirth: parsedDob,
        status: 'VERIFIED',
        verifiedAt: new Date(),
      });

      await panVerificationRepository.markUserPanVerified(userId);
      await panVerificationRepository.upsertCustomerPanVerified(userId);

      await auditLogService.log({
        userId,
        action: 'PAN_VERIFIED',
        entity: 'customer_kyc',
        metadata: { panNumberMasked: maskedPan, provider: 'CASHFREE', referenceId },
      });

      return {
        verified: true,
        score,
        panNumberMasked: maskedPan,
        registeredName,
        provider: 'cashfree' as const,
        message: score > 0
          ? 'PAN verified via Cashfree and credit score fetched successfully.'
          : 'PAN verified successfully via Cashfree.',
        data: {
          ...(experianData ?? {}),
          registered_name: registeredName,
          pan_status: cfResponse?.pan_status ?? 'VALID',
          reference_id: referenceId,
          BureauScore: score,
        },
        nextStep: 'BANK_VERIFICATION' as const,
      };
    }

    const creds = requireDigilockerCredentials();
    const requestPayload = {
      ...creds,
      mobile_no: mobile_no ? String(mobile_no).replace(/\D/g, '').slice(-10) : '',
      pan,
      first_name,
      last_name,
      dob,
    };

    let resp;
    try {
      const endpoint =
        'https://javabackend.idspay.in/api/v1/prod/srv2/credit-report/experian';
      resp = await axios.post(endpoint, requestPayload, {
        headers: { 'Content-Type': 'application/json' },
        timeout: 30_000,
      });
    } catch (err: any) {
      throw new BadRequestError(err.response?.data?.message ?? 'Experian API failed');
    }

    const data = resp.data;
    const isSuccess =
      data?.status?.code === 200 ||
      data?.statuscode === '200' ||
      data?.statusCode === 200 ||
      data?.status === true;

    if (!isSuccess) {
      const errorMessage =
        data?.statusMessage || data?.message || data?.status?.message || 'Verification failed';
      throw new BadRequestError(`Experian Error: ${errorMessage}`);
    }

    const findScore = (obj: any): string | null => {
      if (!obj || typeof obj !== 'object') return null;
      if (obj.BureauScore) return String(obj.BureauScore);
      for (const key in obj) {
        const found = findScore(obj[key]);
        if (found) return found;
      }
      return null;
    };

    const extractedScore = findScore(data.data?.result_json) || data.data?.BureauScore || '0';
    const score = parseInt(extractedScore, 10);

    await verificationRepository.upsertKyc(userId, {
      pan_verified: true,
      panNumber: pan,
      masked_pan: maskPan(pan),
      panProvider: 'IDSPAY_EXPERIAN',
      cibil_score: score,
      experianRawData: data,
    });

    // Keep bank-verification gates in sync (they read users/customerVerification.panVerified).
    await panVerificationRepository.markUserPanVerified(userId);
    await panVerificationRepository.upsertCustomerPanVerified(userId);

    return {
      verified: true,
      score,
      message: 'PAN verified and credit score fetched successfully.',
      data: data.data,
      nextStep: 'BANK_VERIFICATION' as const,
    };
  }

  /**
   * Mark KYC as complete for the self-service customer flow.
   * Called after the customer finishes Aadhaar + PAN + Bank steps.
   * Checks that all three verifications passed before setting kycCompleted.
   */
  async completeKyc(userId: string) {
    const user = await verificationRepository.findUserById(userId);
    if (!user) throw new NotFoundError('User not found');

    const kyc = await verificationRepository.findKycByUserId(userId);
    if (!kyc?.aadharVerified) {
      throw new BadRequestError('Aadhaar verification is required before completing KYC.');
    }
    if (!kyc?.pan_verified) {
      throw new BadRequestError('PAN verification is required before completing KYC.');
    }

    // Bank verification is stored on customerVerification / users, not customer_kyc
    const customer = await jsonDb.findOneFromMongo('customerVerification', { userId });
    const userRow = verificationRepository.findUserByIdLocal(userId);
    const documentsUploaded = Boolean(
      kyc?.documentsUploaded ||
      customer?.documentsUploaded ||
      (kyc?.aadhaarFrontImage && kyc?.aadhaarBackImage && kyc?.panCardImage),
    );
    if (!documentsUploaded) {
      throw new BadRequestError('Aadhaar and PAN document photos are required before completing KYC.');
    }

    const bankVerified = Boolean(
      customer?.bankVerified || userRow?.bankVerified || user?.bankVerified,
    );
    if (!bankVerified) {
      throw new BadRequestError('Bank account verification is required before completing KYC.');
    }

    const faceVerified = Boolean(kyc?.face_verified || customer?.faceVerified || userRow?.faceVerified);
    if (!faceVerified) {
      throw new BadRequestError('Face liveness verification is required before completing KYC.');
    }

    const kycFeeStatus = await paymentService.getKycFeeStatus(userId);
    if (!kycFeeStatus.paid) {
      throw new BadRequestError('KYC verification fee of ₹399 must be paid before completing KYC.', {
        code: 'KYC_FEE_REQUIRED',
        amount: 399,
      });
    }

    if (kyc.kycCompleted) {
      return {
        alreadyCompleted: true,
        kycCompleted: true,
        kycCompletedAt: kyc.kycCompletedAt,
        message: 'KYC is already marked as completed.',
      };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    await verificationRepository.upsertKyc(userId, {
      kycCompleted: true,
      kycCompletedAt: now,
    });

    await jsonDb.updateAwaited('users', { id: userId }, {
      aadhaarVerified: true,
      panVerified: true,
      bankVerified: true,
      kycCompleted: true,
      kyc_status: 'verified',
      kyc_verified_at: nowIso,
    });
    await jsonDb.updateAwaited('profiles', { id: userId }, {
      kyc_status: 'verified',
      kyc_verified_at: nowIso,
    });
    await jsonDb.updateAwaited('customerVerification', { userId }, {
      mobileVerified: true,
      aadhaarVerified: true,
      panVerified: true,
      bankVerified: true,
      kycCompleted: true,
      verificationStatus: 'COMPLETED',
    });

    await auditLogService.log({
      userId,
      action: 'KYC_COMPLETED',
      entity: 'customer_kyc',
      metadata: { completedAt: nowIso },
    });

    return {
      kycCompleted: true,
      kycCompletedAt: nowIso,
      message: 'KYC completed successfully.',
    };
  }

  async getDocumentPhotos(userId: string) {
    const kyc = await verificationRepository.findKycByUserId(userId);
    const documentsUploaded = Boolean(
      kyc?.documentsUploaded ||
      (kyc?.aadhaarFrontImage && kyc?.aadhaarBackImage && kyc?.panCardImage),
    );
    return {
      documentsUploaded,
      documentsUploadedAt: kyc?.documentsUploadedAt ?? null,
      aadhaarFrontImage: kyc?.aadhaarFrontImage ?? null,
      aadhaarBackImage: kyc?.aadhaarBackImage ?? null,
      panCardImage: kyc?.panCardImage ?? null,
    };
  }

  async uploadDocumentPhotos(
    userId: string,
    input: {
      aadhaarFrontImage?: string;
      aadhaarBackImage?: string;
      panCardImage?: string;
    },
  ) {
    const normalizeImg = (raw: unknown, label: string): string => {
      const str = String(raw ?? '').trim();
      if (!str) {
        throw new BadRequestError(`${label} photo is required.`);
      }
      const mimeMatch = str.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,/i);
      const base64Body = stripImageDataUri(str);
      const buf = Buffer.from(base64Body, 'base64');
      if (buf.length < 1024) {
        throw new BadRequestError(`${label} photo is invalid or too small. Please upload a clear image.`);
      }
      if (buf.length > 5 * 1024 * 1024) {
        throw new BadRequestError(`${label} photo exceeds 5 MB limit. Please upload a smaller image.`);
      }
      const mime = mimeMatch ? mimeMatch[1].toLowerCase().replace('image/jpg', 'image/jpeg') : 'image/jpeg';
      return `data:${mime};base64,${base64Body}`;
    };

    const aadhaarFrontImage = normalizeImg(input.aadhaarFrontImage, 'Aadhaar front');
    const aadhaarBackImage = normalizeImg(input.aadhaarBackImage, 'Aadhaar back');
    const panCardImage = normalizeImg(input.panCardImage, 'PAN card');

    const now = new Date();
    await verificationRepository.upsertKyc(userId, {
      documentsUploaded: true,
      documentsUploadedAt: now,
      aadhaarFrontImage,
      aadhaarBackImage,
      panCardImage,
    });

    await Promise.all([
      jsonDb.updateAwaited('users', { id: userId }, { documentsUploaded: true }).catch(() => undefined),
      jsonDb.updateAwaited('customerVerification', { userId }, { documentsUploaded: true }).catch(() => undefined),
    ]);

    await auditLogService.log({
      userId,
      action: 'KYC_DOCUMENTS_UPLOADED',
      entity: 'customer_kyc',
      metadata: {
        uploadedAt: now.toISOString(),
        hasAadhaarFront: true,
        hasAadhaarBack: true,
        hasPanCard: true,
      },
    });

    return {
      documentsUploaded: true,
      documentsUploadedAt: now.toISOString(),
      message: 'Aadhaar front, Aadhaar back, and PAN card photos uploaded successfully.',
    };
  }

  async verifyFaceLiveness(userId: string, capturedImage: string) {
    const raw = String(capturedImage ?? '').trim();
    if (!raw) {
      throw new BadRequestError('A live selfie image is required for face liveness verification.');
    }

    const mimeMatch = raw.match(/^data:(image\/(?:jpeg|jpg|png));base64,/i);
    const contentType = mimeMatch ? mimeMatch[1].toLowerCase().replace('image/jpg', 'image/jpeg') : 'image/jpeg';
    const ext = contentType === 'image/png' ? 'png' : 'jpg';
    const base64Body = stripImageDataUri(raw);
    const imageBuffer = Buffer.from(base64Body, 'base64');

    if (imageBuffer.length < 1024) {
      throw new BadRequestError('Captured selfie is invalid or too small. Please retake your photo.');
    }
    if (imageBuffer.length > 10 * 1024 * 1024) {
      throw new BadRequestError('Selfie image is too large (max 10 MB). Please retake your photo.');
    }

    const cleanUid = userId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 16) || 'user';
    const verificationId = `liveness_${cleanUid}_${Date.now()}`.slice(0, 50);

    const cfRes = await verifyCashfreeFaceLiveness({
      verificationId,
      imageBuffer,
      filename: `selfie.${ext}`,
      contentType,
    });

    const status = String(cfRes?.status ?? '').toUpperCase();
    const isLive = cfRes?.liveness === true && (status === 'SUCCESS' || status === '');

    if (!isLive) {
      let reason = 'Face liveness check failed. Please retake your selfie in bright, even lighting.';
      if (status === 'FACE_NOT_DETECTED') {
        reason = 'No face detected. Position your face clearly inside the frame and try again.';
      } else if (status === 'MULTIPLE_FACES_DETECTED') {
        reason = 'Multiple faces detected. Make sure only your face is visible in the camera frame.';
      } else if (status === 'REAL_FACE_NOT_DETECTED') {
        reason = 'Live human face not detected. Please capture a real-time selfie directly from your camera (not a photo of a screen or print).';
      } else if (cfRes?.quality?.blur === true) {
        reason = 'Selfie appears blurry. Hold steady in good lighting and capture again.';
      } else if (cfRes?.face_occluded?.value === true) {
        reason = 'Your face appears partially covered. Remove any obstructions and try again.';
      } else if (cfRes?.eyes_open?.value === false) {
        reason = 'Please keep your eyes open and look directly at the camera.';
      } else if (cfRes?.message) {
        reason = String(cfRes.message);
      }

      throw new BadRequestError(reason, {
        code: status || 'FACE_LIVENESS_FAILED',
        liveness: Boolean(cfRes?.liveness),
        livenessScore: cfRes?.liveness_score ?? null,
        quality: cfRes?.quality ?? null,
        pose: cfRes?.pose ?? null,
      });
    }

    const rawScore = Number(cfRes?.liveness_score ?? 1);
    const scorePercent = Number.isFinite(rawScore)
      ? rawScore <= 1
        ? Math.round(rawScore * 100)
        : Math.round(rawScore)
      : 100;

    await verificationRepository.upsertKyc(userId, {
      face_verified: true,
      faceMatchScore: scorePercent,
      faceRawData: cfRes,
    });

    await Promise.all([
      jsonDb.updateAwaited('users', { id: userId }, { faceVerified: true }).catch(() => undefined),
      jsonDb.updateAwaited('customerVerification', { userId }, { faceVerified: true }).catch(() => undefined),
    ]);

    await auditLogService.log({
      userId,
      action: 'FACE_LIVENESS_VERIFIED',
      entity: 'customer_kyc',
      metadata: {
        provider: 'CASHFREE',
        verificationId,
        referenceId: cfRes?.reference_id ?? null,
        livenessScore: rawScore,
        scorePercent,
      },
    });

    return {
      verified: true,
      liveness: true,
      livenessScore: rawScore,
      score: scorePercent,
      referenceId: cfRes?.reference_id ?? null,
      verificationId,
      quality: cfRes?.quality ?? null,
      pose: cfRes?.pose ?? null,
      provider: 'cashfree' as const,
      message: 'Face liveness verified successfully via Cashfree.',
    };
  }

  async verifyFaceMatch(userId: string, capturedImage: string) {
    if (resolveKycProvider() === 'cashfree') {
      return this.verifyFaceLiveness(userId, capturedImage);
    }

    const kyc = await verificationRepository.findKycByUserId(userId);
    if (!kyc || !kyc.aadharRawData) {
      throw new BadRequestError('Aadhaar verification must be completed first.');
    }

    const d: any = kyc.aadharRawData;
    const aadhaarPhoto =
      d?.aadhaar_xml_data?.profile_image || d?.digilocker_metadata?.profile_image;
    if (!aadhaarPhoto) {
      throw new BadRequestError('No photo found in Aadhaar data.');
    }

    const cleanCaptured = stripImageDataUri(capturedImage);
    const cleanAadhaar = stripImageDataUri(aadhaarPhoto);
    const creds = requireDigilockerCredentials();

    const form = buildFaceMatchFormData({
      ...creds,
      personBase64: cleanCaptured,
      cardBase64: cleanAadhaar,
    });

    let resp;
    try {
      resp = await axios.post(FACE_MATCH_ENDPOINT, form, {
        headers: form.getHeaders(),
        timeout: 45_000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });
    } catch (err: any) {
      throw new BadRequestError(extractIdsPayErrorMessage(err));
    }

    const data = resp.data;
    // IDSPay may return either legacy flat flags or { status: { code, type }, data: { is_same_face... } }.
    const providerOk =
      data?.status === 'success' ||
      data?.statusCode === '200' ||
      data?.status?.code === 200 ||
      String(data?.status?.type || '').toLowerCase() === 'success';
    if (!providerOk) {
      throw new BadRequestError(
        data?.status?.message || data?.message || 'Failed to verify face',
      );
    }

    // Multipart IDSPay responses nest match fields under `data`; keep `result` for legacy shape.
    const result = data?.result ?? data?.data;
    if (!result?.is_same_face) {
      throw new BadRequestError('Face mismatch. Please try again in better lighting.');
    }

    await verificationRepository.upsertKyc(userId, {
      face_verified: true,
      faceMatchScore: result.same_face_confidence,
      faceRawData: data,
    });

    return {
      verified: true,
      score: result.same_face_confidence,
      message: 'Face verified successfully',
    };
  }
}

export const verificationService = new VerificationService();
