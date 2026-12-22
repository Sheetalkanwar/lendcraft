import { AdminAssistedKycState } from './admin-assisted-kyc.service';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const isImageUrl = (url: string): boolean => {
  const lower = url.toLowerCase();
  return (
    lower.startsWith('data:image/') ||
    /\.(png|jpe?g|webp|gif|bmp)(\?|$)/i.test(lower) ||
    lower.includes('/uploads/')
  );
};

export function buildCompleteKycHtml(state: AdminAssistedKycState): string {
  const { user, kyc } = state;
  const aadhaar = kyc.aadhaar;
  const pan = kyc.pan;
  const bank = kyc.bank;
  const payment = kyc.payment;
  const docs = kyc.documents ?? [];

  const photoSrc = aadhaar?.profileImage
    ? aadhaar.profileImage.startsWith('data:') || aadhaar.profileImage.startsWith('http')
      ? aadhaar.profileImage
      : `data:image/jpeg;base64,${aadhaar.profileImage}`
    : '';

  const docsHtml =
    docs.length > 0
      ? docs
          .map((doc) => {
            const safeUrl = escapeHtml(doc.url);
            const safeLabel = escapeHtml(doc.label);
            const preview =
              doc.kind === 'image' || isImageUrl(doc.url)
                ? `<div style="margin-top:8px;"><img src="${safeUrl}" alt="${safeLabel}" style="max-width:100%;max-height:240px;border-radius:8px;border:1px solid #cbd5e1;object-fit:contain;" /></div>`
                : '';
            return `<div class="doc-card">
              <div class="doc-head">
                <strong>${safeLabel}</strong>
                <span style="display:flex;gap:10px;">
                  <a href="${safeUrl}" target="_blank" rel="noopener">Open</a>
                  <a href="${safeUrl}" download="${escapeHtml(doc.label.toLowerCase().replace(/[^a-z0-9]+/g, '-'))}">Download</a>
                </span>
              </div>
              ${preview}
            </div>`;
          })
          .join('')
      : '<p style="color:#64748b;margin:0;">No uploaded documents recorded.</p>';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>LendCraft Complete KYC — ${escapeHtml(user.name || user.mobile)}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:28px;}
    .sheet{max-width:860px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:14px;padding:28px;box-shadow:0 8px 28px rgba(15,23,42,.08);}
    .head{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:1px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px;gap:16px;}
    .badge{padding:5px 12px;border-radius:999px;font-size:12px;font-weight:700;text-transform:uppercase;}
    .badge-ok{background:#dcfce7;color:#166534;}
    .badge-pending{background:#fef3c7;color:#92400e;}
    .section{margin-top:20px;}
    .section h3{font-size:14px;text-transform:uppercase;letter-spacing:.04em;color:#475569;margin:0 0 10px;}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
    .field{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;}
    .field small{display:block;color:#64748b;font-size:11px;text-transform:uppercase;margin-bottom:4px;}
    .field strong{font-size:14px;word-break:break-word;}
    .full{grid-column:1/-1;}
    .docs{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
    .doc-card{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;}
    .doc-head{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:13px;}
    .actions{margin-top:24px;display:flex;gap:10px;}
    @media print{.actions{display:none;}body{background:#fff;padding:0;}.sheet{box-shadow:none;border:0;}}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div style="display:flex;gap:16px;align-items:center;">
        ${photoSrc ? `<img src="${escapeHtml(photoSrc)}" alt="Customer Photo" style="width:72px;height:84px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;" />` : ''}
        <div>
          <h2 style="margin:0;">LendCraft — Complete Customer KYC Dossier</h2>
          <div style="color:#475569;margin-top:4px;"><strong>${escapeHtml(user.name || 'Customer')}</strong> · ${escapeHtml(user.mobile || '—')} · ${escapeHtml(user.email || '—')}</div>
          <div style="color:#64748b;font-size:12px;margin-top:4px;">Customer ID: ${escapeHtml(user.id)} · Generated: ${escapeHtml(new Date().toISOString())}</div>
        </div>
      </div>
      <span class="badge ${kyc.status === 'verified' ? 'badge-ok' : 'badge-pending'}">${escapeHtml(kyc.status || 'pending')}</span>
    </div>

    <div class="section">
      <h3>1. Aadhaar Verification</h3>
      <div class="grid">
        <div class="field"><small>Status</small><strong>${escapeHtml(aadhaar?.status || 'NOT_STARTED')}</strong></div>
        <div class="field"><small>Masked Aadhaar</small><strong>${escapeHtml(aadhaar?.maskedAadhaar || '—')}</strong></div>
        <div class="field"><small>Full Name</small><strong>${escapeHtml(aadhaar?.fullName || '—')}</strong></div>
        <div class="field"><small>DOB / Gender</small><strong>${escapeHtml([aadhaar?.dob, aadhaar?.gender].filter(Boolean).join(' · ') || '—')}</strong></div>
        <div class="field"><small>Care Of</small><strong>${escapeHtml(aadhaar?.careOf || '—')}</strong></div>
        <div class="field"><small>Reference / Verification ID</small><strong>${escapeHtml(aadhaar?.referenceId || aadhaar?.verificationId || '—')}</strong></div>
        <div class="field full"><small>Address</small><strong>${escapeHtml(aadhaar?.address || '—')}</strong></div>
      </div>
    </div>

    <div class="section">
      <h3>2. PAN Verification</h3>
      <div class="grid">
        <div class="field"><small>Status</small><strong>${escapeHtml(pan?.status || 'NOT_STARTED')}</strong></div>
        <div class="field"><small>Masked PAN</small><strong>${escapeHtml(pan?.maskedPan || '—')}</strong></div>
        <div class="field"><small>Registered Name</small><strong>${escapeHtml(pan?.registeredName || '—')}</strong></div>
        <div class="field"><small>Name Match</small><strong>${escapeHtml(pan?.nameMatchResult || '—')}${pan?.nameMatchScore != null ? ` (${pan.nameMatchScore}%)` : ''}</strong></div>
      </div>
    </div>

    <div class="section">
      <h3>3. Bank Verification</h3>
      <div class="grid">
        <div class="field"><small>Status</small><strong>${escapeHtml(bank?.status || 'NOT_STARTED')}</strong></div>
        <div class="field"><small>Account Number</small><strong>${escapeHtml(bank?.accountMasked || '—')}</strong></div>
        <div class="field"><small>Account Holder</small><strong>${escapeHtml(bank?.accountHolderName || bank?.bankRegisteredName || '—')}</strong></div>
        <div class="field"><small>Bank / IFSC</small><strong>${escapeHtml([bank?.bankName, bank?.ifsc].filter(Boolean).join(' · ') || '—')}</strong></div>
      </div>
    </div>

    <div class="section">
      <h3>4. KYC Fee Payment</h3>
      <div class="grid">
        <div class="field"><small>Status</small><strong>${escapeHtml(payment?.status || 'NOT_STARTED')}</strong></div>
        <div class="field"><small>Amount</small><strong>₹${escapeHtml(payment?.amount ?? state.feeAmount)}</strong></div>
        <div class="field"><small>Reference / Link ID</small><strong>${escapeHtml(payment?.paymentReference || payment?.linkId || '—')}</strong></div>
        <div class="field"><small>Paid At</small><strong>${escapeHtml(payment?.paidAt || '—')}</strong></div>
      </div>
    </div>

    <div class="section">
      <h3>5. Submitted Documents (${docs.length})</h3>
      <div class="docs">${docsHtml}</div>
    </div>

    <div class="actions">
      <button onclick="window.print()" style="padding:10px 16px;border:0;border-radius:8px;background:#1570ef;color:#fff;font-weight:600;cursor:pointer;">Print / Save as PDF</button>
    </div>
  </div>
</body>
</html>`;
}

export function openCompleteKycDocument(state: AdminAssistedKycState): void {
  const html = buildCompleteKycHtml(state);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function downloadCompleteKycDocument(state: AdminAssistedKycState): void {
  const html = buildCompleteKycHtml(state);
  const slug = (state.user.name || state.user.mobile || state.user.id || 'customer')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `complete-kyc-${slug || 'customer'}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function buildAadhaarDocumentHtml(state: AdminAssistedKycState): string | null {
  const aadhaar = state.kyc.aadhaar;
  if (aadhaar?.status !== 'VERIFIED') return null;
  const photoBlock = aadhaar.profileImage
    ? `<img src="${escapeHtml(aadhaar.profileImage.startsWith('data:') || aadhaar.profileImage.startsWith('http') ? aadhaar.profileImage : `data:image/jpeg;base64,${aadhaar.profileImage}`)}" alt="Aadhaar Photo" style="width:96px;height:112px;object-fit:cover;border-radius:10px;border:1px solid #cbd5e1;" />`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>LendCraft Verified Aadhaar — ${escapeHtml(aadhaar.fullName || state.user.name)}</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:32px;}
    .sheet{max-width:720px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:14px;padding:28px;box-shadow:0 8px 28px rgba(15,23,42,.08);}
    .head{display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #e2e8f0;padding-bottom:16px;margin-bottom:20px;}
    .badge{background:#dcfce7;color:#166534;padding:5px 12px;border-radius:999px;font-size:12px;font-weight:700;}
    .top{display:flex;gap:20px;align-items:center;margin-bottom:20px;}
    .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;}
    .field{background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;padding:12px;}
    .field small{display:block;color:#64748b;font-size:11px;text-transform:uppercase;margin-bottom:4px;}
    .field strong{font-size:14px;word-break:break-word;}
    .full{grid-column:1/-1;}
    .actions{margin-top:20px;display:flex;gap:10px;}
    @media print{.actions{display:none;}body{background:#fff;padding:0;}.sheet{box-shadow:none;border:0;}}
  </style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div><h2 style="margin:0;">LendCraft — Verified Aadhaar Document</h2><small style="color:#64748b;">DigiLocker / Cashfree Secure ID</small></div>
      <span class="badge">VERIFIED</span>
    </div>
    <div class="top">
      ${photoBlock}
      <div>
        <div style="font-size:18px;font-weight:700;">${escapeHtml(aadhaar.fullName || state.user.name || 'Customer')}</div>
        <div style="color:#475569;margin-top:4px;">Masked Aadhaar: <strong>${escapeHtml(aadhaar.maskedAadhaar || '—')}</strong></div>
        <div style="color:#64748b;font-size:12px;margin-top:6px;">Reference ID: ${escapeHtml(aadhaar.referenceId || aadhaar.verificationId || '—')}</div>
        <div style="color:#64748b;font-size:12px;margin-top:2px;">Consented At: ${escapeHtml(aadhaar.consentedAt || '—')}</div>
      </div>
    </div>
    <div class="grid">
      <div class="field"><small>Date of Birth</small><strong>${escapeHtml(aadhaar.dob || '—')}</strong></div>
      <div class="field"><small>Gender</small><strong>${escapeHtml(aadhaar.gender || '—')}</strong></div>
      <div class="field"><small>Care Of</small><strong>${escapeHtml(aadhaar.careOf || '—')}</strong></div>
      <div class="field"><small>Customer Mobile</small><strong>${escapeHtml(state.user.mobile || '—')}</strong></div>
      <div class="field full"><small>Address</small><strong>${escapeHtml(aadhaar.address || '—')}</strong></div>
    </div>
    <div class="actions">
      <button onclick="window.print()" style="padding:10px 16px;border:0;border-radius:8px;background:#1570ef;color:#fff;font-weight:600;cursor:pointer;">Print / Save as PDF</button>
    </div>
  </div>
</body>
</html>`;
}

export function downloadAadhaarHtmlDocument(state: AdminAssistedKycState): void {
  const html = buildAadhaarDocumentHtml(state);
  if (!html) return;
  const slug = (state.user.name || state.user.mobile || state.user.id || 'customer')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `aadhaar-verified-${slug || 'kyc'}.html`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
