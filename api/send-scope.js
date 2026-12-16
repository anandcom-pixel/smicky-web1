// Serverless Function: /api/send-scope
// Sends Scope Builder and Direct Founder Channel enquiries via Gmail SMTP (Nodemailer)

import nodemailer from 'nodemailer';

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 2;
const MIN_FILL_TIME_MS = 3000;
const ipSubmissionLog = new Map();

function getClientIp(req) {
  const forwarded = req.headers && req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  if (Array.isArray(forwarded) && forwarded.length > 0) {
    return String(forwarded[0]).trim();
  }
  return (
    (req.headers && req.headers['x-real-ip']) ||
    (req.socket && req.socket.remoteAddress) ||
    'unknown'
  );
}

function checkIpRateLimit(ip) {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  for (const [key, timestamps] of ipSubmissionLog.entries()) {
    const active = timestamps.filter(ts => ts > cutoff);
    if (active.length === 0) {
      ipSubmissionLog.delete(key);
    } else {
      ipSubmissionLog.set(key, active);
    }
  }
  const recent = ipSubmissionLog.get(ip) || [];
  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + RATE_LIMIT_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSec };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordIpSubmission(ip) {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (ipSubmissionLog.get(ip) || []).filter(ts => ts > cutoff);
  recent.push(now);
  ipSubmissionLog.set(ip, recent);
}

function isTokenLikelyGibberish(rawToken, field) {
  const token = rawToken.replace(/^[^a-zA-Z0-9\u00C0-\uFFFF]+|[^a-zA-Z0-9\u00C0-\uFFFF]+$/g, '');
  if (!token) return false;
  if (/^https?:\/\//i.test(rawToken) || /^www\./i.test(rawToken) || rawToken.includes('@')) {
    return false;
  }
  // Skip non-ASCII scripts so international client names/notes aren't falsely flagged
  if (/[\u00C0-\u024F\u0400-\uFFFF]/.test(token)) {
    return false;
  }

  if (field === 'name') {
    const digitCount = (token.match(/\d/g) || []).length;
    if (token.length >= 6 && (digitCount >= 3 || /\d.*[a-zA-Z].*\d/.test(token))) {
      return true;
    }
  }

  const lettersOnly = token.replace(/[^a-zA-Z]/g, '');
  if (lettersOnly.length < 6) return false;

  // Allow short uppercase technical acronyms (e.g. HTTPS, MYSQL)
  if (lettersOnly.length <= 6 && lettersOnly === lettersOnly.toUpperCase()) {
    return false;
  }

  const lowerToUpper = (lettersOnly.match(/[a-z][A-Z]/g) || []).length;
  if (lowerToUpper >= 3) {
    return true;
  }

  const vowelCount = (lettersOnly.match(/[aeiouyAEIOUY]/g) || []).length;
  const vowelRatio = vowelCount / lettersOnly.length;

  if (vowelCount === 0) {
    return true;
  }

  if (/[^aeiouyAEIOUY]{7,}/.test(lettersOnly)) {
    return true;
  }

  if (/[^aeiouyAEIOUY]{6,}/.test(lettersOnly) && vowelRatio < 0.2) {
    return true;
  }

  if (lettersOnly.length >= 10 && vowelRatio < 0.18) {
    return true;
  }

  return false;
}

