const ALLOWED_ORIGIN = 'https://strix2121.github.io';

function corsHeaders(origin) {
  const allow = origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Vary': 'Origin'
  };
}

function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
  return buf.buffer;
}

function base64UrlEncode(str) {
  return btoa(str).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function createServiceAccountJwt(sa) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify({
    iss: sa.client_email,
    sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
    scope: 'https://www.googleapis.com/auth/identitytoolkit https://www.googleapis.com/auth/datastore'
  }));

  const data = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(data));
  const sigB64 = base64UrlEncode(String.fromCharCode(...new Uint8Array(sig)));
  return `${data}.${sigB64}`;
}

async function getGoogleAccessToken(sa) {
  const assertion = await createServiceAccountJwt(sa);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion
    })
  });
  const json = await res.json();
  if (!res.ok || !json.access_token) throw new Error('فشل الحصول على Access Token');
  return json.access_token;
}

async function verifyCaller(idToken, apiKey) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken })
  });
  const data = await res.json();
  if (!res.ok || !data.users?.length) throw new Error('توكن غير صالح');
  return data.users[0];
}

async function getFirestoreUserDoc(projectId, accessToken, id) {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(id)}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return null;
  const docJson = await res.json();
  const f = docJson.fields || {};
  return {
    role: f.role?.stringValue || '',
    admin: Boolean(f.admin?.booleanValue),
    uid: f.uid?.stringValue || '',
    coachId: f.coachId?.stringValue || ''
  };
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const headers = { ...corsHeaders(origin), 'Content-Type': 'application/json' };

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers });
    }

    try {
      const authHeader = request.headers.get('Authorization') || '';
      const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      if (!idToken) {
        return new Response(JSON.stringify({ error: 'مطلوب رمز الدخول' }), { status: 401, headers });
      }

      const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT);
      const apiKey = env.FIREBASE_WEB_API_KEY;
      if (!apiKey) {
        return new Response(JSON.stringify({ error: 'FIREBASE_WEB_API_KEY غير مضبوط' }), { status: 500, headers });
      }

      const caller = await verifyCaller(idToken, apiKey);
      const callerEmail = String(caller.email || '').toLowerCase();
      const callerId = callerEmail.split('@')[0].split('.')[0];
      const accessToken = await getGoogleAccessToken(sa);
      const callerDoc = await getFirestoreUserDoc(sa.project_id, accessToken, callerId);

      const isAuthorized = callerDoc && callerDoc.uid === caller.localId && (callerDoc.role === 'coach' || callerDoc.admin);
      if (!isAuthorized) {
        return new Response(JSON.stringify({ error: 'غير مصرح لك بتنفيذ هذا الإجراء' }), { status: 403, headers });
      }

      const body = await request.json();
      if (body.action !== 'resetPassword') {
        return new Response(JSON.stringify({ error: 'إجراء غير مدعوم' }), { status: 400, headers });
      }

      const targetId = String(body.targetId || '').trim().toLowerCase();
      const newPassword = String(body.newPassword || '');
      if (!/^[a-z0-9]{2,12}$/.test(targetId) || newPassword.length < 6) {
        return new Response(JSON.stringify({ error: 'بيانات الطلب غير صالحة' }), { status: 400, headers });
      }

      const targetDoc = await getFirestoreUserDoc(sa.project_id, accessToken, targetId);
      if (!targetDoc?.uid) {
        return new Response(JSON.stringify({ error: 'الحساب المستهدف غير مربوط بـ Auth' }), { status: 404, headers });
      }
      if (!callerDoc.admin && callerId !== '100' && targetDoc.coachId !== callerId) {
        return new Response(JSON.stringify({ error: 'لا يمكنك تعديل متدرب خارج قائمتك' }), { status: 403, headers });
      }

      const updateRes = await fetch(`https://identitytoolkit.googleapis.com/v1/projects/${sa.project_id}/accounts:update`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          localId: targetDoc.uid,
          password: newPassword,
          validSince: Math.floor(Date.now() / 1000)
        })
      });
      if (!updateRes.ok) {
        const errTxt = await updateRes.text();
        throw new Error(errTxt || 'فشل تحديث كلمة المرور');
      }

      await fetch(
        `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents/users/${encodeURIComponent(targetId)}?updateMask.fieldPaths=mustChange`,
        {
          method: 'PATCH',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ fields: { mustChange: { booleanValue: true } } })
        }
      );

      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    } catch (err) {
      return new Response(JSON.stringify({ error: err.message || 'خطأ داخلي' }), { status: 500, headers });
    }
  }
};
