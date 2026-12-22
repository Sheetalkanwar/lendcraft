import { Router } from 'express';
import { createRateLimiter } from '../../../common/middleware/rate-limiter';
import { authenticate } from '../../../common/middleware/authenticate';
import { asyncHandler } from '../../../common/utils/async-handler';
import { env } from '../../../config/env';
import { verificationController } from '../controller/verification.controller';
import { verificationService } from '../service/verification.service';
import { adminAssistedKycController } from '../../admin/kyc/admin-assisted-kyc.controller';

const verificationRateLimiter = createRateLimiter({
  max: env.VERIFICATION_RATE_LIMIT_MAX,
  message: {
    success: false,
    message: 'Too many verification requests. Please try again later.',
    code: 'TOO_MANY_REQUESTS',
  },
});

const kycRateLimiter = createRateLimiter({
  max: env.NODE_ENV === 'production' ? 60 : 120,
  windowMs: 60_000,
  message: {
    success: false,
    message: 'Too many KYC requests. Please wait a minute.',
    code: 'TOO_MANY_REQUESTS',
  },
});

export const verificationRouter = Router();

verificationRouter.post(
  '/cashfree-webhook',
  asyncHandler(adminAssistedKycController.digiLockerWebhook),
);

verificationRouter.get('/digilocker-callback', async (req, res) => {
  const rawClientId =
    typeof req.query['client_id'] === 'string'
      ? req.query['client_id']
      : typeof req.query['verification_id'] === 'string'
        ? req.query['verification_id']
        : '';
  const clientId = rawClientId.trim();
  if (clientId) {
    await Promise.race([
      verificationService.completeDigilockerByClientId(clientId).catch(() => false),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
    ]);
  }
  const isApp = req.query['source'] === 'app';
  const appLink = isApp
    ? clientId
      ? `lendcraft://digilocker-callback?client_id=${encodeURIComponent(clientId)}`
      : 'lendcraft://digilocker-callback'
    : '';
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Completing Verification — LendCraft</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #FFFFFF; color: #1F2937; }
    .card { padding: 32px 24px; text-align: center; max-width: 360px; width: 90%; }
    .spinner { width: 42px; height: 42px; border: 3.5px solid #FED7AA; border-top-color: #EA580C; border-radius: 50%; margin: 0 auto 18px; animation: spin 0.8s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .icon { width: 56px; height: 56px; border-radius: 50%; background: #DCFCE7; color: #16A34A; display: inline-flex; align-items: center; justify-content: center; font-size: 28px; margin-bottom: 16px; }
    h1 { font-size: 19px; margin: 0 0 8px; font-weight: 700; }
    p { font-size: 14px; color: #6B7280; margin: 0 0 20px; line-height: 1.5; }
    button, .btn { display: inline-block; box-sizing: border-box; text-decoration: none; background: #EA580C; color: #fff; border: none; border-radius: 12px; padding: 13px 20px; font-size: 15px; font-weight: 600; cursor: pointer; width: 100%; }
    .fallback { opacity: 0; pointer-events: none; transition: opacity 0.25s ease; }
    .fallback.show { opacity: 1; pointer-events: auto; }
  </style>
  ${isApp ? `<script>try { window.location.replace(${JSON.stringify(appLink)}); } catch (e) {}</script>` : ''}
</head>
<body>
  <div class="card">
    ${isApp
      ? `<div class="spinner"></div>
         <h1>Verifying Aadhaar…</h1>
         <p>Returning you cleanly to LendCraft Step 2…</p>
         <a id="app-return-btn" class="btn fallback" href="${appLink}">Continue in LendCraft</a>`
      : `<div class="icon">✓</div>
         <h1>DigiLocker Authorized!</h1>
         <p>Your Aadhaar verification is being processed. You can close this tab and return to LendCraft.</p>
         <button onclick="window.close()">Close &amp; Return to LendCraft</button>`}
  </div>
  <script>
    ${isApp
      ? `setTimeout(function () { try { window.location.href = ${JSON.stringify(appLink)}; } catch (e) {} }, 250);
         setTimeout(function () { var el = document.getElementById('app-return-btn'); if (el) el.classList.add('show'); }, 1100);`
      : 'setTimeout(function () { try { window.close(); } catch (e) {} }, 1200);'}
  </script>
</body>
</html>`);
});

verificationRouter.get('/face-camera', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Permissions-Policy', 'camera=(self)');
  res.setHeader('Cache-Control', 'no-store');
  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <title>Live Selfie Check — LendCraft</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: system-ui, -apple-system, sans-serif;
      background: #FFF8F0;
      color: #1A1A1A;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: space-between;
      padding: 20px 18px 28px;
    }
    .stage {
      width: 100%;
      max-width: 380px;
      display: flex;
      flex-direction: column;
      align-items: center;
      flex: 1;
      justify-content: center;
    }
    .frame {
      position: relative;
      width: 100%;
      max-width: 340px;
      aspect-ratio: 3 / 4;
      background: #111827;
      border-radius: 22px;
      overflow: hidden;
      box-shadow: 0 12px 30px rgba(0,0,0,0.14);
      border: 2px solid #FDBA74;
    }
    video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      transform: scaleX(-1);
      display: block;
    }
    .oval {
      position: absolute;
      left: 50%;
      top: 47%;
      width: 64%;
      height: 66%;
      transform: translate(-50%, -50%);
      border: 2.5px dashed rgba(255, 255, 255, 0.92);
      border-radius: 50%;
      box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.28);
      pointer-events: none;
    }
    .loading-state {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      color: #F9FAFB;
      background: #111827;
      font-size: 14px;
      gap: 12px;
      padding: 20px;
      text-align: center;
    }
    .spinner {
      width: 36px;
      height: 36px;
      border: 3px solid rgba(255,255,255,0.2);
      border-top-color: #EA580C;
      border-radius: 50%;
      animation: spin 0.8s linear infinite;
    }
    @keyframes spin { to { transform: rotate(360deg); } }
    .tip {
      margin: 14px 0 0;
      font-size: 13px;
      color: #6B7280;
      text-align: center;
      line-height: 1.45;
    }
    .controls {
      width: 100%;
      max-width: 340px;
      display: flex;
      flex-direction: column;
      gap: 10px;
      margin-top: 18px;
    }
    .btn {
      width: 100%;
      border: none;
      border-radius: 14px;
      padding: 15px 18px;
      font-size: 16px;
      font-weight: 700;
      cursor: pointer;
    }
    .btn-primary { background: #E85D04; color: #FFFFFF; }
    .btn-primary:disabled { opacity: 0.5; }
    .btn-secondary { background: #F5F0EA; color: #1A1A1A; border: 1px solid #E8E0D5; font-size: 14px; }
    .error-box {
      display: none;
      width: 100%;
      max-width: 340px;
      background: #FFFFFF;
      border: 1px solid #FECACA;
      border-radius: 18px;
      padding: 22px 18px;
      text-align: center;
    }
    .error-box h2 { margin: 0 0 8px; font-size: 17px; color: #DC2626; }
    .error-box p { margin: 0 0 16px; font-size: 14px; color: #4B5563; line-height: 1.5; }
    .hidden { display: none !important; }
  </style>
</head>
<body>
  <div class="stage">
    <div id="camera-frame" class="frame">
      <video id="faceVideo" autoplay playsinline muted></video>
      <div class="oval"></div>
      <div id="loading-overlay" class="loading-state">
        <div class="spinner"></div>
        <span>Starting front camera…</span>
      </div>
    </div>

    <div id="error-box" class="error-box">
      <h2>Unable to Start Camera</h2>
      <p id="error-msg">Please allow camera permission or upload a selfie photo from your gallery.</p>
      <div class="controls" style="margin-top:0;">
        <button type="button" class="btn btn-primary" onclick="startCamera()">Retry Camera</button>
        <button type="button" class="btn btn-secondary" onclick="chooseGallery()">Choose Photo from Gallery</button>
      </div>
    </div>

    <p id="tip-text" class="tip">
      Center your face inside the oval · Good lighting · Remove masks or sunglasses
    </p>
  </div>

  <div id="bottom-controls" class="controls">
    <button id="capture-btn" type="button" class="btn btn-primary" onclick="captureSelfie()" disabled>Capture Selfie</button>
    <button type="button" class="btn btn-secondary" onclick="cancelCamera()">Cancel</button>
  </div>

  <script>
    var mediaStream = null;
    var video = document.getElementById('faceVideo');
    var loadingOverlay = document.getElementById('loading-overlay');
    var captureBtn = document.getElementById('capture-btn');
    var errorBox = document.getElementById('error-box');
    var errorMsg = document.getElementById('error-msg');
    var cameraFrame = document.getElementById('camera-frame');
    var bottomControls = document.getElementById('bottom-controls');
    var tipText = document.getElementById('tip-text');

    function postToApp(payload) {
      try {
        if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
          window.ReactNativeWebView.postMessage(JSON.stringify(payload));
        }
      } catch (e) {}
    }

    function stopTracks() {
      if (mediaStream) {
        try {
          var tracks = mediaStream.getTracks();
          for (var i = 0; i < tracks.length; i++) {
            try { tracks[i].stop(); } catch (e) {}
          }
        } catch (e) {}
        mediaStream = null;
      }
      if (video) {
        try { video.srcObject = null; } catch (e) {}
      }
    }

    async function startCamera() {
      errorBox.style.display = 'none';
      cameraFrame.classList.remove('hidden');
      bottomControls.classList.remove('hidden');
      tipText.classList.remove('hidden');
      loadingOverlay.classList.remove('hidden');
      captureBtn.disabled = true;
      stopTracks();

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        showError('Live camera is unavailable in this view. You can upload a clear selfie from your gallery.');
        return;
      }

      try {
        mediaStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 720 } },
          audio: false
        });
        video.srcObject = mediaStream;
        await video.play();
        loadingOverlay.classList.add('hidden');
        captureBtn.disabled = false;
      } catch (err) {
        var name = String((err && err.name) || '');
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          showError('Camera permission was denied. Enable camera permission for LendCraft or choose a selfie photo from Gallery.');
        } else {
          showError('Could not start live camera on this device. You can retry or choose a selfie photo from Gallery.');
        }
      }
    }

    function showError(msg) {
      stopTracks();
      cameraFrame.classList.add('hidden');
      bottomControls.classList.add('hidden');
      tipText.classList.add('hidden');
      errorMsg.textContent = msg;
      errorBox.style.display = 'block';
    }

    function captureSelfie() {
      if (!video || captureBtn.disabled) return;
      captureBtn.disabled = true;
      var vw = video.videoWidth || 640;
      var vh = video.videoHeight || 480;
      var maxDim = 720;
      var scale = Math.min(1, maxDim / Math.max(vw, vh));
      var canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vw * scale));
      canvas.height = Math.max(1, Math.round(vh * scale));
      var ctx = canvas.getContext('2d');
      if (!ctx) {
        postToApp({ type: 'error', message: 'Unable to capture image from camera.' });
        return;
      }
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      var dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      stopTracks();
      postToApp({ type: 'selfie', dataUrl: dataUrl });
    }

    function cancelCamera() {
      stopTracks();
      postToApp({ type: 'cancel' });
    }

    function chooseGallery() {
      stopTracks();
      postToApp({ type: 'fallback_gallery' });
    }

    window.addEventListener('pagehide', stopTracks);
    window.addEventListener('beforeunload', stopTracks);
    startCamera();
  </script>
</body>
</html>`);
});

verificationRouter.use(authenticate);
verificationRouter.use(verificationRateLimiter);

// ── Overall status ──────────────────────────────────────────────────────────
verificationRouter.get('/status', asyncHandler(verificationController.getStatus));

// ── Mobile (already verified via OTP login) ─────────────────────────────────
verificationRouter.get('/mobile/status', asyncHandler(verificationController.getMobileStatus));
verificationRouter.post('/mobile/send-otp', asyncHandler(verificationController.sendMobileOtp));
verificationRouter.post('/mobile/verify-otp', asyncHandler(verificationController.verifyMobileOtp));

// ── Aadhaar via DigiLocker ──────────────────────────────────────────────────
verificationRouter.get('/aadhaar/status', asyncHandler(verificationController.getAadhaarStatus));

// Step 1: generate DigiLocker token & redirect URL
verificationRouter.post(
  '/aadhaar/digilocker/generate',
  kycRateLimiter,
  asyncHandler(verificationController.digilockerGenerate),
);

// Step 2: fetch Aadhaar details after user completes DigiLocker
verificationRouter.post(
  '/aadhaar/digilocker/fetch',
  kycRateLimiter,
  asyncHandler(verificationController.digilockerFetch),
);

// ── PAN & Experian Credit Report ───────────────────────────────────────────
verificationRouter.post(
  '/pan/experian-credit-report',
  kycRateLimiter,
  asyncHandler(verificationController.verifyPanAndCredit),
);

// ── Complete KYC (self-service) ─────────────────────────────────────────────
verificationRouter.post(
  '/complete',
  kycRateLimiter,
  asyncHandler(verificationController.completeKyc),
);

// ── Document Photos (Aadhaar Front, Aadhaar Back, PAN Card) ─────────────────
verificationRouter.get(
  '/documents',
  asyncHandler(verificationController.getDocuments),
);
verificationRouter.post(
  '/documents',
  kycRateLimiter,
  asyncHandler(verificationController.uploadDocuments),
);

// ── Face Liveness & Face Match ─────────────────────────────────────────────
verificationRouter.post(
  '/face-liveness',
  kycRateLimiter,
  asyncHandler(verificationController.faceLiveness),
);

verificationRouter.post(
  '/face-match',
  kycRateLimiter,
  asyncHandler(verificationController.faceMatch),
);

// Legacy stubs
verificationRouter.post('/aadhaar/send-otp', asyncHandler(verificationController.sendAadhaarOtp));
verificationRouter.post('/aadhaar/verify', asyncHandler(verificationController.verifyAadhaar));