function isTextLikelyGibberish(text, field) {
  if (/([a-zA-Z0-9])\1{4,}/.test(text)) {
    return true;
  }

  const trimmed = text.trim();
  if (field === 'name' && !trimmed.includes(' ') && trimmed.length >= 22) {
    return true;
  }
  if (
    field === 'notes' &&
    !trimmed.includes(' ') &&
    !/^https?:\/\//i.test(trimmed) &&
    !/^www\./i.test(trimmed) &&
    trimmed.length >= 14
  ) {
    return true;
  }

  const rawTokens = trimmed.split(/\s+/).filter(Boolean);
  const tokens = field === 'notes'
    ? rawTokens.flatMap(t => (/^https?:\/\//i.test(t) || /^www\./i.test(t) || t.includes('@')) ? [t] : t.split(/[\/,;:|]+/))
    : rawTokens;

  if (field === 'name') {
    return tokens.some(tok => isTokenLikelyGibberish(tok, 'name'));
  }

  const longTokens = tokens.filter(t => t.replace(/[^a-zA-Z0-9]/g, '').length >= 6);
  if (longTokens.length === 0) return false;
  const flaggedCount = longTokens.filter(tok => isTokenLikelyGibberish(tok, 'notes')).length;
  return flaggedCount / longTokens.length > 0.5;
}

function validateEnquiryFields({ name, email, notes }) {
  if (!name || name.length < 2 || name.length > 100) {
    return 'Please enter a valid name (2–100 characters).';
  }
  if ((name.match(/[a-zA-Z\u00C0-\u024F\u0400-\uFFFF]/g) || []).length < 2) {
    return 'Please enter your name using valid letters.';
  }
  if (/https?:\/\/|www\./i.test(name) || name.includes('@')) {
    return 'Name cannot contain a URL or email address.';
  }
  if (isTextLikelyGibberish(name, 'name')) {
    return 'Please enter a real name (random character strings are not accepted).';
  }

  if (!email || email.length > 160 || /\s/.test(email)) {
    return 'Please enter a valid email address.';
  }
  const emailMatch = email.match(/^([^\s@]+)@([^\s@]+\.([a-zA-Z]{2,}))$/);
  if (!emailMatch || emailMatch[1].length > 64 || emailMatch[2].includes('..')) {
    return 'Please enter a valid email address.';
  }

  if (!notes || notes.length < 4 || notes.length > 3000) {
    return 'Please provide a brief project description (4–3000 characters).';
  }
  if ((notes.match(/[a-zA-Z\u00C0-\u024F\u0400-\uFFFF]/g) || []).length < 2) {
    return 'Please describe your project using readable words.';
  }
  if (isTextLikelyGibberish(notes, 'notes')) {
    return 'Project notes look like random characters. Please describe your project briefly in plain language.';
  }

  return null;
}

async function verifyTurnstileToken(secret, token, remoteIp) {
  const params = new URLSearchParams({
    secret,
    response: token
  });
  if (remoteIp && remoteIp !== 'unknown') {
    params.set('remoteip', remoteIp);
  }
  const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params
  });
  if (!resp.ok) {
    return false;
  }
  const data = await resp.json().catch(() => ({}));
  return Boolean(data && data.success);
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function readBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body);
    } catch (e) {
      return {};
    }
  }
  return new Promise((resolve) => {
    let data = '';
    req.on('data', chunk => { data += chunk; });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (err) {
        resolve({});
      }
    });
    req.on('error', () => resolve({}));
  });
}

function sendJson(res, status, payload) {
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    return res.status(status).json(payload);
  }
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = status;
  res.end(JSON.stringify(payload));
}

function cleanText(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&bull;/gi, '•')
    .replace(/&mdash;/gi, '—')
    .replace(/&amp;/gi, '&')
    .trim();
}

function createGmailTransporter() {
  return nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user: 'anand.com@gmail.com',
      pass: process.env.GMAIL_APP_PASSWORD
    }
  });
}

