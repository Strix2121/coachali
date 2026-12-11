// يرسل تذكيرات كوتش برو عبر Firebase Cloud Messaging. يعمل كل 30 دقيقة من GitHub Actions.
import admin from 'firebase-admin';

const sa = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || '{}');
admin.initializeApp({ credential: admin.credential.cert(sa) });
const db = admin.firestore();
const fcm = admin.messaging();

const WINDOW_MIN = 90;          // نافذة تعويض إذا تأخّر التشغيل
const DRY = process.env.DRY_RUN === '1';
const NOW = new Date();

const localParts = (tz, d = NOW) => {
    let f;
    try { f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
    catch { f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Damascus', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }); }
    const p = Object.fromEntries(f.formatToParts(d).map(x => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, minutes: (+p.hour % 24) * 60 + +p.minute };
};
const toMin = (t) => { const [h, m] = String(t || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + (m || 0) : null; };

// ---- تخزين مؤقت للبيانات ----
let _logs, _trainees, _idleDays;
const recentLogs = async () => {
    if (_logs) return _logs;
    const snap = await db.collection('workoutLogs').where('timestamp', '>=', Date.now() - 16 * 864e5).select('traineeId', 'timestamp').get();
    _logs = new Map();
    snap.forEach(d => { const { traineeId, timestamp } = d.data(); if (!_logs.has(traineeId)) _logs.set(traineeId, []); _logs.get(traineeId).push(timestamp); });
    return _logs;
};
const trainees = async () => _trainees || (_trainees = (await db.collection('users').where('role', '==', 'trainee').get()).docs.map(d => d.data()));
const idleDays = async () => { if (_idleDays) return _idleDays; const s = await db.doc('settings/site').get(); return (_idleDays = (s.exists && s.data().idleDays) || 7); };
const trainedEver = async (id) => !(await db.collection('workoutLogs').where('traineeId', '==', id).limit(1).get()).empty;

const first = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// ---- منطق التذكيرات ----
async function plan(d) {
    const p = d.prefs || {}, tz = d.tz || 'Asia/Damascus', lp = localParts(tz), sent = d.lastSent || {};
    const due = (time, key) => { const t = toMin(time); return t !== null && lp.minutes >= t && lp.minutes < t + WINDOW_MIN && sent[key] !== lp.date; };
    const out = [];   // { key, msg|null }  (msg=null يعني: سجّل كمُرسَل بدون إرسال)

    if (d.role === 'trainee') {
        const id = d.userId, name = first(d.name);
        if (p.workout?.on && due(p.workout.time || '18:00', 'workout')) {
            const ts = (await recentLogs()).get(id) || [];
            const done = ts.some(t => localParts(tz, new Date(t)).date === lp.date);
            out.push({ key: 'workout', msg: done ? null : { title: 'وقت التمرين 💪', body: `${name}، ما سجّلت تمرين اليوم لسا. يلا ابدأ!`, tag: 'workout' } });
        }
        const nutDue = ['water1', 'water2', 'meals1', 'meals2'].some(k => {
            const t = { water1: '11:30', water2: '16:30', meals1: '13:30', meals2: '21:00' }[k];
            return due(t, k);
        });
        if (nutDue) {
            const ns = await db.doc(`nutrition/${id}_${lp.date}`).get();
            const n = ns.exists ? ns.data() : {}, meals = (n.meals || []).length, water = n.water || 0;
            if (p.water?.on) {
                if (due('11:30', 'water1')) out.push({ key: 'water1', msg: water >= 3 ? null : { title: 'اشرب ماء 💧', body: `${name}، لا تنسى كاسات الماء اليوم.`, tag: 'water' } });
                if (due('16:30', 'water2')) out.push({ key: 'water2', msg: water >= 5 ? null : { title: 'اشرب ماء 💧', body: `${name}، وصلت لـ ${water} من 8 كاسات. كمّل!`, tag: 'water' } });
            }
            if (p.meals?.on) {
                if (due('13:30', 'meals1')) out.push({ key: 'meals1', msg: meals > 0 ? null : { title: 'سجّل وجباتك 🍽️', body: `${name}، ما سجّلت أي وجبة اليوم لسا.`, tag: 'meals' } });
                if (due('21:00', 'meals2')) out.push({ key: 'meals2', msg: meals >= 2 ? null : { title: 'سجّل وجباتك 🍽️', body: `${name}، كمّل تسجيل وجباتك لتكتمل متابعة سعراتك اليوم.`, tag: 'meals' } });
            }
        }
    }

    if (d.role === 'coach' && p.absence?.on && due(p.absence.time || '10:00', 'absence')) {
        const days = await idleDays(), logs = await recentLogs();
        const mine = (await trainees()).filter(t => (t.coachId || '100') === d.coachId);
        const gone = [];
        for (const t of mine) {
            const ts = logs.get(t.id) || [];
            if (ts.length) { if ((Date.now() - Math.max(...ts)) / 864e5 >= days) gone.push(t.name); }
            else if (await trainedEver(t.id)) gone.push(t.name);
        }
        const names = gone.slice(0, 4).join('، ') + (gone.length > 4 ? ` و${gone.length - 4} آخرين` : '');
        out.push({ key: 'absence', msg: gone.length ? { title: 'مشتركون غائبون 😴', body: `${gone.length} لم يتمرنوا منذ ${days} أيام أو أكثر: ${names}`, tag: 'absence' } : null });
    }
    return out;
}

async function main() {
    const devs = (await db.collection('devices').get()).docs.map(x => x.data()).filter(d => d.token && d.userId);
    let sentCount = 0;
    for (const d of devs) {
        let items;
        try { items = await plan(d); } catch (e) { console.error('plan failed', d.userId, e.message); continue; }
        if (!items.length) continue;
        const lp = localParts(d.tz || 'Asia/Damascus'), mark = {};
        for (const { key, msg } of items) {
            if (msg) {
                if (DRY) console.log('[DRY]', d.userId, msg.title, '-', msg.body);
                else {
                    try {
                        await fcm.send({ token: d.token, data: { title: msg.title, body: msg.body, tag: msg.tag, url: './' }, webpush: { headers: { Urgency: 'high', TTL: '7200' } } });
                        sentCount++;
                    } catch (e) {
                        console.error('send failed', d.userId, e.code);
                        if (['messaging/registration-token-not-registered', 'messaging/invalid-registration-token'].includes(e.code)) { await db.doc(`devices/${d.token}`).delete(); break; }
                        continue;
                    }
                }
            }
            mark[key] = lp.date;
        }
        if (!DRY && Object.keys(mark).length) await db.doc(`devices/${d.token}`).set({ lastSent: mark }, { merge: true });
    }
    console.log(`devices: ${devs.length}, sent: ${sentCount}`);
}
main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
