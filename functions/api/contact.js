const MAX_FILES = 5;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_BYTES = 15 * 1024 * 1024;
const MAX_BERICHT_LENGTH = 5000;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/jpg',
  'image/pjpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);
const ALLOWED_EXT = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.gif',
  '.heic',
  '.heif',
]);

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeFilename(name) {
  const base = String(name || 'tuinfoto.jpg')
    .replace(/\\/g, '/')
    .split('/')
    .pop() || 'tuinfoto.jpg';
  const cleaned = base.replace(/[\r\n"]/g, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned.slice(0, 120) || 'tuinfoto.jpg';
}

function getExtension(filename) {
  const idx = filename.lastIndexOf('.');
  return idx >= 0 ? filename.slice(idx).toLowerCase() : '';
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export async function onRequestPost(context) {
  const { request, env } = context;

  try {
    const formData = await request.formData();

    // Honeypot tegen spam
    const website = String(formData.get('website') || '').trim();
    if (website) {
      return jsonResponse({
        ok: true,
        melding: 'Bedankt voor uw aanvraag! We nemen zo spoedig mogelijk contact met u op.',
      });
    }

    const naam = String(formData.get('naam') || '').trim();
    const telefoon = String(formData.get('telefoon') || '').trim();
    const email = String(formData.get('email') || '').trim();
    const woonplaats = String(formData.get('woonplaats') || '').trim();
    const bericht = String(formData.get('bericht') || '').trim();

    if (!naam || !bericht) {
      return jsonResponse({
        ok: false,
        melding: 'Vul alstublieft uw naam en bericht in.',
      }, 400);
    }

    if (!telefoon && !email) {
      return jsonResponse({
        ok: false,
        melding: 'Vul alstublieft een telefoonnummer of e-mailadres in zodat we contact met u kunnen opnemen.',
      }, 400);
    }

    if (bericht.length > MAX_BERICHT_LENGTH) {
      return jsonResponse({
        ok: false,
        melding: `Uw bericht is te lang (maximaal ${MAX_BERICHT_LENGTH} tekens).`,
      }, 400);
    }

    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return jsonResponse({
        ok: false,
        melding: 'Vul een geldig e-mailadres in of laat het veld leeg.',
      }, 400);
    }

    const rawFotos = formData.getAll('fotos').filter(
      (item) => item && typeof item === 'object' && typeof item.arrayBuffer === 'function' && item.size > 0
    );

    if (rawFotos.length > MAX_FILES) {
      return jsonResponse({
        ok: false,
        melding: 'U kunt maximaal 5 foto\'s tegelijk meesturen.',
      }, 400);
    }

    let totaalBytes = 0;
    const attachments = [];
    for (const file of rawFotos) {
      const safeName = sanitizeFilename(file.name);
      const ext = getExtension(safeName);
      const mime = String(file.type || '').toLowerCase();

      if (file.size > MAX_FILE_BYTES) {
        return jsonResponse({
          ok: false,
          melding: `Het bestand "${safeName}" is groter dan 3 MB.`,
        }, 400);
      }

      totaalBytes += file.size;
      if (totaalBytes > MAX_TOTAL_BYTES) {
        return jsonResponse({
          ok: false,
          melding: 'De geselecteerde foto\'s zijn samen groter dan 15 MB.',
        }, 400);
      }

      const mimeOk = mime ? ALLOWED_MIME.has(mime) : ALLOWED_EXT.has(ext);
      const extOk = !ext || ALLOWED_EXT.has(ext);
      if (!mimeOk || !extOk) {
        return jsonResponse({
          ok: false,
          melding: `Het bestand "${safeName}" heeft geen ondersteund afbeeldingsformaat.`,
        }, 400);
      }

      const buffer = await file.arrayBuffer();
      attachments.push({
        filename: safeName,
        content: arrayBufferToBase64(buffer),
      });
    }

    if (!env.RESEND_API_KEY || !env.MAIL_TO) {
      console.error('Ontbrekende mailconfiguratie:', {
        hasApiKey: Boolean(env.RESEND_API_KEY),
        hasMailTo: Boolean(env.MAIL_TO),
      });
      return jsonResponse({
        ok: false,
        melding: 'Er is een technische fout opgetreden bij het verzenden. Bel ons gerust op +31 6 46057599.',
      }, 500);
    }

    const fromAddress = env.MAIL_FROM || 'Van Ravenswaaij Tuinen <onboarding@resend.dev>';

    const tekstInhoud = [
      'Nieuwe offerte- / contactaanvraag via de website:',
      '',
      `Naam: ${naam}`,
      `Telefoon: ${telefoon || 'Niet opgegeven'}`,
      `E-mail: ${email || 'Niet opgegeven'}`,
      `Postcode / woonplaats: ${woonplaats || 'Niet opgegeven'}`,
      `Bijgevoegde foto's: ${attachments.length}`,
      '',
      'Bericht:',
      bericht,
    ].join('\n');

    const telefoonHtml = telefoon
      ? `<a href="tel:${escapeHtml(telefoon)}">${escapeHtml(telefoon)}</a>`
      : 'Niet opgegeven';

    const htmlInhoud = `
      <h2>Nieuwe aanvraag via Van Ravenswaaij Tuinen</h2>
      <p><strong>Naam:</strong> ${escapeHtml(naam)}</p>
      <p><strong>Telefoon:</strong> ${telefoonHtml}</p>
      <p><strong>E-mail:</strong> ${email ? `<a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a>` : 'Niet opgegeven'}</p>
      <p><strong>Postcode / woonplaats:</strong> ${escapeHtml(woonplaats || 'Niet opgegeven')}</p>
      <p><strong>Bijgevoegde foto's:</strong> ${attachments.length}</p>
      <p><strong>Bericht:</strong><br>${escapeHtml(bericht).replace(/\n/g, '<br>')}</p>
    `;

    const mailPayload = {
      from: fromAddress,
      to: [env.MAIL_TO],
      subject: `Nieuwe tuinaanvraag van ${naam}${woonplaats ? ` (${woonplaats})` : ''}`,
      text: tekstInhoud,
      html: htmlInhoud,
    };

    if (email) {
      mailPayload.reply_to = email;
    }
    if (attachments.length > 0) {
      mailPayload.attachments = attachments;
    }

    const resendRes = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(mailPayload),
    });

    if (!resendRes.ok) {
      const foutTekst = await resendRes.text().catch(() => '');
      console.error('Resend-fout:', resendRes.status, foutTekst);
      return jsonResponse({
        ok: false,
        melding: 'Het versturen van de e-mail is mislukt. Probeer het later opnieuw of bel +31 6 46057599.',
      }, 502);
    }

    return jsonResponse({
      ok: true,
      melding: 'Bedankt voor uw aanvraag! We nemen zo spoedig mogelijk contact met u op.',
    });
  } catch (err) {
    console.error('Onverwachte fout in /api/contact:', err);
    return jsonResponse({
      ok: false,
      melding: 'Er is een fout opgetreden bij het verwerken van uw aanvraag. Bel ons gerust op +31 6 46057599.',
    }, 500);
  }
}