function buildQaReportEmail(body) {
  const projectKey = cleanText(body.project || body.targetProject);
  const projectLabel = cleanText(body.projectLabel || projectKey);
  const collaborator = cleanText(body.collaborator || body.reporter || body.name);
  const statusKey = cleanText(body.status || body.statusAssessment || 'Verified');
  const statusLabel = cleanText(body.statusLabel || statusKey);
  const notes = cleanText(body.notes || body.findings || body.projectDetails);
  const timestamp = cleanText(body.timestamp || new Date().toISOString());
  const formattedTimestamp = cleanText(body.formattedTimestamp || timestamp);
  const session = (body.session && typeof body.session === 'object') ? body.session : {};

  if (!projectKey || !collaborator || !notes) {
    return { error: 'Missing required QA report project, collaborator, or findings.' };
  }

  const sessionName = cleanText(session.name || collaborator);
  const sessionUser = cleanText(session.username || 'collaborator');
  const sessionRole = cleanText(session.role || 'Collaborator QA');
  const portalContext = cleanText(session.portalContext || 'Collaborator & Client Vault Gate');
  const authFlags = [
    session.vaultAuthenticated ? 'Vault Unlocked' : null,
    session.adminAuthenticated ? 'Admin CMS Active' : null
  ].filter(Boolean).join(' • ') || 'Direct Session';

  const subject = `[Anandovsky Studio] QA Report • ${projectKey} (${statusKey}) — ${collaborator}`;

  const textBody = [
    'ANANDOVSKY TRIAL STUDIO — DELIVERABLE QA REPORT',
    '=================================================',
    `Target Project: ${projectLabel}`,
    `Collaborator / Reporter: ${collaborator}`,
    `Status Assessment: ${statusLabel}`,
    `Timestamp: ${formattedTimestamp} (${timestamp})`,
    '',
    'ACTIVE SESSION / ROLE CONTEXT:',
    '------------------------------',
    `Active User: ${sessionName} (@${sessionUser})`,
    `Role: ${sessionRole}`,
    `Portal Context: ${portalContext} (${authFlags})`,
    '',
    'TEST FINDINGS & OBSERVATIONS:',
    '-----------------------------',
    notes,
    '',
    '---',
    'Sent automatically via /api/send-scope on Vercel'
  ].join('\n');

  const htmlBody = `
      <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#1E1512;max-width:640px;background:#FDFBD4;padding:24px;border:1px solid #703800;border-radius:12px;">
        <div style="background:#703800;color:#FFFFFF;padding:16px 20px;border-radius:8px;margin-bottom:18px;">
          <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#FDFBD6;margin-bottom:4px;">Collaborator &amp; Client Vault QA Review</div>
          <h2 style="margin:0;font-size:20px;color:#FFFFFF;">QA Report — ${escapeHtml(projectKey)}</h2>
        </div>

        <table style="width:100%;border-collapse:collapse;background:#FFFFFF;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;width:190px;">Target Project</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">${escapeHtml(projectLabel)}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Collaborator / Reporter</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">${escapeHtml(collaborator)}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Status Assessment</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;"><strong style="color:#703800;">${escapeHtml(statusLabel)}</strong></td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Timestamp</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-family:monospace;font-size:12px;">${escapeHtml(formattedTimestamp)}<br><span style="color:#78665B;">${escapeHtml(timestamp)}</span></td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Active Session / Role</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">
              <div><strong>${escapeHtml(sessionName)}</strong> (@${escapeHtml(sessionUser)})</div>
              <div style="font-size:13px;color:#703800;margin-top:2px;">${escapeHtml(sessionRole)}</div>
              <div style="font-size:12px;color:#78665B;margin-top:2px;">${escapeHtml(portalContext)} • ${escapeHtml(authFlags)}</div>
            </td>
          </tr>
        </table>

        <div style="margin-top:16px;background:#FFFFFF;padding:14px;border-radius:8px;border:1px solid #EFECE6;">
          <h3 style="color:#703800;margin:0 0 6px 0;font-size:15px;">Test Findings &amp; Observations</h3>
          <p style="margin:0;white-space:pre-wrap;line-height:1.55;font-size:14px;">${escapeHtml(notes)}</p>
        </div>
      </div>
    `;

  const replyToEmail = cleanText(body.email || body.replyTo);
  const mailOptions = {
    from: '"Anandovsky Studio" <anand.com@gmail.com>',
    to: 'anand.com@gmail.com',
    subject,
    text: textBody,
    html: htmlBody
  };
  if (replyToEmail && replyToEmail.includes('@')) {
    mailOptions.replyTo = replyToEmail;
  }
  return { mailOptions };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method === 'GET') {
    const turnstileSiteKey = (
      process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ||
      process.env.TURNSTILE_SITE_KEY ||
      ''
    ).trim();
    return sendJson(res, 200, {
      ok: true,
      turnstileEnabled: Boolean(turnstileSiteKey),
      turnstileSiteKey: turnstileSiteKey || null
    });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  try {
    const body = await readBody(req);

    if (body.type === 'qa-report' || body.reportType === 'qa-report') {
      if (!process.env.GMAIL_APP_PASSWORD) {
        return sendJson(res, 500, {
          success: false,
          error: 'GMAIL_APP_PASSWORD environment variable is not configured.'
        });
      }
      const built = buildQaReportEmail(body);
      if (built.error) {
        return sendJson(res, 400, { success: false, error: built.error });
      }
      const transporter = createGmailTransporter();
      await transporter.sendMail(built.mailOptions);
      return sendJson(res, 200, { success: true, type: 'qa-report' });
    }

    // Layer 1: Server-side honeypot check (silently accept without sending email)
    const honeypotValue = String(
      body.company_website || body.fax_number || body._hp || ''
    ).trim();
    if (honeypotValue.length > 0) {
      return sendJson(res, 200, { success: true });
    }

    // Layer 2a: Minimum fill-time check (reject instant bot posts)
    if (typeof body.formElapsedMs === 'number' && body.formElapsedMs < MIN_FILL_TIME_MS) {
      return sendJson(res, 400, {
        success: false,
        error: 'Please take a few seconds to review your enquiry before submitting.'
      });
    }

    // Layer 2b: Server IP rate limit (max 2 submissions per 10 minutes per IP)
    const clientIp = getClientIp(req);
    const rateCheck = checkIpRateLimit(clientIp);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      return sendJson(res, 429, {
        success: false,
        error: 'Too many enquiries submitted recently. Please wait a few minutes before trying again.'
      });
    }

    const submitterName = String(body.name || body.clientName || '').trim();
    const submitterEmail = String(body.email || body.clientEmail || '').trim();
    const service = String(body.service || '').trim();
    const selectedModules = Array.isArray(body.selectedModules)
      ? body.selectedModules
      : (Array.isArray(body.modules) ? body.modules : []);
    const timeline = String(body.timeline || body.estimatedWindow || '').trim();
    const estimatedScope = String(body.estimatedScope || timeline || service || '').trim();
    const deliverables = body.deliverables || body.deliverablesSummary || '';
    const notes = String(body.projectDetails || body.notes || body.projectNotes || '').trim();
    const source = String(body.source || (service && selectedModules.length === 0 ? 'Direct Founder Channel' : 'Enquiries Scope Builder')).trim();

    // Layer 3: Content & gibberish validation
    const validationError = validateEnquiryFields({
      name: submitterName,
      email: submitterEmail,
      notes
    });
    if (validationError) {
      return sendJson(res, 400, {
        success: false,
        error: validationError
      });
    }

    // Layer 4: Optional Cloudflare Turnstile verification (active when TURNSTILE_SECRET_KEY is set)
    const turnstileSecret = (process.env.TURNSTILE_SECRET_KEY || '').trim();
    if (turnstileSecret) {
      const turnstileToken = String(body.turnstileToken || body['cf-turnstile-response'] || '').trim();
      if (!turnstileToken) {
        return sendJson(res, 400, {
          success: false,
          error: 'Please complete the human verification check and try again.'
        });
      }
      const turnstileOk = await verifyTurnstileToken(turnstileSecret, turnstileToken, clientIp);
      if (!turnstileOk) {
        return sendJson(res, 403, {
          success: false,
          error: 'Verification check could not be confirmed. Please retry.'
        });
      }
    }

    if (!process.env.GMAIL_APP_PASSWORD) {
      return sendJson(res, 500, {
        success: false,
        error: 'GMAIL_APP_PASSWORD environment variable is not configured.'
      });
    }

    const transporter = createGmailTransporter();

    const modulesText = selectedModules.length > 0
      ? selectedModules.join(', ')
      : (service || 'Custom Enquiry');

    const deliverablesText = Array.isArray(deliverables)
      ? deliverables.map(d => (typeof d === 'string' ? `- ${d}` : JSON.stringify(d))).join('\n')
      : String(deliverables || '').trim();

    const subjectScopeLabel = timeline ? `${modulesText} (${timeline})` : modulesText;
    const subject = `[Anandovsky Studio] ${source}: ${subjectScopeLabel} — ${submitterName}`;

    const textBody = [
      `New ${source} submission from smicky-web1:`,
      '',
      `Name: ${submitterName}`,
      `Email: ${submitterEmail}`,
      service ? `Service: ${service}` : null,
      selectedModules.length > 0 ? `Selected Modules: ${modulesText}` : null,
      timeline ? `Timeline / Sprint Window: ${timeline}` : null,
      estimatedScope && estimatedScope !== timeline ? `Estimated Scope: ${estimatedScope}` : null,
      '',
      deliverablesText ? `Deliverables:\n${deliverablesText}\n` : null,
      `Project Notes:\n${notes || 'None provided'}`,
      '',
      '---',
      'Sent via /api/send-scope on Vercel'
    ].filter(line => line !== null).join('\n');

    const modulesHtml = selectedModules.length > 0
      ? selectedModules.map(m => `<span style="display:inline-block;background:#FBF3DF;border:1px solid #D97706;color:#895129;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700;margin:2px 6px 2px 0;">${escapeHtml(m)}</span>`).join('')
      : escapeHtml(service || 'Custom Enquiry');

    const deliverablesHtml = deliverablesText
      ? `<div style="margin-top:16px;"><h3 style="color:#895129;margin:0 0 8px 0;font-size:15px;">Deliverables Breakdown</h3><pre style="background:#FAF7F2;border-left:3px solid #895129;padding:12px 14px;font-family:monospace;font-size:13px;white-space:pre-wrap;margin:0;color:#1E1512;">${escapeHtml(deliverablesText)}</pre></div>`
      : '';

    const htmlBody = `
      <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;color:#1E1512;max-width:640px;background:#FDFBD4;padding:24px;border:1px solid #895129;border-radius:12px;">
        <div style="background:#895129;color:#FFFFFF;padding:16px 20px;border-radius:8px;margin-bottom:18px;">
          <div style="font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#FDFBD6;margin-bottom:4px;">${escapeHtml(source)}</div>
          <h2 style="margin:0;font-size:20px;color:#FFFFFF;">New Client Enquiry — ${escapeHtml(submitterName)}</h2>
        </div>

        <table style="width:100%;border-collapse:collapse;background:#FFFFFF;border-radius:8px;overflow:hidden;">
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;width:170px;">Name</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">${escapeHtml(submitterName)}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Reply-To Email</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;"><a href="mailto:${escapeHtml(submitterEmail)}" style="color:#895129;">${escapeHtml(submitterEmail)}</a></td>
          </tr>
          ${service ? `
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Service Needed</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">${escapeHtml(service)}</td>
          </tr>` : ''}
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Modules / Track</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;">${modulesHtml}</td>
          </tr>
          ${timeline ? `
          <tr>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;font-weight:700;">Estimated Window</td>
            <td style="padding:10px 14px;border-bottom:1px solid #EFECE6;"><strong style="color:#895129;">${escapeHtml(timeline)}</strong></td>
          </tr>` : ''}
        </table>

        ${deliverablesHtml}

        <div style="margin-top:16px;background:#FFFFFF;padding:14px;border-radius:8px;border:1px solid #EFECE6;">
          <h3 style="color:#895129;margin:0 0 6px 0;font-size:15px;">Project Details / Notes</h3>
          <p style="margin:0;white-space:pre-wrap;line-height:1.55;font-size:14px;">${escapeHtml(notes || 'None provided')}</p>
        </div>
      </div>
    `;

    await transporter.sendMail({
      from: '"Anandovsky Studio" <anand.com@gmail.com>',
      to: 'anand.com@gmail.com',
      replyTo: submitterEmail,
      subject,
      text: textBody,
      html: htmlBody
    });

    recordIpSubmission(clientIp);

    return sendJson(res, 200, { success: true });
  } catch (err) {
    console.error('[/api/send-scope Error]', err);
    return sendJson(res, 500, {
      success: false,
      error: err && err.message ? err.message : 'Failed to send email notification'
    });
  }
}
