import { readFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';

initializeApp({ credential: cert(JSON.parse(readFileSync('./serviceAccountKey.json', 'utf8'))) });
const auth = getAuth(), db = getFirestore();
const WEB_API_KEY = 'AIzaSyAUpUPpURmryrW8f6HpzMN4iCrAEPJ3_QI';   // مفتاح الويب العام (نفسه في app.js)
const email = (id) => `${id}@coachpro.app`;
const ID_OK = /^[a-z0-9]{2,12}$/;
const ALPHA = 'abcdefghjkmnpqrstuvwxyz23456789';
const tmpPass = () => Array.from({ length: 10 }, () => ALPHA[randomInt(ALPHA.length)]).join('');

async function canSignIn(id, password) {
  const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${WEB_API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email(id), password, returnSecureToken: false })
  });
  return r.ok;
}
// الحساب الفعلي للمشترك: حسب uid المسجّل في مستنده (يتغير بعد "تغيير كلمة المرور" من الموقع)، وإلا بالإيميل الأساسي
const authOf = async (id) => {
  try { const s = await db.doc(`users/${id}`).get(); const uid = s.exists && s.data().uid; if (uid) return await auth.getUser(uid); } catch {}
  try { return await auth.getUserByEmail(email(id)); } catch { return null; }
};

// 1) إنشاء حساب Auth وربط uid — بدون حذف pass (التطبيق القديم يبقى شغالاً)
async function link(ids) {
  if (!ids.length) throw new Error('الاستخدام: link 101 1222 165 2006');
  const rows = [], temps = [];
  for (const id of ids) {
    const ref = db.doc(`users/${id}`), snap = await ref.get();
    if (!snap.exists) { rows.push({ id, النتيجة: 'غير موجود في Firestore' }); continue; }
    if (!ID_OK.test(id)) { rows.push({ id, النتيجة: 'معرّف غير صالح (أحرف صغيرة وأرقام فقط)' }); continue; }
    const u = snap.data();
    let rec = await authOf(id), password = null, generated = false;
    if (rec) {
      if (u.uid && u.uid !== rec.uid) { rows.push({ id, النتيجة: 'تعارض uid — راجع يدوياً' }); continue; }
    } else {
      const keep = typeof u.pass === 'string' && u.pass.length >= 6 && u.pass !== '123';
      password = keep ? u.pass : tmpPass(); generated = !keep;
      rec = await auth.createUser({ email: email(id), password, displayName: u.name || id });
    }
    const patch = { uid: rec.uid };
    if (!u.uid) patch.mustChange = true;                       // كلمات المرور القديمة كانت مكشوفة، يُطلب تغييرها
    if (u.role === 'trainee' && !u.coachId) patch.coachId = '100';
    await ref.update(patch);                                   // pass يبقى
    let check = 'حساب موجود مسبقاً (لم يُفحص)';
    if (password) check = (await canSignIn(id, password)) ? 'دخول Auth ناجح' : 'فشل دخول Auth!';
    if (generated) temps.push({ id, الاسم: u.name, 'كلمة مؤقتة (سلّمها يوم النشر)': password });
    rows.push({ id, الاسم: u.name, كلمة_المرور: generated ? 'مؤقتة جديدة' : (password ? 'نُقلت كما هي' : '—'), الفحص: check });
  }
  console.table(rows);
  if (temps.length) { console.log('\nكلمات المرور المؤقتة (لا تسلّمها الآن، القديمة ما زالت تعمل):'); console.table(temps); }
}

// 2) حالة كل حساب
async function status(ids) {
  const snap = ids.length ? await Promise.all(ids.map(i => db.doc(`users/${i}`).get())) : (await db.collection('users').get()).docs;
  const rows = [];
  for (const d of snap) {
    if (!d.exists) continue;
    const u = d.data(), rec = await authOf(d.id);
    rows.push({ id: d.id, الاسم: u.name, دور: u.role, 'حساب Auth': rec ? 'نعم' : 'لا', 'uid مطابق': rec && u.uid === rec.uid ? 'نعم' : 'لا', 'pass موجود': 'pass' in u ? 'نعم' : 'لا', 'آخر دخول': rec?.metadata.lastSignInTime || '—' });
  }
  console.table(rows);
}

