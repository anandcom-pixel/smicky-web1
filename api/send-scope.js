// Serverless Function: /api/send-scope
// Sends Scope Builder and Direct Founder Channel enquiries via Gmail SMTP (Nodemailer)

import nodemailer from 'nodemailer';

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
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return sendJson(res, 200, { ok: true });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { success: false, error: 'Method Not Allowed' });
  }

  try {
    if (!process.env.GMAIL_APP_PASSWORD) {
      return sendJson(res, 500, {
        success: false,
        error: 'GMAIL_APP_PASSWORD environment variable is not configured.'
      });
    }

    const body = await readBody(req);
    const transporter = createGmailTransporter();

    if (body.type === 'qa-report' || body.reportType === 'qa-report') {
      const built = buildQaReportEmail(body);
      if (built.error) {
        return sendJson(res, 400, { success: false, error: built.error });
      }
      await transporter.sendMail(built.mailOptions);
      return sendJson(res, 200, { success: true, type: 'qa-report' });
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

    if (!submitterName || !submitterEmail) {
      return sendJson(res, 400, {
        success: false,
        error: 'Missing required submitter name or email.'
      });
    }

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

    return sendJson(res, 200, { success: true });
  } catch (err) {
    console.error('[/api/send-scope Error]', err);
    return sendJson(res, 500, {
      success: false,
      error: err && err.message ? err.message : 'Failed to send email notification'
    });
  }
}