// 3) إضافة coachId للتقارير والسعرات القديمة وownerId للقوالب (إضافات فقط، آمنة للتطبيق القديم)
async function backfill() {
  const users = await db.collection('users').get(), coachOf = {};
  users.docs.forEach(d => { if (d.data().role === 'trainee') coachOf[d.id] = d.data().coachId || '100'; });
  for (const col of ['workoutLogs', 'nutrition']) {
    const snap = await db.collection(col).get();
    let batch = db.batch(), n = 0, total = 0;
    for (const d of snap.docs) {
      const c = coachOf[d.data().traineeId];
      if (d.data().coachId || !c) continue;
      batch.update(d.ref, { coachId: c }); total++;
      if (++n % 400 === 0) { await batch.commit(); batch = db.batch(); }
    }
    await batch.commit();
    console.log(`${col}: حُدِّث ${total} مستند`);
  }
  const tp = await db.collection('templates').get();
  for (const d of tp.docs) if (!d.data().ownerId) await d.ref.update({ ownerId: '100' });
}

// 4) حذف pass — فقط للحسابات المربوطة فعلاً، ويحتاج --yes
async function purge(ids, yes) {
  if (!ids.length) throw new Error('الاستخدام: purge-pass 101 1222 --yes');
  for (const id of ids) {
    const snap = await db.doc(`users/${id}`).get(), rec = await authOf(id);
    if (!snap.exists) { console.log(id, '← غير موجود'); continue; }
    if (!rec || snap.data().uid !== rec.uid) { console.log(id, '← تخطي: غير مربوط بحساب Auth'); continue; }
    if (!('pass' in snap.data())) { console.log(id, '← لا يوجد pass أصلاً'); continue; }
    if (!yes) { console.log(id, '← سيُحذف pass (أضف --yes للتنفيذ)'); continue; }
    await snap.ref.update({ pass: FieldValue.delete() });
    console.log(id, '← حُذف pass');
  }
}

async function reset(id, pass) {
  if (!id || !pass || pass.length < 6) throw new Error('الاستخدام: reset <id> <كلمة مرور 6 أحرف+>');
  const u = await authOf(id);
  if (!u) throw new Error('لا يوجد حساب Auth لهذا الرقم');
  await auth.updateUser(u.uid, { password: pass });
  await auth.revokeRefreshTokens(u.uid);
  await db.doc(`users/${id}`).update({ mustChange: true });
  console.log('تم تغيير كلمة مرور', id);
}
async function del(id) {
  // يحذف الحساب الحالي وكل النسخ القديمة (id.2 ... id.10) التي نتجت عن تغيير كلمة المرور من الموقع
  const uids = new Set();
  const cur = await authOf(id); if (cur) uids.add(cur.uid);
  for (const e of [email(id), ...Array.from({ length: 9 }, (_, i) => `${id}.${i + 2}@coachpro.app`)]) {
    try { uids.add((await auth.getUserByEmail(e)).uid); } catch {}
  }
  for (const u of uids) await auth.deleteUser(u);
  await db.doc(`authVer/${id}`).delete().catch(() => {});
  console.log(uids.size ? `حُذف ${uids.size} حساب Auth للرقم ${id}` : 'لا يوجد حساب Auth لهذا الرقم');
}

const args = process.argv.slice(2), cmd = args[0], rest = args.slice(1).filter(a => !a.startsWith('--'));
const yes = args.includes('--yes');
const run = { link: () => link(rest), status: () => status(rest), backfill, 'purge-pass': () => purge(rest, yes), reset: () => reset(rest[0], rest[1]), delete: () => del(rest[0]) }[cmd];
if (!run) console.log('الأوامر: link <ids> | status [ids] | backfill | purge-pass <ids> --yes | reset <id> <pass> | delete <id>');
else run().catch(e => { console.error(e.message); process.exit(1); });
