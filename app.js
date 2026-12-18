import { initializeApp, deleteApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { 
    getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, query, orderBy, where, writeBatch 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";
import {
    getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, createUserWithEmailAndPassword,
    updatePassword, reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-auth.js";

// ========================================================
// إعدادات مشروع فايربيس
// ========================================================
const firebaseConfig = {
    apiKey: "AIzaSyAUpUPpURmryrW8f6HpzMN4iCrAEPJ3_QI",
    authDomain: "coach-ali.firebaseapp.com",
    projectId: "coach-ali",
    storageBucket: "coach-ali.firebasestorage.app",
    messagingSenderId: "151246612552",
    appId: "1:151246612552:web:6ed30cdb4921327cce907d"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const FIREBASE_READY = !firebaseConfig.apiKey.includes("ضع");

// حماية من حقن HTML في النصوص القادمة من المستخدمين
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

// ---- المصادقة: رقم الاشتراك يتحول إلى إيميل داخلي ----
const toEmail = (id) => `${String(id).trim().toLowerCase()}@coachpro.app`;
const ID_RE = /^[a-z0-9]{2,12}$/;
const ID_MSG = 'رقم الاشتراك: 2 إلى 12 حرفاً إنجليزياً صغيراً أو رقماً، بدون مسافات أو رموز';
const AUTH_ERR = {
    'auth/invalid-credential': 'رقم الاشتراك أو كلمة المرور غير صحيحة!',
    'auth/invalid-email': 'رقم الاشتراك غير صالح',
    'auth/user-not-found': 'رقم الاشتراك أو كلمة المرور غير صحيحة!',
    'auth/wrong-password': 'رقم الاشتراك أو كلمة المرور غير صحيحة!',
    'auth/too-many-requests': 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة',
    'auth/network-request-failed': 'تعذر الاتصال بالشبكة',
    'auth/email-already-in-use': 'رقم الاشتراك مستخدم مسبقاً!',
    'auth/weak-password': 'كلمة المرور ضعيفة (6 أحرف على الأقل)'
};

async function provisionAccount(id, password, writeDocs, emailId = id) {
    const sec = initializeApp(firebaseConfig, 'sec-' + Date.now());
    const secAuth = getAuth(sec);
    let cred = null;
    try {
        cred = await createUserWithEmailAndPassword(secAuth, toEmail(emailId), password);
        await writeDocs(cred.user.uid);
    } catch (e) {
        if (cred) await cred.user.delete().catch(() => {});
        throw e;
    } finally {
        await signOut(secAuth).catch(() => {});
        await deleteApp(sec).catch(() => {});
    }
}

// متغيرات الحالة
let currentUser = null;
let currentUserProgram = {};
let previousPerformance = {};
let currentTraineeDay = "";
let activeExercisesState = [];
let selectedClientId = null;
let selectedClientProgram = {};
let selectedEditorDay = "";

// مؤقتات الجلسة والراحة
let sessionSeconds = 0;
let sessionClockInterval = null;
let restInterval = null;
let restRemaining = 0;
let restTotal = 90;

let toastTimer;
function showToast(message, type = 'ok', ms = 3600) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = 'toast' + (type === 'error' ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), ms);
}
const showErr = (m) => showToast(m, 'error');

// --- التحكم بالنوافذ ---
window.openLoginModal = () => openModal('login-modal');
window.openAddClientModal = () => {
    const f = document.querySelector('#add-client-modal form'); f.reset(); vClear(f);
    document.getElementById('new-client-pass').value = genPass();
    openModal('add-client-modal');
};
window.closeModal = (modalId) => document.getElementById(modalId).classList.add('hidden');
window.openJoinModal = (pkg) => {
    document.getElementById('selected-package-title').textContent = `الباقة المختارة: ${pkg}`;
    openModal('join-modal');
};

// --- حاسبة السعرات في الصفحة الرئيسية ---
window.calculateCalories = (e) => { e.preventDefault(); calcCalories(true); };
window.paintCalc = (o) => {
    const g = id => document.getElementById(id);
    let start = 0;
    [['d-p', o ? o.p : 0], ['d-c', o ? o.c : 0], ['d-f', o ? o.f : 0]].forEach(([cls, v]) => {
        const el = document.querySelector('.donut .' + cls);
        const len = v > 0 ? Math.max(0.01, v - 5.6) : 0;
        el.style.strokeDasharray = `${len} ${100 - len}`;
        el.style.strokeDashoffset = -(start + 2.8);
        start += v;
    });
    g('res-pro-pct').textContent = o ? o.p + '%' : '';
    g('res-carb-pct').textContent = o ? o.c + '%' : '';
    g('res-fat-pct').textContent = o ? o.f + '%' : '';
    g('res-bmr').textContent = o ? o.bmr.toLocaleString('en-US') : '—';
    g('res-tdee').textContent = o ? o.tdee.toLocaleString('en-US') : '—';
    g('res-water').textContent = o ? o.water + ' ل' : '—';
    g('res-goal').textContent = o ? ({ cut: 'تنشيف', maintain: 'ثبات', bulk: 'تضخيم' })[o.goal] : '';
};
window.calcCalories = (explicit) => {
    const val = (id, lo, hi) => { const v = parseFloat(document.getElementById(id).value); return Number.isFinite(v) && v >= lo && v <= hi ? v : NaN; };
    const w = val('calc-weight', 30, 300), ht = val('calc-height', 120, 230), age = val('calc-age', 12, 90);
    const set = (c, p, cb, f) => { document.getElementById('res-cal').textContent = c; document.getElementById('res-pro').textContent = p; document.getElementById('res-carb').textContent = cb; document.getElementById('res-fat').textContent = f; };
    const hint = document.getElementById('calc-hint');
    const touched = ['calc-weight', 'calc-height', 'calc-age'].some(id => document.getElementById(id).value !== '');
    const bad = [isNaN(w) && 'الوزن (30–300 كغ)', isNaN(ht) && 'الطول (120–230 سم)', isNaN(age) && 'العمر (12–90 سنة)'].filter(Boolean);
    if (bad.length) { set('—', '—', '—', '—'); paintCalc(null); hint.textContent = (explicit || touched) ? `أدخل قيماً صحيحة: ${bad.join('، ')}` : ''; return; }
    hint.textContent = '';
    const female = document.getElementById('calc-gender').value === 'female', goal = document.getElementById('calc-goal').value;
    const bmr = 10 * w + 6.25 * ht - 5 * age + (female ? -161 : 5);
    let kcal = bmr * 1.55;
    if (goal === 'cut') kcal -= 450;
    if (goal === 'bulk') kcal += 350;
    kcal = Math.round(Math.max(kcal, female ? 1200 : 1500));
    const protein = Math.round(w * 2), fat = Math.round(kcal * 0.25 / 9), carbs = Math.max(0, Math.round((kcal - protein * 4 - fat * 9) / 4));
    set(kcal, `${protein} غ`, `${carbs} غ`, `${fat} غ`);
    const pP = Math.round(protein * 4 / kcal * 100), pF = Math.round(fat * 9 / kcal * 100);
    paintCalc({ bmr: Math.round(bmr), tdee: Math.round(bmr * 1.55), water: (w * 0.035).toFixed(1), p: pP, c: Math.max(0, 100 - pP - pF), f: pF, goal });
    const rc = document.querySelector('.donut'); rc.classList.remove('bump'); void rc.offsetWidth; rc.classList.add('bump');
};

window.submitJoinRequest = async (e) => {
    e.preventDefault();
    const pkg = document.getElementById('selected-package-title').textContent.replace('الباقة المختارة: ', '');
    const name = document.getElementById('req-name').value.trim();
    const phone = document.getElementById('req-phone').value.trim();
    const goal = document.getElementById('req-goal').value.trim();
    vClear(e.target);
    if (name.length < 2) return vErr('req-name', 'أدخل اسمك (حرفان على الأقل)');
    if (!/^\+?[0-9][0-9\s-]{7,15}$/.test(phone)) return vErr('req-phone', 'أدخل رقم هاتف صحيحاً (من 8 إلى 16 رقماً)');
    if (!goal) return vErr('req-goal', 'أدخل هدفك التدريبي');

    if (!FIREBASE_READY) return showErr("فايربيس غير مربوط بعد — ضع مفاتيح مشروعك في firebaseConfig");
    try {
        await addDoc(collection(db, "joinRequests"), { name, phone, package: pkg, goal, gender: document.getElementById('req-gender').value, createdAt: Date.now() });
        window.closeModal('join-modal');
        e.target.reset();
        showToast("تم إرسال طلبك بنجاح! سيتواصل معك المدرب قريباً.");
    } catch (err) { showErr("تعذر إرسال الطلب: " + err.message); }
};

// --- تسجيل الدخول (Firebase Auth) ---
window.handleLogin = async (event) => {
    const btn = event.submitter, label = btn?.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'جاري الدخول...'; }
    try { await doLogin(event); } finally { if (btn) { btn.disabled = false; btn.textContent = label; } }
};
// بعد تغيير كلمة المرور من الموقع يُنشأ حساب جديد بإيميل id.N@ ويُسجَّل رقم النسخة N في authVer/{id}
async function signInFlexible(id, pass) {
    try { return await signInWithEmailAndPassword(auth, toEmail(id), pass); }
    catch (err) {
        if (!['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(err.code) || !ID_RE.test(id)) throw err;
        let n = 0;
        try { const v = await getDoc(doc(db, "authVer", id)); n = v.exists() ? (parseInt(v.data().n) || 0) : 0; } catch (e) {}
        if (n < 2) throw err;
        return await signInWithEmailAndPassword(auth, toEmail(`${id}.${n}`), pass);
    }
}
const doLogin = async (event) => {
    event.preventDefault();
    if (!FIREBASE_READY) return showErr("فايربيس غير مربوط بعد — ضع مفاتيح مشروعك في firebaseConfig داخل app.js");
    vClear(event.target);
    const id = document.getElementById('sub-id').value.trim().toLowerCase();
    const pass = document.getElementById('sub-pass').value;
    if (!id) return vErr('sub-id', 'أدخل رقم الاشتراك');
    if (!pass) return vErr('sub-pass', 'أدخل كلمة المرور');
    try {
        await signInFlexible(id, pass); // يكمل onAuthStateChanged الدخول
    } catch (err) {
        console.error("Login Error:", err.code, err.message);
        showErr(AUTH_ERR[err.code] || "خطأ في تسجيل الدخول: " + err.message);
    }
};

function setupAppView() {
    setView(currentUser.role === 'trainee' ? 'trainee' : 'coach');
    document.getElementById('welcome-user').innerHTML = `<i class="fa-solid fa-user"></i> ${esc(currentUser.name)}`;
    document.body.classList.toggle('trainee-mode', currentUser.role === 'trainee');
    applyTheme();

    if (currentUser.role === 'trainee') {
        document.getElementById('trainee-dashboard').classList.remove('hidden');
        initTraineeApp();
    } else {
        document.getElementById('coach-dashboard').classList.remove('hidden');
        renderCoachDashboard();
    }
    renderPushCard();
    if (currentUser.mustChange) openModal('force-pass-modal');
}

window.logout = async () => {
    await flushSave().catch(() => {});
    await removeDeviceDoc();
    currentUser = null;
    clearInterval(sessionClockInterval);
    sessionRunning = false;
    document.getElementById('program-editor').classList.add('hidden');
    selectedClientId = null;
    coachData = { trainees: [], logs: [], nut: [], requests: [] };
    { const sb = document.getElementById('t-start-btn'); sb.classList.remove('running'); sb.innerHTML = '<i class="fa-solid fa-play"></i> <span>ابدأ التمرين</span>'; }
    document.querySelectorAll('[id^="trainee-view-"]').forEach(v => v.classList.add('hidden'));
    document.getElementById('trainee-view-workout').classList.remove('hidden');
    document.querySelectorAll('.b-nav-item').forEach((b, i) => b.classList.toggle('active', i === 0));
    ['push-slot-trainee', 'push-slot-coach'].forEach(id => { const el = document.getElementById(id); if (el) el.innerHTML = ''; });
    document.body.classList.remove('trainee-mode');
    applyTheme();
    window.stopTimer();
    setView('landing');
    try { await signOut(auth); } catch (e) {}
};

// ========================================================
// تطبيق المتدرب الاحترافي (Workout App Logic)
// ========================================================
let currentWeek = 1;
let weekData = {};
let saveTimer = null, pendingSave = null;
let sessionRunning = false;
const weekRef = () => doc(db, "weekLogs", `${currentUser.id}_w${currentWeek}`);
const shortDay = (n) => n.split(':').pop().replace(/\(.*?\)/g, '').trim() || n;
const fmtClock = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;

function queueSave() {
    const ref = weekRef(), day = currentTraineeDay;
    const snap = Object.fromEntries(activeExercisesState.map(ex => [ex.name, { rest: ex.restSec, sets: ex.setsData }]));
    weekData[day] = snap;
    pendingSave = () => setDoc(ref, { traineeId: currentUser.id, uid: currentUser._uid, data: { [day]: snap }, updatedAt: Date.now() }, { merge: true })
        .catch(e => showErr("تعذر الحفظ: " + e.message));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 600);
}
function flushSave() {
    clearTimeout(saveTimer);
    const p = pendingSave; pendingSave = null;
    return p ? p() : Promise.resolve();
}

async function initTraineeApp() {
    try { await loadTraineeApp(); } catch (e) { showErr("تعذر تحميل برنامجك: " + e.message); }
}
async function loadTraineeApp() {
    try { const me = await getDoc(doc(db, "users", currentUser.id)); if (me.exists()) currentUser = { ...me.data(), _uid: currentUser._uid }; } catch (e) {}
    try {
        const cs = await getDoc(doc(db, "users", currentUser.coachId || '100'));
        document.getElementById('t-coach').textContent = cs.exists() ? `مدربك: ${cs.data().name}` : '';
    } catch (e) {}
    document.getElementById('t-date').textContent = new Date().toLocaleDateString('ar-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
    const progSnap = await getDoc(doc(db, "programs", currentUser.id));
    currentUserProgram = progSnap.exists() ? (progSnap.data().days || {}) : {};
    previousPerformance = progSnap.exists() ? (progSnap.data().lastWeights || {}) : {};
    const days = Object.keys(currentUserProgram);
    if (days.length === 0) {
        document.getElementById('trainee-day-tabs').innerHTML = '';
        document.getElementById('workout-container').innerHTML = '<div class="rest-day"><i class="fa-solid fa-hourglass-start"></i>لم يقم المدرب بتعيين جدولك التدريبي بعد.</div>';
        return;
    }
    currentTraineeDay = days[0];
    currentWeek = 1;
    await loadWeek();
}

async function loadWeek() {
    document.getElementById('week-label').textContent = `الأسبوع ${currentWeek}`;
    try {
        const snap = await getDoc(weekRef());
        weekData = snap.exists() ? (snap.data().data || {}) : {};
    } catch (e) { weekData = {}; }
    renderDayTabs();
    loadDayExercisesState();
}

window.changeWeek = async (d) => {
    if (currentWeek + d < 1) return;
    flushSave();
    currentWeek += d;
    await loadWeek();
};

function renderDayTabs() {
    const days = Object.keys(currentUserProgram);
    document.getElementById('trainee-day-tabs').innerHTML = days.map((d, i) => {
        const rest = !(currentUserProgram[d] || []).length;
        return `<button class="t-day ${d === currentTraineeDay ? 'active' : ''} ${rest ? 'is-rest' : ''}" onclick="selectTraineeDay(${i})">
            <strong>${i + 1}</strong><span>${rest ? 'راحة' : esc(shortDay(d))}</span></button>`;
    }).join('');
}

window.selectTraineeDay = (idx) => {
    flushSave();
    currentTraineeDay = Object.keys(currentUserProgram)[idx];
    renderDayTabs();
    loadDayExercisesState();
};

function loadDayExercisesState() {
    const saved = weekData[currentTraineeDay] || {};
    activeExercisesState = (currentUserProgram[currentTraineeDay] || []).map(ex => {
        const sv = saved[ex.name];
        const n = parseInt(ex.sets) || 3;
        const setsData = sv?.sets?.length ? sv.sets : Array.from({ length: n }, () => ({ weight: '', reps: '', completed: false }));
        return { ...ex, restSec: sv?.rest ?? ex.restSec ?? 90, setsData };
    });
    const bx = document.getElementById('workout-container');
    bx.classList.add('enter');
    setTimeout(() => bx.classList.remove('enter'), 900);
    renderProWorkoutCards();
    loadExStore().then(() => ensureExImages(activeExercisesState.map(e => e.name))).then(ch => { if (ch) renderProWorkoutCards(); });
}

function renderProWorkoutCards() {
    const box = document.getElementById('workout-container');
    if (!activeExercisesState.length) {
        box.innerHTML = '<div class="rest-day"><i class="fa-solid fa-couch"></i>يوم راحة — استرح وتعافَ جيداً</div>';
        updateDaySummary();
        return;
    }
    box.innerHTML = activeExercisesState.map((ex, i) => {
        const done = ex.setsData.length > 0 && ex.setsData.every(s => s.completed);
        const mins = Math.round((ex.restSec / 60) * 10) / 10;
        const prev = previousPerformance[ex.name] ?? 0;
        return `<div class="ex-card ${done ? 'done' : ''} ${justCard === i ? 'pulse' : ''}" style="--i:${i}">
            <div class="ex-top"><span class="ex-num">${i + 1}</span>${exThumb(ex.name)}<h3>${esc(ex.name)}</h3><button class="ex-info" data-n="${esc(ex.name)}" onclick="openExDetail(this.dataset.n)"><i class="fa-solid fa-circle-play"></i> كيف؟</button></div>
            ${ex.notes ? `<div class="ex-note"><i class="fa-solid fa-lightbulb"></i> ${esc(ex.notes)}</div>` : ''}
            <div class="ex-ctrls">
                <label class="rest-box">راحة <input type="number" min="0" step="0.5" value="${mins}" onchange="setRest(${i}, this.value)"> د</label>
                <div class="sets-box"><button onclick="removeLastSet(${i})">−</button><span>${ex.setsData.length} مجموعات</span><button onclick="addExtraSet(${i})">+</button></div>
            </div>
            <div class="grid-head"><span></span><span>الوزن (كغ)</span><span>العدات</span><span></span></div>
            ${ex.setsData.map((s, j) => `<div class="set-line ${s.completed ? 'ok' : ''} ${justDone === `${i}-${j}` ? 'just' : ''}">
                <span class="set-n">${j + 1}</span>
                <input type="number" inputmode="decimal" placeholder="${esc(prev)}" value="${esc(s.weight)}" onchange="updateSetVal(${i},${j},'weight',this.value)">
                <input type="number" inputmode="numeric" placeholder="0" value="${esc(s.reps)}" onchange="updateSetVal(${i},${j},'reps',this.value)">
                <button class="set-ok" onclick="toggleSetComplete(${i},${j})"><i class="fa-solid fa-check"></i></button>
            </div>`).join('')}
        </div>`;
    }).join('');
    justDone = null; justCard = null;
    updateDaySummary();
}

window.setRest = (i, v) => { activeExercisesState[i].restSec = Math.max(0, Math.round(parseFloat(v) * 60) || 0); queueSave(); };
window.updateSetVal = (i, j, f, v) => { activeExercisesState[i].setsData[j][f] = v; queueSave(); updateDaySummary(); };
window.toggleSetComplete = (i, j) => {
    const ex = activeExercisesState[i], s = ex.setsData[j];
    s.completed = !s.completed;
    justDone = s.completed ? `${i}-${j}` : null;
    justCard = s.completed && ex.setsData.every(x => x.completed) ? i : null;
    if (s.completed) navigator.vibrate?.(15);
    if (s.completed && ex.restSec > 0) startFloatingTimer(ex.restSec);
    queueSave();
    renderProWorkoutCards();
};
window.addExtraSet = (i) => {
    const last = activeExercisesState[i].setsData.slice(-1)[0];
    activeExercisesState[i].setsData.push({ weight: last ? last.weight : '', reps: '', completed: false });
    queueSave(); renderProWorkoutCards();
};
window.removeLastSet = (i) => {
    if (activeExercisesState[i].setsData.length > 1) { activeExercisesState[i].setsData.pop(); queueSave(); renderProWorkoutCards(); }
};

window.toggleSession = () => {
    const btn = document.getElementById('t-start-btn');
    clearInterval(sessionClockInterval);
    if (sessionRunning) {
        sessionRunning = false;
        btn.classList.remove('running');
        btn.innerHTML = '<i class="fa-solid fa-play"></i> <span>ابدأ التمرين</span>';
        return;
    }
    sessionRunning = true;
    sessionSeconds = 0;
    btn.classList.add('running');
    btn.innerHTML = '<i class="fa-solid fa-stop"></i> <span>00:00</span>';
    const t0 = Date.now();
    sessionClockInterval = setInterval(() => {
        sessionSeconds = Math.floor((Date.now() - t0) / 1000);
        btn.querySelector('span').textContent = fmtClock(sessionSeconds);
    }, 1000);
};

// --- مؤقت الراحة العائم ---
let restEnd = 0;
function startFloatingTimer(seconds) {
    clearInterval(restInterval);
    restTotal = seconds;
    restEnd = Date.now() + seconds * 1000;
    restRemaining = seconds;
    document.getElementById('floating-rest-timer').classList.remove('hidden');
    updateFloatingTimerUI();

    restInterval = setInterval(() => {
        restRemaining = Math.ceil((restEnd - Date.now()) / 1000);
        updateFloatingTimerUI();
        if (restRemaining <= 0) {
            window.stopTimer();
            playBeepSound();
            navigator.vibrate?.(200);
            showToast("انتهى وقت الراحة! انطلق للجولة التالية 💪");
        }
    }, 250);
}

window.adjustTimer = (delta) => {
    restEnd = Math.max(Date.now() + 5000, restEnd + delta * 1000);
    restRemaining = Math.ceil((restEnd - Date.now()) / 1000);
    if (restRemaining > restTotal) restTotal = restRemaining;
    updateFloatingTimerUI();
};

window.stopTimer = () => {
    clearInterval(restInterval);
    document.getElementById('floating-rest-timer').classList.add('hidden');
};

function updateFloatingTimerUI() {
    const r = Math.max(0, restRemaining);
    const m = String(Math.floor(r / 60)).padStart(2, '0');
    const s = String(r % 60).padStart(2, '0');
    document.getElementById('timer-display').textContent = `${m}:${s}`;
    const pct = Math.max(0, (restRemaining / restTotal) * 100);
    document.getElementById('timer-bar').style.width = `${pct}%`;
}

function playBeepSound() {
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.3);
    } catch (e) {}
}

// --- حفظ الجلسة وإرسالها للمدرب في السحابة ---
window.finishWorkout = async () => {
    let completedSets = 0;
    let totalVolume = 0;
    const summaryArr = [];
    const updatedLastWeights = { ...previousPerformance };

    activeExercisesState.forEach(ex => {
        let maxW = 0;
        ex.setsData.forEach(s => {
            if (s.completed) {
                completedSets++;
                const w = parseFloat(s.weight) || 0;
                const r = parseFloat(s.reps) || 10;
                totalVolume += (w * r);
                if (w > maxW) maxW = w;
            }
        });
        if (maxW > 0) {
            summaryArr.push(`${ex.name} (${maxW} كغ)`);
            updatedLastWeights[ex.name] = maxW;
        }
    });

    if (completedSets === 0) {
        showErr("يرجى إتمام جولة واحدة على الأقل قبل حفظ التمرين!");
        return;
    }

    const note = document.getElementById('trainee-session-note').value.trim() || "لا توجد ملاحظات";

    try {
        await addDoc(collection(db, "workoutLogs"), {
            traineeId: currentUser.id,
            uid: currentUser._uid,
            traineeName: currentUser.name,
            coachId: currentUser.coachId || '100',
            day: currentTraineeDay,
            date: new Date().toLocaleDateString('ar-u-nu-latn', { weekday: 'long', month: 'short', day: 'numeric' }),
            timestamp: Date.now(),
            volume: totalVolume,
            setsDone: completedSets,
            note: note,
            details: summaryArr.join(' • ')
        });

        await setDoc(doc(db, "programs", currentUser.id), { lastWeights: updatedLastWeights }, { merge: true });

        previousPerformance = updatedLastWeights;
        document.getElementById('trainee-session-note').value = '';
        showToast("تم حفظ الجلسة وإرسال تقرير الأوزان للمدرب بنجاح!");
    } catch (err) {
        showErr("حدث خطأ أثناء الحفظ: " + err.message);
    }
};

// --- التنقل بين شاشات تطبيق المتدرب ---
window.switchTraineeView = async (viewName, btn) => {
    document.querySelectorAll('.b-nav-item').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');

    document.querySelectorAll('[id^="trainee-view-"]').forEach(v => v.classList.add('hidden'));

    document.getElementById(`trainee-view-${viewName}`).classList.remove('hidden');

    if (viewName === 'history') loadTraineeHistory();
    if (viewName === 'nutrition') loadNutrition();
    if (viewName === 'stats') loadTraineeStats();
};

async function loadTraineeHistory() {
    const list = document.getElementById('trainee-history-list');
    list.innerHTML = '<p class="text-muted">جاري تحميل السجل...</p>';

    const logs = [];
    try {
        const snap = await getDocs(query(collection(db, "workoutLogs"), where("traineeId", "==", currentUser.id)));
        snap.forEach(d => logs.push(d.data()));
    } catch (e) { list.innerHTML = '<div class="card">تعذر تحميل السجل، تحقق من الاتصال وأعد المحاولة.</div>'; return; }
    logs.sort((a, b) => b.timestamp - a.timestamp);

    if (logs.length === 0) {
        list.innerHTML = '<div class="card">لم تقم بتسجيل أي جلسة تدريبية بعد.</div>';
        return;
    }

    list.innerHTML = logs.map(l => `
        <div class="log-card">
            <div style="display:flex; justify-content:space-between;">
                <strong>${esc(l.day)}</strong>
                <span class="text-muted">${esc(l.date)}</span>
            </div>
            <p class="mt-half" style="color:var(--primary); font-weight:700;">الحجم المرفوع: ${l.volume?.toLocaleString('en-US') || 0} كغ (${l.setsDone} جولات)</p>
            <p class="text-muted mt-half">${esc(l.details)}</p>
        </div>
    `).join('');
}

window.calculate1RM = () => {
    const wEl = document.getElementById('rm-weight'), rEl = document.getElementById('rm-reps');
    const w = parseFloat(wEl.value), r = parseFloat(rEl.value);
    const out = document.getElementById('rm-output'), pc = document.getElementById('rm-percentages');
    if (!(w > 0 && w <= 1000) || !Number.isInteger(r) || r < 1 || r > 30) {
        out.textContent = '—';
        pc.innerHTML = (wEl.value !== '' || rEl.value !== '') ? '<p class="text-muted">أدخل وزناً أكبر من صفر وتكراراً صحيحاً بين 1 و30</p>' : '';
        return;
    }
    const oneRM = r === 1 ? w : Math.round(w * (1 + r / 30) * 10) / 10;
    out.textContent = `${oneRM} كغ`;
    pc.innerHTML = [95, 90, 85, 80, 75, 70].map(p => `<div class="rm-pct-card"><span class="text-muted">${p}%</span><br><strong>${Math.round(oneRM * p / 100)} كغ</strong></div>`).join('')
        + (r > 12 ? '<p class="text-muted" style="grid-column:1/-1">الدقة أقل عند أكثر من 12 تكراراً</p>' : '');
};

// ========================================================
// لوحة تحكم المدرب (إدارة حية عبر السحابة)
// ========================================================
async function renderCoachDashboard() {
    document.getElementById('admin-tab-btn').classList.toggle('hidden', !isAdmin());
    try { await loadCoachDashboard(); } catch (e) { showErr("تعذر تحميل لوحة المدرب: " + e.message); }
}
async function loadCoachDashboard() {
    const myId = currentUser.id;
    const usersSnap = await getDocs(query(collection(db, "users"), where("coachId", "==", myId)));
    const trainees = [];
    usersSnap.forEach(d => { const u = d.data(); if (u.role === 'trainee') trainees.push(u); });

    const logsSnap = await getDocs(query(collection(db, "workoutLogs"), where("coachId", "==", myId)));
    const logs = [];
    logsSnap.forEach(d => logs.push(d.data()));
    logs.sort((a, b) => b.timestamp - a.timestamp);

    const reqSnap = await getDocs(collection(db, "joinRequests"));
    const requests = [];
    reqSnap.forEach(d => requests.push({ ...d.data(), rid: d.id }));
    const nut = [];
    try { const ns = await getDocs(query(collection(db, "nutrition"), where("coachId", "==", myId))); ns.forEach(d => nut.push(d.data())); } catch (e) {}
    coachData = { trainees, logs, nut, requests };

    document.getElementById('stat-total-clients').textContent = trainees.length;
    document.getElementById('stat-compliance').textContent = (() => {
        const wk = Date.now() - 7 * 864e5;
        const active = new Set(logs.filter(l => l.timestamp > wk).map(l => l.traineeId));
        return trainees.length ? Math.round(active.size / trainees.length * 100) + "%" : "0%";
    })();
    document.getElementById('stat-total-logs').textContent = logs.length;
    { const ring = document.getElementById('stat-compliance').closest('.stat-card'); if (ring) ring.style.setProperty('--p', parseInt(document.getElementById('stat-compliance').textContent) || 0); }
    document.getElementById('req-count-badge').textContent = requests.length;
    renderCoachProgress(trainees, logs);

    renderLogFilter();
    renderLogs();
    renderRoster();
    renderIdleAlert();

    document.getElementById('join-requests-list').innerHTML = requests.length === 0 
        ? '<p class="text-muted">لا توجد طلبات اشتراك جديدة.</p>'
        : requests.map(req => `
            <div class="card">
                <h3>${esc(req.name)}</h3>
                <p class="text-primary">${esc(req.package)}</p>
                <p>الهاتف: ${esc(req.phone)}</p>
                <p>الهدف: ${esc(req.goal)}</p>
                <p>الجنس: ${gInfo(req.gender)[0]}</p>
                <button class="btn-primary full-width mt-1" data-rid="${esc(req.rid)}" onclick="approveRequest(this.dataset.rid)">تفعيل كمشترك</button>
            </div>
        `).join('');
}

window.switchCoachTab = (tabName, btn) => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.tab-content').forEach(t => t.classList.add('hidden'));
    document.getElementById(`coach-${tabName}-tab`).classList.remove('hidden');
    if (tabName === 'settings') fillSettingsForm();
    if (tabName === 'admin') renderAdmin();
};

window.handleAddClient = async (e) => {
    e.preventDefault();
    const form = e.target;
    const name = document.getElementById('new-client-name').value.trim();
    const id = document.getElementById('new-client-id').value.trim().toLowerCase();
    const pass = document.getElementById('new-client-pass').value;
    const goal = document.getElementById('new-client-goal').value.trim();
    vClear(form);
    if (name.length < 2) return vErr('new-client-name', 'أدخل اسم المتدرب (حرفان على الأقل)');
    if (!ID_RE.test(id)) return vErr('new-client-id', ID_MSG);
    { const bad = passRuleErr(pass, 'trainee'); if (bad) return vErr('new-client-pass', bad); }
    if (!goal) return vErr('new-client-goal', 'أدخل الهدف التدريبي');
    const gender = document.getElementById('new-client-gender').value;

    try {
        await provisionAccount(id, pass, async (uid) => {
            await setDoc(doc(db, "users", id), { id, uid, name, role: "trainee", coachId: currentUser.id, goal, gender, compliance: "100%", mustChange: true });
            await setDoc(doc(db, "programs", id), { uid, days: { "اليوم 1: تدريب عام": [] }, lastWeights: {} });
        });
        try { await navigator.clipboard.writeText(`رقم الاشتراك: ${id}\nكلمة المرور: ${pass}`); } catch (x) {}
        window.closeModal('add-client-modal');
        form.reset();
        renderCoachDashboard();
        showToast(`تمت إضافة ${name} — الرقم ${id} وكلمة المرور ${pass} (تظهر هنا مرة واحدة فقط)`, 'ok', 9000);
    } catch (err) { showErr(AUTH_ERR[err.code] || "تعذر الإنشاء: " + err.message); }
};

window.approveRequest = async (rid) => {
    try {
        const reqSnap = await getDoc(doc(db, "joinRequests", rid));
        if (!reqSnap.exists()) return;
        const { name, goal, gender } = reqSnap.data();
        const pw = genPass();
        let newId = null;
        for (let i = 0; i < 12 && !newId; i++) {
            const cand = String(Math.floor(102 + Math.random() * 890));
            try {
                await provisionAccount(cand, pw, async (uid) => {
                    await setDoc(doc(db, "users", cand), { id: cand, uid, name, role: "trainee", coachId: currentUser.id, goal, gender: gender || "", compliance: "جديد", mustChange: true });
                    await setDoc(doc(db, "programs", cand), { uid, days: { "اليوم 1: تدريب تأسيسي": [] }, lastWeights: {} });
                });
                newId = cand;
            } catch (e) { if (e.code !== 'auth/email-already-in-use') throw e; }
        }
        if (!newId) return showErr("تعذر توليد رقم اشتراك متاح، أعد المحاولة");
        await deleteDoc(doc(db, "joinRequests", rid));
        renderCoachDashboard();
        try { navigator.clipboard.writeText(`رقم الاشتراك: ${newId}\nكلمة المرور: ${pw}`); } catch (e2) {}
        showToast(`تم تفعيل ${name} — الرقم ${newId} وكلمة المرور ${pw} (نُسخت للحافظة)`, 'ok', 9000);
    } catch (err) { showErr("تعذر التفعيل: " + err.message); }
};

window.openProgramEditor = async (clientId, clientName) => {
    selectedClientId = clientId;
    document.getElementById('program-editor').classList.remove('hidden');
    document.getElementById('editing-client-name').textContent = `الجدول التدريبي: ${clientName}`;

    try {
        const progSnap = await getDoc(doc(db, "programs", clientId));
        selectedClientProgram = progSnap.exists() ? (progSnap.data().days || { "اليوم 1": [] }) : { "اليوم 1": [] };
    } catch (err) { return showErr("تعذر تحميل برنامج المتدرب: " + err.message); }
    if (!Object.keys(selectedClientProgram).length) selectedClientProgram = { "اليوم 1": [] };

    const days = Object.keys(selectedClientProgram);
    selectedEditorDay = days[0];
    renderEditorDays();
    renderEditorExercises();
    initEditorTools();
};

window.closeEditor = () => document.getElementById('program-editor').classList.add('hidden');

function renderEditorDays() {
    const days = Object.keys(selectedClientProgram);
    document.getElementById('editor-day-tabs').innerHTML = days.map((day, i) => `
        <button class="day-tab ${day === selectedEditorDay ? 'active' : ''}" onclick="selectEditorDay(${i})">${esc(day)}</button>
    `).join('');
}

window.selectEditorDay = (i) => {
    selectedEditorDay = Object.keys(selectedClientProgram)[i];
    renderEditorDays();
    renderEditorExercises();
};

window.addNewDayToClient = async () => {
    const dayName = document.getElementById('new-day-name').value.trim();
    if (!dayName || selectedClientProgram[dayName]) return;
    selectedClientProgram[dayName] = [];
    selectedEditorDay = dayName;
    document.getElementById('new-day-name').value = '';
    await syncProgramToCloud();
    renderEditorDays();
    renderEditorExercises();
};

function renderEditorExercises() {
    const list = document.getElementById('editor-exercises-list');
    const exercises = selectedClientProgram[selectedEditorDay] || [];
    list.innerHTML = exercises.length === 0
        ? '<p class="text-muted">لا توجد تمارين في هذا اليوم — طبّق قالباً أو أضف من بنك التمارين.</p>'
        : `<div class="ex-edit ex-head text-muted"><span>التمرين</span><span>جولات</span><span>تكرار</span><span>راحة (ث)</span><span>ملاحظات</span><span></span></div>` +
        exercises.map((ex, i) => `
            <div class="editor-ex-item ex-edit">
                <input class="ee-name" value="${esc(ex.name)}" placeholder="اسم التمرين" onchange="editEx(${i},'name',this.value)">
                <input type="number" value="${esc(ex.sets)}" title="الجولات" onchange="editEx(${i},'sets',this.value)">
                <input value="${esc(ex.reps)}" title="التكرارات" onchange="editEx(${i},'reps',this.value)">
                <input type="number" value="${esc(ex.restSec || 90)}" title="الراحة بالثواني" onchange="editEx(${i},'restSec',this.value)">
                <input class="ee-n" value="${esc(ex.notes || '')}" placeholder="ملاحظات" onchange="editEx(${i},'notes',this.value)">
                <div class="ee-btns">
                    <button class="btn-secondary btn-sm" onclick="moveEx(${i},-1)">↑</button>
                    <button class="btn-secondary btn-sm" onclick="moveEx(${i},1)">↓</button>
                    <button class="btn-danger btn-sm" onclick="removeExercise(${i})"><i class="fa-solid fa-trash"></i></button>
                </div>
            </div>`).join('');
    renderEditorStats();
}

window.addExerciseToClient = async () => {
    const name = document.getElementById('new-ex-name').value.trim();
    const sets = parseInt(document.getElementById('new-ex-sets').value);
    const reps = document.getElementById('new-ex-reps').value.trim();
    const restSec = parseInt(document.getElementById('new-ex-rest').value) || 90;
    const notes = document.getElementById('new-ex-notes').value.trim();

    if (!name || !sets || !reps) return showErr("يرجى تعبئة الحقول الأساسية.");

    selectedClientProgram[selectedEditorDay].push({ name, sets, reps, restSec, notes });
    document.getElementById('new-ex-name').value = '';
    document.getElementById('new-ex-sets').value = '';
    document.getElementById('new-ex-reps').value = '';
    document.getElementById('new-ex-rest').value = '';
    document.getElementById('new-ex-notes').value = '';

    await syncProgramToCloud();
    renderEditorExercises();
    showToast("تمت إضافة التمرين وحفظه في السحابة!");
};

window.removeExercise = async (index) => {
    selectedClientProgram[selectedEditorDay].splice(index, 1);
    await syncProgramToCloud();
    renderEditorExercises();
};

async function syncProgramToCloud() {
    const userSnap = await getDoc(doc(db, "users", selectedClientId));
    const clientUid = userSnap.exists() ? (userSnap.data().uid || '') : '';
    const progSnap = await getDoc(doc(db, "programs", selectedClientId));
    const lastWeights = progSnap.exists() ? (progSnap.data().lastWeights || {}) : {};
    await setDoc(doc(db, "programs", selectedClientId), {
        uid: clientUid,
        days: selectedClientProgram,
        lastWeights: lastWeights
    }, { merge: true });
}

// ========================================================
// تفاعلات الواجهة (حركة، توهج، إغلاق النوافذ)
// ========================================================
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.modal:not(.no-dismiss)').forEach(m => m.classList.add('hidden')); });
document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m && !m.classList.contains('no-dismiss')) m.classList.add('hidden'); }));
window.addEventListener('scroll', () => document.getElementById('main-navbar').classList.toggle('scrolled', window.scrollY > 10), { passive: true });
document.addEventListener('pointermove', e => {
    if (e.pointerType !== 'mouse') return;
    const c = e.target.closest?.('.card, .stat-card');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`);
    c.style.setProperty('--my', `${e.clientY - r.top}px`);
});
const revealObserver = new IntersectionObserver(entries => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('in'); revealObserver.unobserve(en.target); }
}), { threshold: 0.12 });
document.querySelectorAll('#landing-page .card, #landing-page .section-header-center, .calc-container, .faq-item, .cta-banner').forEach(el => {
    el.classList.add('reveal');
    revealObserver.observe(el);
});


// ========================================================
// قوالب المدرب وبنك التمارين (قابلة للتعديل بعد التطبيق)
// ========================================================
const LIB = {
    "صدر": [["ضغط بار مستوي",4,"8-10",120],["ضغط دمبل مائل للأعلى",4,"8-12",90],["تجميع كيبل",3,"12-15",60],["تجميع دمبل",3,"10-12",90],["ضغط جهاز",3,"10-12",90],["متوازي (Dips)",3,"8-12",90]],
    "ظهر": [["سحب أمامي واسع",4,"10-12",90],["تجديف بار",4,"8-10",120],["تجديف كيبل جالس",3,"10-12",90],["سحب ذراع مستقيم",3,"12-15",60],["رفعة ميتة",3,"5-6",180],["عقلة",3,"6-10",120]],
    "أكتاف": [["ضغط أكتاف دمبل",4,"8-10",90],["رفرفة جانبي",4,"12-15",60],["رفرفة أمامي",3,"12-15",60],["رفرفة خلفي",3,"12-15",60],["ضغط أرنولد",3,"10-12",90],["سحب للوجه",3,"15",60]],
    "باي": [["باي بار",3,"8-12",75],["باي دمبل تبادلي",3,"10-12",60],["باي هامر",3,"10-12",60],["باي تركيز",3,"12",60]],
    "ترايسبس": [["ترايسبس حبل",3,"12-15",60],["ترايسبس فرنسي",3,"10-12",75],["ضغط ضيق",3,"8-10",90],["ترايسبس خلف الرأس كيبل",3,"12",60]],
    "أرجل": [["سكوات بار",4,"6-10",150],["ضغط أرجل",4,"10-12",120],["رومانيان ديدلفت",3,"8-10",120],["تمديد أرجل",3,"12-15",60],["ثني أرجل",3,"12",60],["لانجز",3,"10 لكل رجل",90],["سمانة واقف",4,"15",45]],
    "بطن": [["كرنش",3,"15-20",45],["رفع أرجل",3,"12-15",45],["بلانك",3,"45 ثانية",45],["كرنش كيبل",3,"12-15",45]]
};
const TPL = {
    "دفع Push": ["ضغط بار مستوي","ضغط دمبل مائل للأعلى","تجميع كيبل","ضغط أكتاف دمبل","رفرفة جانبي","ترايسبس حبل"],
    "سحب Pull": ["سحب أمامي واسع","تجديف بار","تجديف كيبل جالس","رفرفة خلفي","باي بار","باي هامر"],
    "أرجل Legs": ["سكوات بار","ضغط أرجل","رومانيان ديدلفت","تمديد أرجل","ثني أرجل","سمانة واقف"],
    "علوي Upper": ["ضغط بار مستوي","تجديف بار","ضغط أكتاف دمبل","سحب أمامي واسع","باي دمبل تبادلي","ترايسبس فرنسي"],
    "جسم كامل Full Body": ["سكوات بار","ضغط بار مستوي","تجديف بار","ضغط أكتاف دمبل","باي بار","بلانك"],
    "صدر وترايسبس": ["ضغط بار مستوي","ضغط دمبل مائل للأعلى","تجميع دمبل","ضغط ضيق","ترايسبس حبل","ترايسبس فرنسي"],
    "ظهر وباي": ["رفعة ميتة","سحب أمامي واسع","تجديف كيبل جالس","سحب ذراع مستقيم","باي بار","باي تركيز"],
    "أكتاف وبطن": ["ضغط أرنولد","رفرفة جانبي","رفرفة أمامي","رفرفة خلفي","كرنش","رفع أرجل"]
};
const LIB_MAP = Object.fromEntries(Object.values(LIB).flat().map(e => [e[0], e]));
const mkEx = (e) => ({ name: e[0], sets: e[1], reps: e[2], restSec: e[3], notes: '' });
let customTemplates = [];

async function initEditorTools() {
    try {
        const snap = await getDocs(collection(db, "templates"));
        customTemplates = [];
        snap.forEach(d => customTemplates.push({ id: d.id, ...d.data() }));
    } catch (e) { customTemplates = []; }
    document.getElementById('tpl-select').innerHTML =
        `<optgroup label="قوالب جاهزة">${Object.keys(TPL).map(k => `<option value="b:${esc(k)}">${esc(k)}</option>`).join('')}</optgroup>` +
        (customTemplates.length ? `<optgroup label="قوالبي">${customTemplates.map(t => `<option value="c:${esc(t.id)}">${esc(t.name)}</option>`).join('')}</optgroup>` : '');
    const g = document.getElementById('lib-group');
    if (!g.options.length) g.innerHTML = Object.keys(LIB).map(k => `<option>${k}</option>`).join('');
    try {
        const us = await getDoc(doc(db, "users", selectedClientId));
        const t = us.data()?.targets || {};
        ['kcal', 'p', 'c', 'f'].forEach(k => document.getElementById('tg-' + k).value = t[k] ?? '');
    } catch (e) {}
    window.renderLibrary();
}

function currentTemplate() {
    const [kind, key] = document.getElementById('tpl-select').value.split(/:(.*)/s);
    if (kind === 'b') return { name: key, list: TPL[key].map(n => mkEx(LIB_MAP[n])) };
    const t = customTemplates.find(x => x.id === key);
    return t ? { name: t.name, list: JSON.parse(JSON.stringify(t.exercises)) } : null;
}

window.applyTemplate = async (mode) => {
    const t = currentTemplate();
    if (!t) return;
    if (mode === 'new') {
        let name = t.name, n = 2;
        while (selectedClientProgram[name]) name = `${t.name} ${n++}`;
        selectedClientProgram[name] = t.list;
        selectedEditorDay = name;
    } else {
        selectedClientProgram[selectedEditorDay].push(...t.list);
    }
    await syncProgramToCloud();
    renderEditorDays(); renderEditorExercises();
    showToast(`تم تطبيق «${t.name}» — عدّل التمارين كما تريد`);
};

window.saveDayAsTemplate = async () => {
    const list = selectedClientProgram[selectedEditorDay] || [];
    if (!list.length) return showErr("لا توجد تمارين في هذا اليوم لحفظها");
    const name = (window.prompt("اسم القالب:", shortDay(selectedEditorDay)) || '').trim();
    if (!name) return;
    try {
        await addDoc(collection(db, "templates"), { name, exercises: list, ownerId: currentUser.id, createdAt: Date.now() });
        await initEditorTools();
        showToast("تم حفظ القالب ضمن «قوالبي»");
    } catch (e) { showErr("تعذر الحفظ: " + e.message); }
};

window.renderLibrary = () => {
    const g = document.getElementById('lib-group').value;
    document.getElementById('lib-chips').innerHTML = (LIB[g] || []).map(e =>
        `<button class="chip" data-n="${esc(e[0])}" onclick="addFromLibrary(this.dataset.n)">+ ${esc(e[0])}</button>`).join('');
};

window.addFromLibrary = async (name) => {
    selectedClientProgram[selectedEditorDay].push(mkEx(LIB_MAP[name]));
    await syncProgramToCloud();
    renderEditorExercises();
    showToast(`أُضيف: ${name}`);
};

window.editEx = async (i, field, value) => {
    const ex = selectedClientProgram[selectedEditorDay][i];
    ex[field] = (field === 'sets' || field === 'restSec') ? (parseInt(value) || ex[field]) : value.trim();
    await syncProgramToCloud();
};

window.moveEx = async (i, d) => {
    const a = selectedClientProgram[selectedEditorDay], j = i + d;
    if (j < 0 || j >= a.length) return;
    [a[i], a[j]] = [a[j], a[i]];
    await syncProgramToCloud();
    renderEditorExercises();
};

window.removeCurrentDay = async () => {
    if (Object.keys(selectedClientProgram).length < 2) return showErr("لازم يبقى يوم واحد على الأقل");
    if (!confirm(`حذف «${selectedEditorDay}» بكل تمارينه؟`)) return;
    delete selectedClientProgram[selectedEditorDay];
    selectedEditorDay = Object.keys(selectedClientProgram)[0];
    await syncProgramToCloud();
    renderEditorDays(); renderEditorExercises();
};


// ========================================================
// إحصائيات وسعرات (المتدرب + المدرب)
// ========================================================
const DEF_T0 = { kcal: 2200, p: 160, c: 250, f: 70 };
let DEF_T = { ...DEF_T0 };
const getTargets = (u) => ({ ...DEF_T, ...(u?.targets || {}) });
const num = (v) => parseFloat(v) || 0;
const dayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const nutRef = (id, key) => doc(db, "nutrition", `${id}_${key}`);
const QUICK = [["بيضة",78,6,0.6,5],["صدر دجاج 100غ",165,31,0,3.6],["أرز مطبوخ 100غ",130,2.7,28,0.3],["شوفان 40غ",150,5,27,3],["موزة",105,1.3,27,0.4],["زبادي يوناني 170غ",100,17,6,0.7],["لوز 28غ",164,6,6,14],["سكوب بروتين",120,24,3,1.5],["رغيف خبز عربي",165,5.5,33,1],["تونة علبة",120,26,0,1]];
let meals = [];

function updateDaySummary() {
    const el = document.getElementById('day-summary');
    const ex = activeExercisesState;
    if (!ex.length) { el.innerHTML = ''; return; }
    let total = 0, done = 0, vol = 0;
    ex.forEach(e => e.setsData.forEach(s => { total++; if (s.completed) { done++; vol += num(s.weight) * (num(s.reps) || 10); } }));
    const mins = Math.round(ex.reduce((a, e) => a + e.setsData.length * (45 + (e.restSec || 90)), 0) / 60);
    const pct = total ? Math.round(done / total * 100) : 0;
    el.innerHTML = `<div class="ds-top"><strong>${done}/${total} جولة</strong><span>${pct}%</span></div>
        <div class="mbar-bg"><i class="m-t" style="width:${pct}%"></i></div>
        <div class="ds-chips"><span><i class="fa-solid fa-weight-hanging"></i> ${Math.round(vol).toLocaleString('en-US')} كغ</span><span><i class="fa-regular fa-clock"></i> ~${mins} د</span><span><i class="fa-solid fa-dumbbell"></i> ${ex.length} تمارين</span></div>`;
}

async function loadNutrition() {
    document.getElementById('quick-foods').innerHTML = QUICK.map((q, i) => `<button class="chip" onclick="quickMeal(${i})">+ ${esc(q[0])}</button>`).join('');
    try {
        const snap = await getDoc(nutRef(currentUser.id, dayKey()));
        meals = snap.exists() ? (snap.data().meals || []) : [];
    } catch (e) { meals = []; }
    renderNutrition();
}
const sumMeals = (list) => list.reduce((a, m) => ({ kcal: a.kcal + num(m.kcal), p: a.p + num(m.p), c: a.c + num(m.c), f: a.f + num(m.f) }), { kcal: 0, p: 0, c: 0, f: 0 });
function renderNutrition() {
    const t = getTargets(currentUser), s = sumMeals(meals);
    const R = 54, C = 2 * Math.PI * R, pct = Math.min(1, s.kcal / t.kcal);
    document.getElementById('nut-ring').innerHTML = `<svg viewBox="0 0 140 140"><circle cx="70" cy="70" r="${R}" class="ring-bg"/><circle cx="70" cy="70" r="${R}" class="ring-fg" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct)}" transform="rotate(-90 70 70)"/></svg><div class="ring-txt"><strong>${Math.round(s.kcal)}</strong><span>من ${t.kcal} سعرة</span></div>`;
    const bar = (l, v, g, cls) => `<div class="mbar"><div class="mbar-top"><span>${l}</span><span>${Math.round(v)} / ${g} غ</span></div><div class="mbar-bg"><i class="${cls}" style="width:${Math.min(100, v / g * 100)}%"></i></div></div>`;
    document.getElementById('nut-macros').innerHTML = bar('بروتين', s.p, t.p, 'm-p') + bar('كارب', s.c, t.c, 'm-c') + bar('دهون', s.f, t.f, 'm-f');
    document.getElementById('nut-remaining').textContent = s.kcal <= t.kcal ? `المتبقي ${Math.round(t.kcal - s.kcal)} سعرة` : `تجاوزت الهدف بـ ${Math.round(s.kcal - t.kcal)} سعرة`;
    document.getElementById('meal-list').innerHTML = meals.length
        ? meals.map((m, i) => `<div class="meal-row"><div><strong>${esc(m.name)}</strong><br><span class="text-muted">${Math.round(m.kcal)} سعرة · بروتين ${Math.round(m.p)} · كارب ${Math.round(m.c)} · دهون ${Math.round(m.f)}</span></div><button class="btn-ghost" onclick="removeMeal(${i})"><i class="fa-solid fa-trash"></i></button></div>`).join('')
        : '<p class="text-muted">لم تسجّل أي وجبة اليوم.</p>';
}
async function saveMeals() {
    const s = sumMeals(meals);
    try {
        await setDoc(nutRef(currentUser.id, dayKey()), { traineeId: currentUser.id, uid: currentUser._uid, coachId: currentUser.coachId || '100', date: dayKey(), meals, kcal: Math.round(s.kcal), p: Math.round(s.p), c: Math.round(s.c), f: Math.round(s.f), updatedAt: Date.now() });
    } catch (e) { showErr("تعذر الحفظ: " + e.message); }
}
window.addMeal = async (e) => {
    e.preventDefault(); vClear(e.target);
    const g = (id) => document.getElementById(id).value;
    if (!g('meal-name').trim()) return vErr('meal-name', 'أدخل اسم الوجبة');
    if (!(num(g('meal-kcal')) > 0)) return vErr('meal-kcal', 'أدخل سعرات أكبر من صفر');
    for (const k of ['p', 'c', 'f']) if (num(g('meal-' + k)) < 0) return vErr('meal-' + k, 'القيمة لا يمكن أن تكون سالبة');
    meals.push({ name: g('meal-name').trim(), kcal: num(g('meal-kcal')), p: num(g('meal-p')), c: num(g('meal-c')), f: num(g('meal-f')) });
    e.target.reset(); renderNutrition(); await saveMeals();
};
window.quickMeal = async (i) => {
    const q = QUICK[i];
    meals.push({ name: q[0], kcal: q[1], p: q[2], c: q[3], f: q[4] });
    renderNutrition(); await saveMeals(); showToast(`أُضيف: ${q[0]}`);
};
window.removeMeal = async (i) => { meals.splice(i, 1); renderNutrition(); await saveMeals(); };

function barsHtml(vals, labels, goal) {
    const max = Math.max(...vals, goal || 0, 1);
    return `<div class="bars">${vals.map((v, i) => `<div class="bar-col"><div class="bar-val">${v ? Math.round(v).toLocaleString('en-US') : ''}</div><div class="bar-wrap"><div class="bar ${goal && v > goal ? 'over' : ''}" style="height:${Math.max(3, v / max * 100)}%"></div></div><span>${labels[i]}</span></div>`).join('')}</div>`;
}
async function loadTraineeStats() {
    const box = document.getElementById('trainee-stats-body');
    box.innerHTML = '<p class="text-muted">جاري التحميل...</p>';
    const logs = [];
    try {
        const ls = await getDocs(query(collection(db, "workoutLogs"), where("traineeId", "==", currentUser.id)));
        ls.forEach(d => logs.push(d.data()));
    } catch (e) { box.innerHTML = '<div class="card">تعذر تحميل الإحصائيات.</div>'; return; }
    logs.sort((a, b) => a.timestamp - b.timestamp);
    const wk = Date.now() - 7 * 864e5, l7 = logs.filter(l => l.timestamp > wk);
    const best = logs.reduce((a, l) => Math.max(a, l.volume || 0), 0);
    const days = Array.from({ length: 7 }, (_, i) => new Date(Date.now() - (6 - i) * 864e5));
    const kc = await Promise.all(days.map(async d => { try { const sn = await getDoc(nutRef(currentUser.id, dayKey(d))); return sn.exists() ? (sn.data().kcal || 0) : 0; } catch (e) { return 0; } }));
    const logged = kc.filter(Boolean), avg = logged.length ? Math.round(logged.reduce((a, b) => a + b, 0) / logged.length) : 0;
    const t = getTargets(currentUser), last8 = logs.slice(-8);
    const tile = (v, l) => `<div class="tile"><strong>${v}</strong><span>${l}</span></div>`;
    const top = Object.entries(previousPerformance).sort((a, b) => b[1] - a[1]).slice(0, 6);
    box.innerHTML = `<div class="tiles">${tile(l7.length, 'جلسات هذا الأسبوع')}${tile(l7.reduce((a, l) => a + (l.volume || 0), 0).toLocaleString('en-US'), 'حجم الأسبوع (كغ)')}${tile(logs.length, 'إجمالي الجلسات')}${tile(Math.round(best).toLocaleString('en-US'), 'أفضل جلسة (كغ)')}</div>
        <div class="card"><h3>حجم آخر الجلسات (كغ)</h3>${last8.length ? barsHtml(last8.map(l => l.volume || 0), last8.map(l => new Date(l.timestamp).toLocaleDateString('ar-u-nu-latn', { day: 'numeric', month: 'numeric' }))) : '<p class="text-muted mt-half">لا توجد جلسات بعد.</p>'}</div>
        <div class="card mt-1"><h3>السعرات آخر 7 أيام</h3><p class="text-muted">الهدف ${t.kcal} · المتوسط ${avg || '—'} <span class="text-muted">(الأحمر = فوق الهدف)</span></p>${barsHtml(kc, days.map(d => d.toLocaleDateString('ar-u-nu-latn', { weekday: 'short' })), t.kcal)}</div>
        <div class="card mt-1"><h3>أفضل أوزانك المسجلة</h3>${top.length ? top.map(([n, w]) => `<div class="meal-row"><strong>${esc(n)}</strong><span class="tag-success">${w} كغ</span></div>`).join('') : '<p class="text-muted mt-half">ستظهر بعد إنهاء أول جلسة.</p>'}</div>`;
}

async function renderCoachProgress(trainees, logs) {
    const box = document.getElementById('coach-progress');
    const wk = Date.now() - 7 * 864e5, cutoff = dayKey(new Date(wk)), nut = coachData.nut;
    box.innerHTML = trainees.length ? trainees.map(u => {
        const ls = logs.filter(l => l.traineeId === u.id), l7 = ls.filter(l => l.timestamp > wk);
        const vol7 = l7.reduce((a, l) => a + (l.volume || 0), 0);
        const n7 = nut.filter(n => n.traineeId === u.id && n.date >= cutoff && n.kcal > 0);
        const avg = n7.length ? Math.round(n7.reduce((a, n) => a + n.kcal, 0) / n7.length) : 0;
        const t = getTargets(u);
        return `<div class="card"><div class="prog-top"><h3>${esc(u.name)}</h3><span class="tag-success">${l7.length} جلسات / أسبوع</span></div>
            <div class="prog-grid"><div><strong>${vol7.toLocaleString('en-US')}</strong><span>حجم الأسبوع (كغ)</span></div><div><strong>${avg || '—'}</strong><span>متوسط السعرات / ${t.kcal}</span></div><div><strong>${ls.length}</strong><span>إجمالي الجلسات</span></div></div>
            <div class="mbar-bg mt-1"><i class="m-p" style="width:${Math.min(100, avg / t.kcal * 100)}%"></i></div>
            <p class="text-muted mt-half">${ls[0] ? 'آخر جلسة: ' + esc(ls[0].date) : 'لا توجد جلسات بعد'}</p></div>`;
    }).join('') : '<p class="text-muted">لا يوجد مشتركون بعد.</p>';
}
window.saveTargets = async () => {
    const g = (k) => parseInt(document.getElementById('tg-' + k).value) || null;
    const targets = { kcal: g('kcal'), p: g('p'), c: g('c'), f: g('f') };
    Object.keys(targets).forEach(k => targets[k] === null && delete targets[k]);
    try { await setDoc(doc(db, "users", selectedClientId), { targets }, { merge: true }); showToast("تم حفظ الأهداف الغذائية للمتدرب"); }
    catch (e) { showErr("تعذر الحفظ: " + e.message); }
};
function renderEditorStats() {
    const el = document.getElementById('editor-stats');
    const ex = selectedClientProgram[selectedEditorDay] || [];
    const sets = ex.reduce((a, e) => a + (parseInt(e.sets) || 0), 0);
    const mins = Math.round(ex.reduce((a, e) => a + (parseInt(e.sets) || 0) * (45 + (parseInt(e.restSec) || 90)), 0) / 60);
    const all = Object.values(selectedClientProgram);
    const total = all.flat().reduce((a, e) => a + (parseInt(e.sets) || 0), 0);
    el.innerHTML = [['تمارين اليوم', ex.length], ['جولات اليوم', sets], ['المدة التقديرية', mins + ' د'], ['جولات البرنامج', total], ['أيام البرنامج', all.length]]
        .map(([l, v]) => `<div><strong>${v}</strong><span>${l}</span></div>`).join('');
}


// ========================================================
// قائمة المشتركين: بحث + فلتر الجنس والحالة + ترتيب + إجراءات سريعة
// ========================================================
let coachData = { trainees: [], logs: [], nut: [], requests: [] };
const rosterFilter = { q: '', gender: 'all', status: 'all', sort: 'name' };
const GENDER = { male: ['ذكر', 'fa-mars', 'g-m'], female: ['أنثى', 'fa-venus', 'g-f'] };
const gInfo = (g) => GENDER[g] || ['غير محدد', 'fa-user', 'g-u'];
const STATUS = { active: ['نشط', 'st-a'], idle: ['خامل', 'st-i'], new: ['جديد', 'st-n'] };
const ago = (ts) => { if (!ts) return 'لا يوجد'; const d = Math.floor((Date.now() - ts) / 864e5); return d <= 0 ? 'اليوم' : d === 1 ? 'أمس' : `منذ ${d} أيام`; };
const findT = (id) => coachData.trainees.find(u => u.id === id);

function traineeStats(u) {
    const wk = Date.now() - 7 * 864e5, cutoff = dayKey(new Date(wk));
    const ls = coachData.logs.filter(l => l.traineeId === u.id), l7 = ls.filter(l => l.timestamp > wk);
    const n7 = coachData.nut.filter(n => n.traineeId === u.id && n.date >= cutoff && n.kcal > 0);
    return { total: ls.length, s7: l7.length, last: ls[0]?.timestamp || 0, avg: n7.length ? Math.round(n7.reduce((a, n) => a + n.kcal, 0) / n7.length) : 0 };
}
const statusOf = (st) => st.total === 0 ? 'new' : (Date.now() - st.last > (SETTINGS.idleDays || 7) * 864e5 ? 'idle' : 'active');

window.setRosterFilter = (k, v) => { rosterFilter[k] = v; renderRoster(); };

function renderRoster() {
    const f = rosterFilter;
    const rows = coachData.trainees.map(u => { const st = traineeStats(u); return { u, st, status: statusOf(st) }; });
    const cnt = { all: rows.length, male: rows.filter(r => r.u.gender === 'male').length, female: rows.filter(r => r.u.gender === 'female').length };
    cnt.none = cnt.all - cnt.male - cnt.female;
    const chip = (k, l, n) => `<button class="fchip ${f.gender === k ? 'active' : ''}" onclick="setRosterFilter('gender','${k}')">${l} <b>${n}</b></button>`;
    document.getElementById('roster-chips').innerHTML = chip('all', 'الكل', cnt.all) + chip('male', '<i class="fa-solid fa-mars"></i> ذكور', cnt.male) + chip('female', '<i class="fa-solid fa-venus"></i> إناث', cnt.female) + (cnt.none ? chip('none', 'غير محدد', cnt.none) : '');
    document.getElementById('roster-summary').innerHTML = [['المشتركون', cnt.all, 'fa-users'], ['ذكور', cnt.male, 'fa-mars'], ['إناث', cnt.female, 'fa-venus'], [`خاملون (${SETTINGS.idleDays || 7} أيام)`, rows.filter(r => r.status === 'idle').length, 'fa-bed']]
        .map(([l, v, i]) => `<div class="rs"><i class="fa-solid ${i}"></i><strong>${v}</strong><span>${l}</span></div>`).join('');
    const q = f.q.trim().toLowerCase();
    const list = rows.filter(r =>
        (f.gender === 'all' || (f.gender === 'none' ? !GENDER[r.u.gender] : r.u.gender === f.gender)) &&
        (f.status === 'all' || r.status === f.status) &&
        (!q || [r.u.name, r.u.id, r.u.goal].some(x => String(x || '').toLowerCase().includes(q))));
    const sorters = { name: (a, b) => String(a.u.name).localeCompare(String(b.u.name), 'ar'), active: (a, b) => b.st.s7 - a.st.s7, idle: (a, b) => a.st.last - b.st.last, newest: (a, b) => Number(b.u.id) - Number(a.u.id) };
    list.sort(sorters[f.sort]);
    document.getElementById('roster-count').textContent = `(${list.length} من ${rows.length})`;
    document.getElementById('clients-list').innerHTML = list.length ? list.map(({ u, st, status }) => {
        const [gl, gi, gc] = gInfo(u.gender), [sl, sc] = STATUS[status], t = getTargets(u);
        return `<div class="roster-row" data-st="${status}">
            <div class="rr-head">
                <div class="avatar ${gc}">${esc(String(u.name || '?').trim().charAt(0))}</div>
                <div class="rr-main"><strong>${esc(u.name)}</strong><span class="text-muted">#${esc(u.id)} · ${esc(u.goal)}</span></div>
                <span class="gbadge ${gc}"><i class="fa-solid ${gi}"></i> ${gl}</span>
                <span class="stchip ${sc}">${sl}</span>
            </div>
            <div class="rr-kpis">
                <div class="rr-stat"><strong>${st.s7}<small>/${st.total}</small></strong><span>جلسات أسبوع / كلي</span></div>
                <div class="rr-stat"><strong>${st.avg || '—'}</strong><span>سعرات / ${t.kcal}</span><i class="kbar"><b style="width:${Math.min(100, Math.round((st.avg || 0) / (t.kcal || 1) * 100))}%"></b></i></div>
                <div class="rr-stat"><strong>${ago(st.last)}</strong><span>آخر نشاط</span></div>
            </div>
            <div class="rr-actions" data-id="${esc(u.id)}" data-name="${esc(u.name)}">
                <button class="btn-primary btn-sm rr-prog" onclick="openProgramEditor(this.parentNode.dataset.id, this.parentNode.dataset.name)"><i class="fa-solid fa-pen-to-square"></i> البرنامج</button>
                <button class="btn-secondary btn-sm rr-more-btn" aria-label="المزيد من الإجراءات" onclick="this.closest('.roster-row').classList.toggle('menu-open')"><i class="fa-solid fa-ellipsis"></i></button>
                <div class="rr-menu" data-id="${esc(u.id)}" data-name="${esc(u.name)}">
                    <button class="btn-secondary btn-sm" title="تبديل الجنس" onclick="cycleGender(this.parentNode.dataset.id)"><i class="fa-solid fa-venus-mars"></i><span class="lbl">تبديل الجنس</span></button>
                    <button class="btn-secondary btn-sm" title="نسخ رقم الاشتراك" onclick="copyLogin(this.parentNode.dataset.id)"><i class="fa-regular fa-copy"></i><span class="lbl">نسخ رقم الاشتراك</span></button>
                    <button class="btn-secondary btn-sm" title="تغيير كلمة المرور" onclick="resetPass(this.parentNode.dataset.id)"><i class="fa-solid fa-key"></i><span class="lbl">كلمة المرور</span></button>
                    <button class="btn-danger btn-sm" title="حذف المشترك" onclick="deleteTrainee(this.parentNode.dataset.id)"><i class="fa-solid fa-trash"></i><span class="lbl">حذف</span></button>
                </div>
            </div></div>`;
    }).join('') : '<div class="empty-state"><i class="fa-solid fa-user-slash"></i><p>لا يوجد مشتركون مطابقون للفلتر</p></div>';
}

window.cycleGender = async (id) => {
    const u = findT(id); if (!u) return;
    const next = { '': 'male', male: 'female', female: '' }[u.gender || ''];
    try { await setDoc(doc(db, "users", id), { gender: next }, { merge: true }); u.gender = next; renderRoster(); }
    catch (e) { showErr("تعذر التحديث: " + e.message); }
};
window.copyLogin = async (id) => {
    const u = findT(id); if (!u) return;
    try { await navigator.clipboard.writeText(`رقم الاشتراك: ${u.id}`); showToast("نُسخ رقم الاشتراك — كلمات المرور لم تعد تُخزَّن أو تُعرض"); }
    catch (e) { showErr("تعذر النسخ"); }
};
// ---- تغيير كلمات المرور من الموقع (عبر Cloudflare Worker يحمل مفتاح الإدارة) ----
// ضع رابط الـ Worker هنا بعد نشره، مثال: https://coachpro-admin.xxxx.workers.dev
const ADMIN_API = '';
async function adminCall(body) {
    const tok = await auth.currentUser.getIdToken(true);
    const r = await fetch(ADMIN_API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + tok }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('خطأ ' + r.status));
    return j;
}
// بدون Worker: ننشئ حساب Auth جديداً بكلمة المرور الجديدة ونربطه بمستند المشترك، فيُبطَل الحساب القديم تلقائياً
async function replaceAccountPassword(id, pw) {
    let cur = 1;
    try { const vs = await getDoc(doc(db, "authVer", id)); if (vs.exists()) cur = parseInt(vs.data().n) || 1; } catch (e) {}
    for (let n = cur + 1; n <= cur + 6; n++) {
        try {
            await provisionAccount(id, pw, async (uid) => {
                const b = writeBatch(db);
                b.set(doc(db, "authVer", id), { n });
                b.update(doc(db, "users", id), { uid, mustChange: true });
                await b.commit();
            }, `${id}.${n}`);
            return;
        } catch (e) { if (e.code !== 'auth/email-already-in-use') throw e; }
    }
    throw new Error('تعذر إنشاء نسخة جديدة للحساب، أعد المحاولة');
}
async function resetAccountPassword(id, name, role) {
    if (id === currentUser.id) return showErr("غيّر كلمة مرورك أنت من صفحة الإعدادات");
    const typed = window.prompt(`كلمة المرور الجديدة لـ ${name}\n(اتركها فارغة لتوليد كلمة تلقائية — 6 أحرف على الأقل):`, '');
    if (typed === null) return;
    let pw = typed.trim();
    if (!pw) { do { pw = genPass(); } while (passRuleErr(pw, role)); }
    const bad = passRuleErr(pw, role);
    if (bad) return showErr(bad);
    try {
        if (ADMIN_API) await adminCall({ action: 'resetPassword', targetId: id, newPassword: pw });
        else await replaceAccountPassword(id, pw);
        try { await navigator.clipboard.writeText(`رقم الاشتراك: ${id}\nكلمة المرور: ${pw}`); } catch (e) {}
        showToast(`تم تغيير كلمة مرور ${name} — الرقم ${id} وكلمة المرور الجديدة ${pw} (نُسخت للحافظة، وسيُطلب منه تغييرها عند الدخول)`, 'ok', 12000);
    } catch (e) { showErr(AUTH_ERR[e.code] || ("تعذر تغيير كلمة المرور: " + e.message)); }
}
window.resetPass = (id) => {
    const u = findT(id); if (!u) return;
    resetAccountPassword(id, u.name, 'trainee');
};
window.deleteTrainee = async (id) => {
    const u = findT(id); if (!u) return;
    if (!confirm(`حذف المشترك «${u.name}» وبرنامجه نهائياً؟ (تبقى تقارير جلساته)`)) return;
    try {
        await deleteDoc(doc(db, "programs", id));
        await deleteDoc(doc(db, "users", id));
        await renderCoachDashboard();
        showToast(`تم حذف المشترك (يُفضّل أيضاً: node admin-tools.mjs delete ${id})`, 'ok', 6000);
    } catch (e) { showErr("تعذر الحذف: " + e.message); }
};

function renderLogFilter() {
    const sel = document.getElementById('log-filter'), cur = sel.value;
    sel.innerHTML = '<option value="">كل المتدربين</option>' + coachData.trainees.map(u => `<option value="${esc(u.id)}">${esc(u.name)}</option>`).join('');
    sel.value = cur;
}
window.renderLogs = () => {
    const id = document.getElementById('log-filter').value;
    const logs = coachData.logs.filter(l => !id || l.traineeId === id);
    document.getElementById('workout-logs-list').innerHTML = logs.length === 0
        ? '<p class="text-muted">لا توجد جلسات مطابقة.</p>'
        : logs.slice(0, 40).map(log => `
            <div class="log-card">
                <div style="display:flex; justify-content:space-between;">
                    <strong><i class="fa-solid fa-user"></i> ${esc(log.traineeName)} — ${esc(log.day)}</strong>
                    <span class="text-muted">${esc(log.date)}</span>
                </div>
                <p class="mt-half">الحجم: <strong>${log.volume?.toLocaleString('en-US') || 0} كغ</strong> | ${esc(log.details)}</p>
                ${log.note ? `<p class="text-muted">ملاحظة المتدرب: <em>${esc(log.note)}</em></p>` : ''}
            </div>`).join('');
};


// ========================================================
// إعدادات المدرب
// ========================================================
let SETTINGS = { siteName: 'كوتش برو', logoIcon: 'brand', coachName: '', idleDays: 7, defaults: {} };
const LOGO_ICONS = ['brand', 'fa-dumbbell', 'fa-heart-pulse', 'fa-fire', 'fa-trophy', 'fa-medal', 'fa-person-running', 'fa-crown'];

function applySettings() {
    const st = SETTINGS;
    document.title = `${st.siteName} | منصة التدريب الشخصي والمتابعة الذكية`;
    document.querySelectorAll('.logo').forEach(l => l.innerHTML = (!st.logoIcon || st.logoIcon === 'brand' || st.logoIcon === 'fa-bolt')
        ? `<svg class="logo-mark" viewBox="0 0 64 64" aria-hidden="true"><use href="#cp-logo"/></svg><span class="logo-text"><b>${(([w, ...r]) => r.length ? `${esc(w)} <em>${esc(r.join(' '))}</em>` : `<em>${esc(w)}</em>`)(String(st.siteName).split(' '))}</b><small>TRAIN • TRACK • WIN</small></span>`
        : `<i class="fa-solid ${esc(st.logoIcon)}"></i> <span>${esc(st.siteName)}</span>`);
    document.querySelectorAll('.site-name').forEach(e => e.textContent = st.siteName);
    DEF_T = { ...DEF_T0, ...(st.defaults || {}) };
}
async function loadSettings() {
    try {
        const snap = await getDoc(doc(db, "settings", "site"));
        if (snap.exists()) SETTINGS = { ...SETTINGS, ...snap.data() };
    } catch (e) {}
    applySettings();
}
function renderLogoPicker() {
    document.getElementById('logo-picker').innerHTML = LOGO_ICONS.map(ic =>
        `<button class="logo-opt ${ic === SETTINGS.logoIcon || (ic === 'brand' && SETTINGS.logoIcon === 'fa-bolt') ? 'active' : ''}" onclick="pickLogo('${ic}')">${ic === 'brand' ? '<svg viewBox="0 0 64 64" style="width:34px;height:34px" aria-hidden="true"><use href="#cp-logo"/></svg>' : `<i class="fa-solid ${ic}"></i>`}</button>`).join('');
}
window.pickLogo = (ic) => { SETTINGS.logoIcon = ic; renderLogoPicker(); applySettings(); };
function fillSettingsForm() {
    document.getElementById('set-site').value = SETTINGS.siteName;
    document.getElementById('set-coach').value = currentUser.name;
    document.getElementById('coach-add-card').classList.toggle('hidden', currentUser.id !== '100');
    document.getElementById('set-idle').value = String(SETTINGS.idleDays || 7);
    ['kcal', 'p', 'c', 'f'].forEach(k => document.getElementById('df-' + k).value = SETTINGS.defaults?.[k] ?? '');
    document.getElementById('pw-warning').classList.toggle('hidden', !currentUser.mustChange);
    renderLogoPicker();
}
window.saveSettings = async () => {
    const g = (id) => document.getElementById(id).value;
    const defaults = {};
    ['kcal', 'p', 'c', 'f'].forEach(k => { const v = parseInt(g('df-' + k)); if (v > 0) defaults[k] = v; });
    const next = { siteName: g('set-site').trim() || 'كوتش برو', logoIcon: SETTINGS.logoIcon, idleDays: parseInt(g('set-idle')) || 7, defaults };
    try {
        const myName = g('set-coach').trim();
        if (myName && myName !== currentUser.name) {
            await setDoc(doc(db, "users", currentUser.id), { name: myName }, { merge: true });
            currentUser.name = myName;
            document.getElementById('welcome-user').innerHTML = `<i class="fa-solid fa-user"></i> ${esc(myName)}`;
        }
        if (isAdmin()) { await setDoc(doc(db, "settings", "site"), next); SETTINGS = next; applySettings(); }
        renderRoster(); renderIdleAlert();
        showToast("تم حفظ الإعدادات");
    } catch (e) { showErr("تعذر الحفظ: " + e.message); }
};
window.changeCoachPass = async () => {
    const g = (id) => document.getElementById(id).value;
    { const bad = passRuleErr(g('pw-new'), currentUser.role); if (bad) return showErr(bad); }
    if (g('pw-new') !== g('pw-conf')) return showErr("تأكيد كلمة المرور غير مطابق");
    try {
        const u = auth.currentUser;
        await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, g('pw-cur')));
        await updatePassword(u, g('pw-new'));
        await setDoc(doc(db, "users", currentUser.id), { mustChange: false }, { merge: true });
        currentUser.mustChange = false;
        ['pw-cur', 'pw-new', 'pw-conf'].forEach(i => document.getElementById(i).value = '');
        document.getElementById('pw-warning').classList.add('hidden');
        showToast("تم تغيير كلمة المرور");
    } catch (e) {
        showErr(['auth/invalid-credential', 'auth/wrong-password'].includes(e.code) ? "كلمة المرور الحالية غير صحيحة" : (AUTH_ERR[e.code] || "تعذر التغيير: " + e.message));
    }
};

function renderIdleAlert() {
    const el = document.getElementById('idle-alert'), d = SETTINGS.idleDays || 7;
    const idle = coachData.trainees.map(u => ({ u, st: traineeStats(u) })).filter(r => statusOf(r.st) === 'idle');
    el.innerHTML = idle.length ? `<div class="idle-alert"><div class="ia-head"><i class="fa-solid fa-bell"></i><strong>${idle.length} مشتركين لم يتمرنوا منذ أكثر من ${d} أيام</strong></div>
        ${idle.map(({ u, st }) => `<div class="ia-row"><span><strong>${esc(u.name)}</strong> · آخر نشاط: ${ago(st.last)}</span><button class="btn-secondary btn-sm" data-id="${esc(u.id)}" onclick="copyReminder(this.dataset.id)"><i class="fa-regular fa-copy"></i> نسخ رسالة تذكير</button></div>`).join('')}</div>` : '';
}
window.copyReminder = async (id) => {
    const u = findT(id); if (!u) return;
    const msg = `مرحباً ${u.name} 👋\nلاحظت أنك لم تسجّل تمرينك منذ فترة، كيف الأمور؟ جاهز نرجع على البرنامج؟ 💪\n— ${currentUser.name}`;
    try { await navigator.clipboard.writeText(msg); showToast("تم نسخ رسالة التذكير"); } catch (e) { showErr("تعذر النسخ"); }
};

if (FIREBASE_READY) loadSettings();


// ========================================================
// مكتبة التمارين
// ========================================================
const HOW = {
"ضغط بار مستوي":["بار وبنش","متوسط","استلقِ على البنش وثبّت قدميك على الأرض|أنزل البار ببطء إلى منتصف الصدر|ادفعه للأعلى حتى تفرد المرفقين","أبقِ لوحي الكتف مشدودين للخلف والأسفل"],
"ضغط دمبل مائل للأعلى":["دمبل وبنش مائل","مبتدئ","اضبط البنش على زاوية 30 إلى 45 درجة|أنزل الدمبلين حتى مستوى الصدر العلوي|ادفع للأعلى وقرّب الدمبلين قليلاً","لا تزد زاوية البنش عن 45 حتى لا تتحول الحركة لأكتاف"],
"تجميع كيبل":["كيبل","مبتدئ","قف بين البكرتين وامسك المقبضين|اضغط بيديك للأمام مع ثني خفيف بالمرفقين|عُد ببطء وأنت تشعر بتمدد الصدر","ثبّت الجذع ولا تتأرجح"],
"تجميع دمبل":["دمبل وبنش","متوسط","استلقِ والدمبلان فوق الصدر|افتح الذراعين للجانبين بقوس مع ثني بسيط بالمرفق|اجمعهما للأعلى وكأنك تحضن شجرة","لا تنزل أكثر من مستوى الكتفين"],
"ضغط جهاز":["جهاز","مبتدئ","اضبط المقعد ليكون المقبضان بمستوى منتصف الصدر|ادفع للأمام حتى تفرد الذراعين|ارجع ببطء دون أن ترتطم الأثقال","مناسب للمبتدئين ولجولات الفشل الأخيرة"],
"متوازي (Dips)":["وزن الجسم","متقدم","اصعد على المتوازي وذراعاك مفرودتان|انزل مع ميل خفيف للأمام حتى زاوية 90 بالمرفقين|ادفع للأعلى","الميل للأمام يركّز على الصدر والوقوف العمودي على الترايسبس"],
"سحب أمامي واسع":["جهاز سحب","مبتدئ","امسك البار بعرض أوسع من الكتفين|اسحبه إلى أعلى الصدر مع إبعاد المرفقين للأسفل|عُد ببطء حتى يتمدد الظهر","لا تتأرجح وابدأ الحركة بعضلات الظهر"],
"تجديف بار":["بار","متوسط","انحنِ بالجذع قرابة 45 درجة وظهرك مستقيم|اسحب البار نحو أسفل الصدر|أنزله ببطء","ثبّت أسفل الظهر ولا تدوّر العمود"],
"تجديف كيبل جالس":["كيبل","مبتدئ","اجلس وصدرك مرفوع وقدماك على الداعم|اسحب المقبض نحو البطن مع ضم لوحي الكتف|عُد ببطء","لا تميل للخلف كثيراً"],
"سحب ذراع مستقيم":["كيبل","متوسط","قف أمام الكيبل مع ميل خفيف للأمام|اسحب البار للأسفل بذراعين شبه مفرودتين حتى الفخذين|ارجع ببطء","حرّك الكتف فقط ولا تثني المرفق"],
"رفعة ميتة":["بار","متقدم","قف والبار فوق منتصف القدمين وامسكه|ارفعه بدفع الأرض بالقدمين وظهر مستقيم|افرد الورك والركبتين معاً ثم أنزله بتحكم","الظهر المستقيم أهم من الوزن، ابدأ بوزن خفيف"],
"عقلة":["وزن الجسم","متقدم","تعلّق بالعقلة بقبضة أوسع من الكتفين|اسحب جسمك حتى يصير الذقن فوق العقلة|انزل ببطء حتى فرد الذراعين","إن كانت صعبة استخدم جهاز المساعدة أو حزاماً مطاطياً"],
"ضغط أكتاف دمبل":["دمبل","متوسط","اجلس بظهر مسنود والدمبلان عند مستوى الأذنين|ادفع للأعلى حتى يقترب الدمبلان فوق الرأس|انزل ببطء","لا تقوّس أسفل الظهر"],
"رفرفة جانبي":["دمبل","مبتدئ","قف والدمبلان بجانب الجسم|ارفعهما للجانبين حتى مستوى الكتفين مع ثني خفيف بالمرفق|انزل ببطء","وزن خفيف وحركة نظيفة أفضل من وزن ثقيل بتأرجح"],
"رفرفة أمامي":["دمبل","مبتدئ","قف والدمبلان أمام الفخذين|ارفع الذراعين للأمام حتى مستوى الكتف|انزل بتحكم","لا تستخدم زخم الجسم"],
"رفرفة خلفي":["دمبل","مبتدئ","انحنِ للأمام وظهرك مستقيم|ارفع الدمبلين للجانبين بمرفقين مثنيين قليلاً|اضغط لوحي الكتف عند القمة","ممتازة لتحسين وضعية الأكتاف"],
"ضغط أرنولد":["دمبل","متوسط","ابدأ والدمبلان أمام الوجه وراحتا اليدين نحوك|أثناء الدفع للأعلى أدر الراحتين للأمام|اعكس الحركة عند النزول","الحركة البطيئة تعطي نتيجة أفضل"],
"سحب للوجه":["كيبل","مبتدئ","ثبّت الحبل على مستوى الوجه|اسحبه نحو الوجه مع إبعاد المرفقين للأعلى والخارج|اضغط الكتفين للخلف ثم عُد","تمرين وقائي لصحة الكتف"],
"باي بار":["بار","مبتدئ","قف والبار بقبضة سفلية|اثنِ المرفقين وارفع البار للكتفين|انزل ببطء","ثبّت المرفقين بجانب الجسم"],
"باي دمبل تبادلي":["دمبل","مبتدئ","قف والدمبلان بجانبك|ارفع دمبلاً مع لف الرسغ للأعلى|بدّل الذراعين","لا تؤرجح الكتفين"],
"باي هامر":["دمبل","مبتدئ","امسك الدمبلين بقبضة محايدة (الإبهام للأعلى)|ارفعهما نحو الكتفين|انزل ببطء","يقوّي عضلة الساعد أيضاً"],
"باي تركيز":["دمبل","مبتدئ","اجلس وأسند المرفق على داخل الفخذ|ارفع الدمبل نحو الكتف|اعصر العضلة عند القمة","حركة بطيئة وتركيز على العضلة"],
"ترايسبس حبل":["كيبل","مبتدئ","قف أمام الكيبل والمرفقان ملتصقان بالجسم|ادفع الحبل للأسفل وافتح طرفيه في النهاية|ارجع ببطء","حرّك الساعد فقط"],
"ترايسبس فرنسي":["بار EZ أو دمبل","متوسط","استلقِ والبار فوق الصدر|اثنِ المرفقين لإنزاله نحو الجبهة|ادفعه للأعلى","حافظ على ثبات المرفقين"],
"ضغط ضيق":["بار وبنش","متوسط","استلقِ وامسك البار بعرض الكتفين|أنزله لأسفل الصدر مع إبقاء المرفقين قريبين|ادفع للأعلى","لا تضيّق القبضة أكثر من عرض الكتفين لحماية الرسغ"],
"ترايسبس خلف الرأس كيبل":["كيبل","مبتدئ","أعطِ ظهرك للكيبل وامسك الحبل خلف الرأس|افرد الذراعين للأمام والأعلى|ارجع ببطء","يعمل على الرأس الطويل للعضلة"],
"سكوات بار":["بار وحامل","متقدم","ضع البار على أعلى الظهر وقدماك بعرض الكتفين|انزل بالورك للخلف والأسفل حتى توازي الفخذان الأرض|ادفع الأرض بقدميك وعُد للوقوف","الركبتان بنفس اتجاه أصابع القدم"],
"ضغط أرجل":["جهاز","مبتدئ","اجلس وضع قدميك بعرض الكتفين على المنصة|انزل ببطء حتى زاوية 90 تقريباً|ادفع دون قفل الركبتين","لا ترفع الورك عن المقعد"],
"رومانيان ديدلفت":["بار أو دمبل","متوسط","قف والبار أمام الفخذين|مرّر الورك للخلف وأنزل البار على طول الساقين مع ثني بسيط بالركبة|عُد بدفع الورك للأمام","يجب أن تشعر بتمدد خلف الفخذ"],
"تمديد أرجل":["جهاز","مبتدئ","اجلس واضبط الوسادة فوق الكاحل|افرد الركبتين حتى النهاية|انزل ببطء","تجنب الأوزان الثقيلة جداً لحماية الركبة"],
"ثني أرجل":["جهاز","مبتدئ","استلقِ أو اجلس مع الوسادة فوق الكعبين|اثنِ الركبتين وقرّب الكعبين من الأرداف|عُد ببطء","النزول البطيء يضاعف الفائدة"],
"لانجز":["دمبل أو وزن الجسم","مبتدئ","قف وخذ خطوة واسعة للأمام|انزل حتى تصير الركبتان بزاوية 90|ادفع بالقدم الأمامية للعودة","حافظ على الجذع منتصباً"],
"سمانة واقف":["جهاز أو دمبل","مبتدئ","قف على حافة والكعبان خارجها|ارتفع على أطراف الأصابع لأعلى ما يمكن|انزل مع تمدد كامل","توقف ثانية عند القمة"],
"كرنش":["وزن الجسم","مبتدئ","استلقِ واثنِ الركبتين ويداك بجانب الرأس|ارفع الكتفين عن الأرض بتقلص البطن|انزل ببطء","لا تسحب الرقبة بيديك"],
"رفع أرجل":["وزن الجسم","متوسط","استلقِ وثبّت أسفل الظهر على الأرض|ارفع الساقين مفرودتين حتى 90 درجة|انزل دون لمس الأرض","اثنِ الركبتين إن شعرت بشد في أسفل الظهر"],
"بلانك":["وزن الجسم","مبتدئ","استند على الساعدين والمرفقان تحت الكتفين|ثبّت جسمك خطاً مستقيماً من الرأس للكعبين|اثبت مع شد البطن","لا تدع الورك يهبط أو يرتفع"],
"كرنش كيبل":["كيبل","متوسط","اركع أمام الكيبل وامسك الحبل عند الرأس|اثنِ الجذع للأسفل نحو الركبتين بتقلص البطن|عُد ببطء","حرّك العمود الفقري لا الورك"]
};
let exStore = {}, exLoaded = false, editingEx = { isNew: true, custom: true };
const libF = { q: '', group: 'all', equip: 'all', level: 'all' };
const exId = (n) => n.replace(/\//g, '-');
const safeUrl = (u) => /^https?:\/\//i.test(u || '') ? u : '';
const ytId = (u) => (String(u || '').match(/(?:youtu\.be\/|[?&]v=|embed\/|shorts\/)([\w-]{11})/) || [])[1];
const equipCat = (e) => { e = e || ''; return e.includes('كيبل') ? 'كيبل' : e.includes('جهاز') ? 'أجهزة' : e.includes('وزن') ? 'وزن الجسم' : e.includes('بار') ? 'بار' : e.includes('دمبل') ? 'دمبل' : 'أخرى'; };
const groupHue = (g) => (Math.max(0, Object.keys(LIB).indexOf(g)) * 47 + 255) % 360;
const groupOf = (name) => Object.keys(LIB).find(k => LIB[k].some(e => e[0] === name)) || '';

async function loadExStore() {
    if (exLoaded) return;
    try {
        const sn = await getDocs(collection(db, "exerciseLib"));
        sn.forEach(d => {
            const x = d.data(); exStore[x.name] = x;
            if (x.custom && LIB[x.group] && !LIB_MAP[x.name]) { const e = [x.name, 3, "10-12", 90]; LIB[x.group].push(e); LIB_MAP[x.name] = e; }
        });
    } catch (e) {}
    exLoaded = true;
}
function getEx(name, group) {
    const b = HOW[name] || [], o = exStore[name] || {};
    return { name, group: o.group || group, equip: o.equip ?? b[0] ?? '', level: o.level ?? b[1] ?? '', steps: o.steps?.length ? o.steps : (b[2] ? b[2].split('|') : []), tip: o.tip ?? b[3] ?? '', img: o.img || '', video: o.video || '', custom: !!o.custom, en: o.en || '' };
}
const placeholder = (g) => `<div class="ex-ph" style="--h:${groupHue(g)}"><b>${esc(g || '')}</b></div>`;
function thumb(x) {
    const ims = imgsOf(x), id = ytId(x.video);
    if (ims.length) return placeholder(x.group) + ims.map((u, i) => `<img class="xi xi${i}" src="${esc(u)}" alt="${esc(x.name)}" loading="lazy" onerror="this.remove()">`).join('');
    const yt = id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : '';
    return yt ? `<img class="xi" src="${esc(yt)}" alt="" loading="lazy">` : placeholder(x.group);
}
function mediaHtml(x) {
    const id = ytId(x.video), v = safeUrl(x.video), ims = imgsOf(x);
    if (id) return `<div class="ex-embed"><iframe src="https://www.youtube.com/embed/${id}" allowfullscreen loading="lazy" title="${esc(x.name)}"></iframe></div>`;
    if (/\.(mp4|webm)(\?|$)/i.test(v)) return `<video class="ex-media" src="${esc(v)}" controls playsinline></video>`;
    if (ims.length > 1) return `<div class="ex-frames">${ims.map((u, i) => `<figure><img src="${esc(u)}" alt="${esc(x.name)}" onerror="this.parentNode.remove()"><figcaption>${i ? 'النهاية' : 'البداية'}</figcaption></figure>`).join('')}</div>`;
    if (ims.length) return `<img class="ex-media" src="${esc(ims[0])}" alt="${esc(x.name)}" loading="lazy">`;
    return placeholder(x.group);
}

window.openLibrary = async () => {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    document.getElementById('lib-page').classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.getElementById('lib-add').classList.toggle('hidden', currentUser?.role !== 'coach');
    await loadExStore();
    const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`;
    document.getElementById('lib-g').innerHTML = opt('all', 'كل العضلات') + Object.keys(LIB).map(g => opt(g, g)).join('');
    document.getElementById('lib-e').innerHTML = opt('all', 'كل المعدات') + ['بار', 'دمبل', 'كيبل', 'أجهزة', 'وزن الجسم', 'أخرى'].map(v => opt(v, v)).join('');
    document.getElementById('lib-l').innerHTML = opt('all', 'كل المستويات') + ['مبتدئ', 'متوسط', 'متقدم'].map(v => opt(v, v)).join('');
    document.getElementById('lib-g').value = libF.group; document.getElementById('lib-e').value = libF.equip; document.getElementById('lib-l').value = libF.level;
    document.getElementById('lib-q').value = libF.q;
    renderLibraryPage();
    ensureExImages(Object.values(LIB).flat().map(e => e[0])).then(ch => { if (ch) renderLibraryPage(); });
};
window.closeLibrary = () => { document.getElementById('lib-page').classList.add('hidden'); document.body.style.overflow = ''; };
window.libSet = (k, v) => { libF[k] = v; if (k === 'group') document.getElementById('lib-g').value = v; renderLibraryPage(); };

function renderLibraryPage() {
    const all = Object.entries(LIB).flatMap(([g, list]) => list.map(e => getEx(e[0], g)));
    const q = libF.q.trim().toLowerCase();
    const list = all.filter(x => (libF.group === 'all' || x.group === libF.group) && (libF.equip === 'all' || equipCat(x.equip) === libF.equip) && (libF.level === 'all' || x.level === libF.level) && (!q || x.name.toLowerCase().includes(q)));
    const cnt = (g) => all.filter(x => g === 'all' || x.group === g).length;
    const chip = (g, l) => `<button class="fchip ${libF.group === g ? 'active' : ''}" onclick="libSet('group','${esc(g)}')">${esc(l)} <b>${cnt(g)}</b></button>`;
    document.getElementById('lib-gchips').innerHTML = chip('all', 'الكل') + Object.keys(LIB).map(g => chip(g, g)).join('');
    document.getElementById('lib-count').textContent = `${list.length} تمرين`;
    document.getElementById('lib-grid').innerHTML = list.length ? list.map(x => `<div class="xc" tabindex="0" data-n="${esc(x.name)}" onclick="openExDetail(this.dataset.n)">
        <div class="xc-thumb">${thumb(x)}<span class="xc-g">${esc(x.group)}</span></div>
        <div class="xc-body"><strong>${esc(x.name)}</strong><div class="xc-tags"><span>${esc(x.group)}</span>${x.equip ? `<span>${esc(equipCat(x.equip))}</span>` : ''}${x.level ? `<span>${esc(x.level)}</span>` : ''}${x.video ? '<span class="tv"><i class="fa-solid fa-circle-play"></i></span>' : ''}</div></div></div>`).join('')
        : '<div class="empty-state" style="grid-column:1/-1"><i class="fa-solid fa-magnifying-glass"></i><p>لا توجد تمارين مطابقة</p></div>';
}

window.openExDetail = async (name) => {
    await loadExStore();
    await ensureExImages([name]);
    const x = getEx(name, groupOf(name));
    const yq = encodeURIComponent(`${name} تمرين طريقة الأداء`);
    document.getElementById('ex-detail').innerHTML = `${mediaHtml(x)}
        <h2 class="mt-1">${esc(x.name)}</h2>
        <div class="xc-tags mt-half">${x.group ? `<span>${esc(x.group)}</span>` : ''}${x.equip ? `<span>${esc(x.equip)}</span>` : ''}${x.level ? `<span>${esc(x.level)}</span>` : ''}</div>
        ${x.steps.length ? `<h4 class="mt-1">طريقة الأداء</h4><ol class="ex-steps">${x.steps.map(t => `<li>${esc(t)}</li>`).join('')}</ol>` : '<p class="text-muted mt-1">لم تُضف طريقة أداء لهذا التمرين بعد.</p>'}
        ${x.tip ? `<div class="ex-tip"><i class="fa-solid fa-lightbulb"></i> ${esc(x.tip)}</div>` : ''}
        <div class="ex-actions"><a class="btn-secondary" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${yq}"><i class="fa-brands fa-youtube"></i> شاهد على يوتيوب</a>${currentUser?.role === 'coach' ? `<button class="btn-primary" data-n="${esc(x.name)}" onclick="openExEdit(this.dataset.n)"><i class="fa-solid fa-pen"></i> تعديل</button>` : ''}</div>`;
    openModal('ex-modal');
};

window.openExEdit = async (name) => {
    await loadExStore();
    const isNew = !name, g = groupOf(name) || Object.keys(LIB)[0];
    const x = isNew ? { name: '', group: g, equip: '', level: 'مبتدئ', steps: [], tip: '', img: '', video: '', custom: true } : getEx(name, g);
    const set = (id, v) => document.getElementById(id).value = v;
    document.getElementById('ex-e-group').innerHTML = Object.keys(LIB).map(k => `<option>${esc(k)}</option>`).join('');
    set('ex-e-name', x.name); set('ex-e-group', x.group); set('ex-e-level', x.level || 'مبتدئ'); set('ex-e-equip', x.equip);
    set('ex-e-steps', x.steps.join('\n')); set('ex-e-tip', x.tip); set('ex-e-img', x.img); set('ex-e-video', x.video); set('ex-e-en', x.en || '');
    const locked = !isNew && !x.custom;
    document.getElementById('ex-e-name').disabled = locked;
    document.getElementById('ex-e-group').disabled = locked;
    document.getElementById('ex-e-del').classList.toggle('hidden', isNew || !x.custom);
    editingEx = { isNew, custom: x.custom };
    window.closeModal('ex-modal');
    openModal('ex-edit-modal');
};

window.saveEx = async (e) => {
    e.preventDefault();
    const g = (id) => document.getElementById(id).value.trim();
    vClear(e.target);
    const name = g('ex-e-name'), group = g('ex-e-group');
    if (!name) return vErr('ex-e-name', 'أدخل اسم التمرين');
    if (editingEx.isNew && LIB_MAP[name]) return showErr("يوجد تمرين بهذا الاسم");
    const data = { name, group, equip: g('ex-e-equip'), level: g('ex-e-level'), steps: g('ex-e-steps').split('\n').map(t => t.trim()).filter(Boolean), tip: g('ex-e-tip'), img: safeUrl(g('ex-e-img')), video: safeUrl(g('ex-e-video')), en: g('ex-e-en'), custom: !!editingEx.custom, updatedAt: Date.now() };
    try {
        await setDoc(doc(db, "exerciseLib", exId(name)), data);
        exStore[name] = data;
        delete exImgs[name]; ensureExImages([name]).then(ch => { if (ch) renderLibraryPage(); });
        if (data.custom && !LIB_MAP[name]) { const en = [name, 3, "10-12", 90]; LIB[group].push(en); LIB_MAP[name] = en; }
        window.closeModal('ex-edit-modal');
        renderLibraryPage();
        showToast("تم حفظ التمرين");
    } catch (err) { showErr("تعذر الحفظ: " + err.message); }
};

window.deleteEx = async () => {
    const name = document.getElementById('ex-e-name').value.trim();
    if (!confirm(`حذف التمرين «${name}» من المكتبة؟`)) return;
    try {
        await deleteDoc(doc(db, "exerciseLib", exId(name)));
        const g = exStore[name]?.group;
        if (g && LIB[g]) LIB[g] = LIB[g].filter(en => en[0] !== name);
        delete LIB_MAP[name]; delete exStore[name];
        window.closeModal('ex-edit-modal');
        renderLibraryPage();
        showToast("تم حذف التمرين");
    } catch (err) { showErr("تعذر الحذف: " + err.message); }
};


// ========================================================
// إدارة جلسة المستخدم وربط UID تلقائياً عند أول دخول
// ========================================================
let entering = false;
onAuthStateChanged(auth, async (fb) => {
    if (!fb) { if (currentUser) window.logout(); return; }
    if (entering || currentUser?._uid === fb.uid) return;
    entering = true;
    try {
        const userId = fb.email.split('@')[0].split('.')[0];
        const snap = await getDoc(doc(db, "users", userId));
        if (!snap.exists()) throw new Error('ملف المستخدم غير موجود، تواصل مع المدرب');
        const data = snap.data();
        if (!data.uid) throw new Error('حسابك غير مفعّل بعد، تواصل مع المدرب');
        if (data.uid !== fb.uid) throw new Error('تم تغيير كلمة مرور هذا الحساب، استخدم كلمة المرور الجديدة');
        currentUser = { ...data, _uid: fb.uid };
        setupAppView();
    } catch (e) {
        console.error("Auth State Error:", e);
        showErr(e.code === 'permission-denied' ? 'تعذّر الدخول بهذا الحساب. إن غيّر مدربك كلمة مرورك فاستخدم الكلمة الجديدة، أو تواصل معه.' : "تعذر تحميل حسابك: " + e.message);
        await signOut(auth).catch(() => {});
    } finally { entering = false; }
});

document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !document.querySelector('.modal:not(.hidden)')) window.closeLibrary();
}, true);


// ---- إضافة مدرب جديد ----
async function createCoach(name, id, pass) {
    id = id.toLowerCase();
    if (!name || !ID_RE.test(id)) throw new Error('أدخل الاسم، ورقم دخول: ' + ID_MSG);
    const bad = passRuleErr(pass, 'coach'); if (bad) throw new Error(bad);
    await provisionAccount(id, pass, (uid) => setDoc(doc(db, "users", id), { id, uid, name, role: "coach", mustChange: true }));
}
window.addCoach = async () => {
    const g = (id) => document.getElementById(id).value.trim();
    const name = g('nc-name');
    try {
        await createCoach(name, g('nc-id'), g('nc-pass'));
        ['nc-name', 'nc-id', 'nc-pass'].forEach(i => document.getElementById(i).value = '');
        showToast(`تم إنشاء حساب المدرب ${name}`);
    } catch (e) { showErr(AUTH_ERR[e.code] || e.message); }
};


// ---- الثيم ----
let justDone = null, justCard = null;
function applyTheme() {
    let light = false;
    try { light = localStorage.getItem('cp_theme') === 'light'; } catch (e) {}
    document.body.classList.toggle('t-light', light && document.body.classList.contains('trainee-mode'));
}
window.toggleTheme = () => {
    const light = !document.body.classList.contains('t-light');
    try { localStorage.setItem('cp_theme', light ? 'light' : 'dark'); } catch (e) {}
    applyTheme();
};


// ---- شريط تقدم التمرير + عدّاد الأرقام ----
let spTick = false;
window.addEventListener('scroll', () => {
    if (spTick) return; spTick = true;
    requestAnimationFrame(() => {
        spTick = false;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        document.getElementById('scroll-progress').style.transform = `scaleX(${max > 0 ? Math.min(1, window.scrollY / max) : 0})`;
    });
}, { passive: true });
document.querySelectorAll('[data-count]').forEach(el => {
    const to = +el.dataset.count, pre = el.dataset.prefix || '', suf = el.dataset.suffix || '', t0 = performance.now();
    const tick = (t) => {
        const k = Math.min(1, (t - t0) / 1800), v = Math.round(to * (1 - Math.pow(1 - k, 3)));
        el.textContent = pre + v.toLocaleString('en-US') + suf;
        if (k < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
});


// ========================================================
// لوحة الأدمن
// ========================================================
const isAdmin = () => !!currentUser && (currentUser.id === '100' || currentUser.admin === true);
const DEF_LAND = {
    hero: { badge: 'تدريب علمي • متابعة لحظية', title: 'ارتقِ بمستواك البدني مع نظام تدريب رقمي متكامل', text: 'برامج تدريبية مصممة بدقة لهدفك، مربوطة بتطبيق متابعة احترافي يسجل أوزانك، يحسب حجم تدريبك، ويربطك بمدربك لحظة بلحظة.' },
    stats: [{ n: 250, prefix: '+', suffix: '', label: 'متدرب ناجح' }, { n: 8, prefix: '', suffix: ' سنوات', label: 'خبرة ميدانية' }, { n: 100, prefix: '', suffix: '%', label: 'تخصيص مرن' }],
    features: [
        { icon: 'fa-sliders', title: 'برامج مرنة 100%', text: 'تحديث مستمر للتمارين والجولات والتكرارات بناءً على استجابة عضلاتك وتطور أوزانك.' },
        { icon: 'fa-mobile-screen-button', title: 'تتبع احترافي داخل النادي', text: 'مقارنة فورية مع أوزانك السابقة، مؤقت راحة تلقائي، وحساب إجمالي حجم التدريب المرفوع.' },
        { icon: 'fa-chart-line', title: 'إشراف مباشر من المدرب', text: 'تصل تقارير جلساتك وأوزانك إلى المدرب فور انتهاء التمرين لتحليل الأداء وتعديل الخطة.' }],
    steps: [
        { title: 'اختر باقتك', text: 'اطلب اشتراكك وحدد هدفك: تضخيم، تنشيف، أو لياقة عامة.' },
        { title: 'استلم برنامجك', text: 'يصمم لك المدرب جدولاً مخصصاً وأهدافاً غذائية، وتصلك بيانات دخولك.' },
        { title: 'تمرّن وتابع تقدمك', text: 'سجّل أوزانك وجولاتك ووجباتك، ويتابعك مدربك لحظة بلحظة.' }],
    packages: [
        { name: 'الباقة الأساسية', price: '30$', period: 'شهر واحد', features: ['برنامج تدريبي مخصص بالكامل', 'وصول كامل لتطبيق المتابعة', 'تعديل أسبوعي على الجدول'], featured: false },
        { name: 'الباقة الاحترافية VIP', price: '75$', period: '3 أشهر', features: ['برنامج تدريبي + جدول غذائي مرن', 'وصول كامل لتطبيق المتابعة', 'تعديل فوري على التمارين والأوزان', 'مراجعة أسبوعية لتكنيك الأداء'], featured: true }],
    faq: [
        { q: 'هل أحتاج لخبرة سابقة؟', a: 'لا. تُبنى البرامج على مستواك من مبتدئ إلى متقدم، ولكل تمرين شرح خطوة بخطوة داخل مكتبة التمارين.' },
        { q: 'كيف يتابعني المدرب؟', a: 'كل جولة ووزن ووجبة تسجلها تظهر لمدربك مباشرة مع إحصائيات تقدمك، ويصله تنبيه إذا غبت عن التمرين.' },
        { q: 'هل يعمل على الجوال؟', a: 'نعم، التطبيق مصمم للجوال أولاً ويعمل من المتصفح بدون تثبيت.' },
        { q: 'هل يمكن تعديل البرنامج؟', a: 'يعدّله المدرب حسب تقدمك، وتستطيع تعديل الأوزان والراحة وعدد الجولات بنفسك أثناء التمرين.' },
        { q: 'كيف أشترك؟', a: 'اختر الباقة واملأ طلب الاشتراك، وسيتواصل معك المدرب لتفعيل حسابك وإرسال بيانات الدخول.' }],
    cta: { title: 'جاهز لتبدأ تحولك؟', text: 'انضم الآن واحصل على برنامج مصمم لهدفك ومتابعة حقيقية خطوة بخطوة' },
    footerText: 'تدريب علمي ومتابعة ذكية لكل متدرب', whatsapp: '', heroImage: '',
    colors: { primary: '#7c6cff', violet: '#b06cff', teal: '#19e3c0' }, hidden: {}
};
const mergeLand = (d = {}) => ({ ...structuredClone(DEF_LAND), ...d, hero: { ...DEF_LAND.hero, ...d.hero }, cta: { ...DEF_LAND.cta, ...d.cta }, colors: { ...DEF_LAND.colors, ...d.colors }, hidden: { ...d.hidden } });
let LAND = mergeLand();
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
const getP = (p) => p.split('.').reduce((o, k) => o?.[k], LAND);
const setP = (p, v) => { const ks = p.split('.'), last = ks.pop(); ks.reduce((o, k) => o[k], LAND)[last] = v; };

function runCountUp() {
    document.querySelectorAll('#land-stats [data-count]').forEach(el => {
        const to = +el.dataset.count, pre = el.dataset.prefix || '', suf = el.dataset.suffix || '', t0 = performance.now();
        const tick = (t) => { const k = Math.min(1, (t - t0) / 1600); el.textContent = pre + Math.round(to * (1 - Math.pow(1 - k, 3))).toLocaleString('en-US') + suf; if (k < 1) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
    });
}
function observeReveal(root) {
    root.querySelectorAll('.card, .faq-item').forEach(el => { el.classList.add('reveal'); revealObserver.observe(el); });
}
function renderLanding() {
    const L = LAND, $ = (id) => document.getElementById(id);
    $('land-badge').textContent = L.hero.badge; $('land-title').textContent = L.hero.title; $('land-text').textContent = L.hero.text;
    $('land-stats').innerHTML = L.stats.map(x => `<div class="h-stat"><strong data-count="${+x.n || 0}" data-prefix="${esc(x.prefix)}" data-suffix="${esc(x.suffix)}">${esc(x.prefix)}${esc(x.n)}${esc(x.suffix)}</strong><span>${esc(x.label)}</span></div>`).join('');
    runCountUp();
    $('land-features').innerHTML = L.features.map(f => `<div class="card feature-card"><div class="icon-box"><i class="fa-solid ${esc(f.icon)}"></i></div><h3>${esc(f.title)}</h3><p>${esc(f.text)}</p></div>`).join('');
    $('land-steps').innerHTML = L.steps.map((x, i) => `<div class="card step"><span class="step-n">${String(i + 1).padStart(2, '0')}</span><h3>${esc(x.title)}</h3><p>${esc(x.text)}</p></div>`).join('');
    $('land-packages').innerHTML = L.packages.map(p => `<div class="card package-card ${p.featured ? 'featured' : ''}">${p.featured ? '<div class="popular-badge">الأكثر اختياراً</div>' : ''}<h3>${esc(p.name)}</h3><div class="price">${p.price ? esc(p.price) : 'تواصل للسعر'}${p.period ? `<small>/ ${esc(p.period)}</small>` : ''}</div><ul>${(p.features || []).map(f => `<li><i class="fa-solid fa-check"></i> ${esc(f)}</li>`).join('')}</ul><button class="${p.featured ? 'btn-primary' : 'btn-secondary'} full-width" data-n="${esc(p.name + ' - ' + (p.period || p.price))}" onclick="openJoinModal(this.dataset.n)">اشترك الآن</button></div>`).join('');
    $('land-faq').innerHTML = L.faq.map(x => `<details class="faq-item"><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join('');
    ['land-features', 'land-steps', 'land-packages', 'land-faq'].forEach(id => observeReveal($(id)));
    $('land-cta-title').textContent = L.cta.title; $('land-cta-text').textContent = L.cta.text; $('land-foot').textContent = L.footerText;
    const wa = String(L.whatsapp || '').replace(/\D/g, '');
    $('wa-float').classList.toggle('hidden', !wa);
    if (wa) $('wa-float').href = `https://wa.me/${wa}`;
    $('hero-overlay').style.backgroundImage = safeUrl(L.heroImage) ? `url("${safeUrl(L.heroImage)}")` : '';
    ['about', 'how', 'transformations', 'calculator', 'packages', 'faq', 'land-cta'].forEach(id => $(id)?.classList.toggle('hidden', !!L.hidden[id]));
    const c = L.colors, r = document.documentElement.style;
    if ([c.primary, c.violet, c.teal].every(x => /^#[0-9a-f]{6}$/i.test(x))) {
        r.setProperty('--primary', c.primary); r.setProperty('--primary-hover', c.primary); r.setProperty('--violet', c.violet); r.setProperty('--teal', c.teal); r.setProperty('--glow', rgba(c.primary, .4));
    }
}
async function loadLanding() {
    try { const sn = await getDoc(doc(db, "settings", "landing")); if (sn.exists()) LAND = mergeLand(sn.data()); } catch (e) {}
    renderLanding();
}

const ADM_TABS = [['overview', 'نظرة عامة', 'fa-gauge-high'], ['content', 'نصوص الواجهة', 'fa-pen-nib'], ['packages', 'الباقات', 'fa-tags'], ['lists', 'المميزات والأسئلة', 'fa-list-check'], ['look', 'المظهر والأقسام', 'fa-palette'], ['coaches', 'المدربون', 'fa-user-tie']];
const SECS = [['about', 'المميزات'], ['how', 'كيف تبدأ'], ['transformations', 'التحولات'], ['calculator', 'حاسبة السعرات'], ['packages', 'الباقات'], ['faq', 'الأسئلة الشائعة'], ['land-cta', 'لافتة الدعوة']];
const ADM_BAR = `<div class="adm-bar"><button class="btn-secondary" onclick="admReset()"><i class="fa-solid fa-rotate-left"></i> استرجاع الافتراضي</button><button class="btn-primary" onclick="admSave()"><i class="fa-solid fa-cloud-arrow-up"></i> حفظ ونشر على الموقع</button></div>`;
let admTab = 'overview';
const A = (p, label, o = {}) => {
    const v = getP(p), at = `data-p="${p}"${o.lines ? ' data-lines="1"' : ''}`;
    return `<div class="form-group"><label>${label}</label>${o.area
        ? `<textarea ${at} rows="${o.rows || 3}">${esc(o.lines ? (v || []).join('\n') : v)}</textarea>`
        : `<input type="${o.type || 'text'}" ${at} value="${esc(v)}"${o.ph ? ` placeholder="${esc(o.ph)}"` : ''}>`}</div>`;
};
const ITEM = (key, i, inner) => `<div class="adm-item"><button class="btn-danger btn-sm adm-del" onclick="admDel('${key}',${i})"><i class="fa-solid fa-trash"></i></button>${inner}</div>`;
const addBtn = (key, l) => `<button class="btn-secondary btn-sm" onclick="admAdd('${key}')"><i class="fa-solid fa-plus"></i> ${l}</button>`;

window.renderAdmin = async () => {
    if (!isAdmin()) return;
    document.getElementById('admin-nav').innerHTML = ADM_TABS.map(([k, l, ic]) => `<button class="fchip ${admTab === k ? 'active' : ''}" onclick="admGo('${k}')"><i class="fa-solid ${ic}"></i> ${l}</button>`).join('');
    const views = { overview: admOverview, content: admContent, packages: admPackages, lists: admLists, look: admLook, coaches: admCoaches };
    document.getElementById('admin-body').innerHTML = '<p class="text-muted">جاري التحميل...</p>';
    try { document.getElementById('admin-body').innerHTML = await views[admTab](); } catch (e) { showErr("تعذر التحميل: " + e.message); }
};
window.admGo = (t) => { admTab = t; renderAdmin(); };
window.admAdd = (key) => {
    const d = { stats: { n: 0, prefix: '', suffix: '', label: 'إحصائية' }, features: { icon: 'fa-star', title: 'ميزة جديدة', text: '' }, steps: { title: 'خطوة جديدة', text: '' }, faq: { q: 'سؤال جديد', a: '' }, packages: { name: 'باقة جديدة', price: '', period: 'شهر', features: ['ميزة'], featured: false } };
    LAND[key].push(structuredClone(d[key])); renderAdmin();
};
window.admDel = (key, i) => { LAND[key].splice(i, 1); renderAdmin(); };
window.admReset = () => { if (confirm("استرجاع كل نصوص الواجهة للقيم الافتراضية؟ (لن يُنشر قبل الضغط على حفظ)")) { LAND = mergeLand(); renderAdmin(); } };
window.admSave = async () => {
    try { await setDoc(doc(db, "settings", "landing"), { ...LAND, updatedAt: Date.now() }); renderLanding(); showToast("تم النشر على الموقع"); }
    catch (e) { showErr("تعذر النشر: " + e.message); }
};
document.getElementById('admin-body').addEventListener('input', (e) => {
    const el = e.target, p = el.dataset.p;
    if (!p) return;
    const v = el.type === 'checkbox' ? el.checked : el.value;
    setP(p, el.dataset.lines ? v.split('\n').map(x => x.trim()).filter(Boolean) : v);
});

async function admOverview() {
    const [us, ls, rs] = await Promise.all([getDocs(collection(db, "users")), getDocs(collection(db, "workoutLogs")), getDocs(collection(db, "joinRequests"))]);
    const users = []; us.forEach(d => users.push(d.data()));
    const coaches = users.filter(u => u.role === 'coach'), trainees = users.filter(u => u.role === 'trainee');
    const wk = Date.now() - 7 * 864e5; let l7 = 0; ls.forEach(d => { if (d.data().timestamp > wk) l7++; });
    const tile = (v, l) => `<div class="tile"><strong>${v}</strong><span>${l}</span></div>`;
    return `<div class="tiles adm-tiles">${tile(coaches.length, 'مدربون')}${tile(trainees.length, 'متدربون')}${tile(l7, 'جلسات آخر 7 أيام')}${tile(rs.size, 'طلبات اشتراك معلّقة')}</div>
        <div class="card"><h3>المدربون ومتدربوهم</h3><div class="mt-1">${coaches.map(c => `<div class="meal-row"><strong>${esc(c.name)} <span class="text-muted">#${esc(c.id)}</span></strong><span class="tag-success">${trainees.filter(t => (t.coachId || '100') === c.id).length} متدرب</span></div>`).join('')}</div></div>`;
}
function admContent() {
    return `<div class="settings-grid">
        <div class="card"><h3><i class="fa-solid fa-rocket"></i> الواجهة الرئيسية</h3>${A('hero.badge', 'الشارة العلوية')}${A('hero.title', 'العنوان الرئيسي', { area: 1, rows: 2 })}${A('hero.text', 'النص التعريفي', { area: 1, rows: 4 })}${A('heroImage', 'رابط صورة الخلفية (اختياري)', { ph: 'https://...' })}</div>
        <div class="card"><h3><i class="fa-solid fa-chart-simple"></i> أرقام الواجهة</h3>${LAND.stats.map((s, i) => ITEM('stats', i, `<div class="adm-grid">${A(`stats.${i}.n`, 'الرقم', { type: 'number' })}${A(`stats.${i}.label`, 'الوصف')}${A(`stats.${i}.prefix`, 'قبل الرقم', { ph: '+' })}${A(`stats.${i}.suffix`, 'بعد الرقم', { ph: '%' })}</div>`)).join('')}${addBtn('stats', 'رقم')}</div>
        <div class="card"><h3><i class="fa-solid fa-bullhorn"></i> الدعوة والتواصل</h3>${A('cta.title', 'عنوان لافتة الدعوة')}${A('cta.text', 'نص اللافتة')}${A('whatsapp', 'رقم واتساب (بالرمز الدولي، بدون +)', { ph: '905xxxxxxxxx' })}${A('footerText', 'وصف الفوتر')}</div></div>${ADM_BAR}`;
}
function admPackages() {
    return `${LAND.packages.map((p, i) => ITEM('packages', i, `<div class="adm-grid">${A(`packages.${i}.name`, 'اسم الباقة')}${A(`packages.${i}.price`, 'السعر', { ph: '30$' })}${A(`packages.${i}.period`, 'المدة', { ph: 'شهر واحد' })}</div>${A(`packages.${i}.features`, 'المميزات (كل ميزة في سطر)', { area: 1, lines: 1, rows: 4 })}<label class="chk"><input type="checkbox" data-p="packages.${i}.featured" ${p.featured ? 'checked' : ''}> باقة مميزة (الأكثر اختياراً)</label>`)).join('')}${addBtn('packages', 'باقة جديدة')}${ADM_BAR}`;
}
function admLists() {
    return `<div class="settings-grid">
        <div class="card"><h3><i class="fa-solid fa-star"></i> المميزات</h3>${LAND.features.map((f, i) => ITEM('features', i, `${A(`features.${i}.title`, 'العنوان')}${A(`features.${i}.icon`, 'اسم الأيقونة (FontAwesome)', { ph: 'fa-dumbbell' })}${A(`features.${i}.text`, 'الوصف', { area: 1 })}`)).join('')}${addBtn('features', 'ميزة')}</div>
        <div class="card"><h3><i class="fa-solid fa-shoe-prints"></i> خطوات البدء</h3>${LAND.steps.map((f, i) => ITEM('steps', i, `${A(`steps.${i}.title`, 'العنوان')}${A(`steps.${i}.text`, 'الوصف', { area: 1 })}`)).join('')}${addBtn('steps', 'خطوة')}</div>
        <div class="card"><h3><i class="fa-solid fa-circle-question"></i> الأسئلة الشائعة</h3>${LAND.faq.map((f, i) => ITEM('faq', i, `${A(`faq.${i}.q`, 'السؤال')}${A(`faq.${i}.a`, 'الجواب', { area: 1 })}`)).join('')}${addBtn('faq', 'سؤال')}</div></div>${ADM_BAR}`;
}
function admLook() {
    return `<div class="settings-grid">
        <div class="card"><h3><i class="fa-solid fa-palette"></i> ألوان الموقع</h3><p class="text-muted mt-half">تتغير الأزرار والتدرجات في كل الموقع</p>
            <div class="adm-grid mt-1">${A('colors.primary', 'الرئيسي', { type: 'color' })}${A('colors.violet', 'الثانوي', { type: 'color' })}${A('colors.teal', 'اللون المميز', { type: 'color' })}</div></div>
        <div class="card"><h3><i class="fa-solid fa-eye-slash"></i> إظهار وإخفاء الأقسام</h3><div class="mt-1">${SECS.map(([id, l]) => `<label class="chk"><input type="checkbox" data-p="hidden.${id}" ${LAND.hidden[id] ? 'checked' : ''}> إخفاء قسم «${l}»</label>`).join('')}</div></div></div>${ADM_BAR}`;
}
async function admCoaches() {
    const us = await getDocs(collection(db, "users")), coaches = [];
    us.forEach(d => { if (d.data().role === 'coach') coaches.push(d.data()); });
    return `<div class="card"><h3>المدربون</h3><div class="mt-1">${coaches.map(c => `<div class="meal-row"><div><strong>${esc(c.name)}</strong> <span class="text-muted">#${esc(c.id)}</span></div><div class="rr-actions" data-id="${esc(c.id)}"><button class="btn-secondary btn-sm" title="كلمة مرور جديدة" onclick="admCoachPass(this.parentNode.dataset.id)"><i class="fa-solid fa-key"></i></button>${c.id !== '100' ? `<button class="btn-danger btn-sm" title="حذف" onclick="admCoachDel(this.parentNode.dataset.id)"><i class="fa-solid fa-trash"></i></button>` : ''}</div></div>`).join('')}</div></div>
        <div class="card mt-1"><h3>إضافة مدرب</h3><div class="adm-grid mt-1"><div class="form-group"><label>الاسم</label><input id="ac-name"></div><div class="form-group"><label>رقم الدخول (أحرف صغيرة وأرقام)</label><input id="ac-id"></div><div class="form-group"><label>كلمة المرور (8 أحرف+ حروف وأرقام)</label><input id="ac-pass"></div></div><button class="btn-primary" onclick="admAddCoach()"><i class="fa-solid fa-user-plus"></i> إنشاء</button></div>`;
}
window.admAddCoach = async () => {
    const g = (id) => document.getElementById(id).value.trim();
    try { await createCoach(g('ac-name'), g('ac-id'), g('ac-pass')); showToast("تم إنشاء حساب المدرب"); renderAdmin(); }
    catch (e) { showErr(AUTH_ERR[e.code] || e.message); }
};
window.admCoachPass = (id) => { resetAccountPassword(id, `المدرب ${id}`, 'coach'); };
window.admCoachDel = async (id) => {
    if (!confirm("حذف هذا المدرب؟ سيُنقل متدربوه وتقاريرهم إلى حسابك الرئيسي.")) return;
    try {
        const us = await getDocs(query(collection(db, "users"), where("coachId", "==", id)));
        for (const d of us.docs) {
            await setDoc(doc(db, "users", d.id), { coachId: '100' }, { merge: true });
            for (const col of ['workoutLogs', 'nutrition']) {
                const s = await getDocs(query(collection(db, col), where("traineeId", "==", d.id)));
                for (const x of s.docs) await setDoc(x.ref, { coachId: '100' }, { merge: true });
            }
        }
        await deleteDoc(doc(db, "users", id));
        showToast(`تم حذف المدرب (ثم شغّل: node admin-tools.mjs delete ${id})`, 'ok', 6000); renderAdmin();
    } catch (e) { showErr("تعذر الحذف: " + e.message); }
};

renderLanding();
if (FIREBASE_READY) loadLanding();


// ========================================================
// إدارة الحالات والنوافذ
// ========================================================
function setView(v) {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    window.closeLibrary?.();
    const show = { landing: ['landing-page', 'public-nav'], trainee: ['trainee-dashboard', 'app-nav'], coach: ['coach-dashboard', 'app-nav'] }[v];
    ['landing-page', 'public-nav', 'app-nav', 'trainee-dashboard', 'coach-dashboard'].forEach(id => document.getElementById(id).classList.toggle('hidden', !show.includes(id)));
    document.body.dataset.view = v;
    window.scrollTo(0, 0);
}
window.openModal = (id) => {
    document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    const m = document.getElementById(id);
    m.classList.remove('hidden');
    m.querySelector('input:not([type=hidden]), select, textarea')?.focus({ preventScroll: true });
};
function vErr(id, msg) {
    const el = document.getElementById(id);
    el.classList.add('invalid');
    let sm = el.parentNode.querySelector('.field-err');
    if (!sm) { sm = document.createElement('small'); sm.className = 'field-err'; el.parentNode.appendChild(sm); }
    sm.textContent = msg;
    el.focus();
    return false;
}
function vClear(form) {
    form.querySelectorAll('.invalid').forEach(e => e.classList.remove('invalid'));
    form.querySelectorAll('.field-err').forEach(e => e.remove());
}
document.addEventListener('input', (e) => {
    if (e.target.classList?.contains('invalid')) { e.target.classList.remove('invalid'); e.target.parentNode.querySelector('.field-err')?.remove(); }
});
const genPass = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
const passRuleErr = (p, role) => {
    if (p === '123') return 'كلمة المرور هذه شائعة، اختر غيرها';
    if (role === 'coach') return (p.length < 8 || !/[A-Za-z\u0600-\u06FF]/.test(p) || !/[0-9]/.test(p)) ? 'كلمة مرور المدرب: 8 أحرف على الأقل وتجمع حروفاً وأرقاماً' : '';
    return p.length < 6 ? 'كلمة المرور 6 أحرف على الأقل' : '';
};
window.forceChangePass = async (e) => {
    e.preventDefault(); vClear(e.target);
    const a = document.getElementById('fp-new').value, b = document.getElementById('fp-conf').value;
    const bad = passRuleErr(a, currentUser.role);
    if (bad) return vErr('fp-new', bad);
    if (a !== b) return vErr('fp-conf', 'التأكيد غير مطابق');
    try {
        await updatePassword(auth.currentUser, a);
        await setDoc(doc(db, "users", currentUser.id), { mustChange: false }, { merge: true });
        currentUser.mustChange = false;
        e.target.reset();
        window.closeModal('force-pass-modal');
        showToast("تم تعيين كلمة المرور الجديدة");
    } catch (err) {
        if (err.code === 'auth/requires-recent-login') { showErr("انتهت الجلسة، سجّل الدخول من جديد ثم غيّر كلمة المرور"); return window.logout(); }
        showErr(AUTH_ERR[err.code] || "تعذر الحفظ: " + err.message);
    }
};
calcCalories();
calculate1RM();


// ========================================================
// صور التمارين
// ========================================================
const IMG_BASE = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/';
const IMG_DB = 'https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json';
const EN = {
    'ضغط بار مستوي': [['barbell', 'bench', 'press', 'medium'], ['barbell', 'bench', 'press']],
    'ضغط دمبل مائل للأعلى': [['incline', 'dumbbell', 'press']],
    'تجميع كيبل': [['cable', 'crossover'], ['cable', 'fly']],
    'تجميع دمبل': [['dumbbell', 'flyes']],
    'ضغط جهاز': [['machine', 'bench', 'press'], ['chest', 'press']],
    'متوازي (Dips)': [['dips', 'chest'], ['dip']],
    'سحب أمامي واسع': [['wide-grip', 'lat', 'pulldown'], ['lat', 'pulldown']],
    'تجديف بار': [['bent', 'over', 'barbell', 'row']],
    'تجديف كيبل جالس': [['seated', 'cable', 'row']],
    'سحب ذراع مستقيم': [['straight-arm', 'pulldown']],
    'رفعة ميتة': [['barbell', 'deadlift']],
    'عقلة': [['pullups'], ['pull-up'], ['chin-up']],
    'ضغط أكتاف دمبل': [['dumbbell', 'shoulder', 'press']],
    'رفرفة جانبي': [['side', 'lateral', 'raise'], ['lateral', 'raise']],
    'رفرفة أمامي': [['front', 'dumbbell', 'raise']],
    'رفرفة خلفي': [['reverse', 'flyes'], ['rear', 'delt']],
    'ضغط أرنولد': [['arnold', 'press']],
    'سحب للوجه': [['face', 'pull']],
    'باي بار': [['barbell', 'curl']],
    'باي دمبل تبادلي': [['dumbbell', 'alternate', 'curl'], ['alternate', 'curl']],
    'باي هامر': [['hammer', 'curl']],
    'باي تركيز': [['concentration', 'curl']],
    'ترايسبس حبل': [['triceps', 'pushdown', 'rope'], ['triceps', 'pushdown']],
    'ترايسبس فرنسي': [['skullcrusher'], ['lying', 'triceps', 'press']],
    'ضغط ضيق': [['close-grip', 'bench', 'press']],
    'ترايسبس خلف الرأس كيبل': [['cable', 'overhead', 'triceps'], ['overhead', 'triceps', 'extension']],
    'سكوات بار': [['barbell', 'squat']],
    'ضغط أرجل': [['leg', 'press']],
    'رومانيان ديدلفت': [['romanian', 'deadlift']],
    'تمديد أرجل': [['leg', 'extension']],
    'ثني أرجل': [['lying', 'leg', 'curl'], ['leg', 'curl']],
    'لانجز': [['dumbbell', 'lunge'], ['lunge']],
    'سمانة واقف': [['standing', 'calf', 'raise']],
    'كرنش': [['crunch']],
    'رفع أرجل': [['hanging', 'leg', 'raise'], ['leg', 'raise']],
    'بلانك': [['plank']],
    'كرنش كيبل': [['cable', 'crunch']]
};
const NOISE = ['close', 'wide', 'incline', 'decline', 'reverse', 'one-arm', 'single', 'smith', 'band', 'chain', 'kettlebell', 'stability', 'ball', 'suspended', 'wheel', 'towel', 'drop', 'isometric', 'alternating', 'weighted'];
let exImgs = {}, exImgDB = null, exImgBusy = null;
try { exImgs = JSON.parse(localStorage.getItem('cp_eximg_v1') || '{}'); } catch (e) {}

const imgsOf = (x) => safeUrl(x.img) ? [x.img] : (exImgs[x.name] || []);
const exThumb = (name) => {
    const u = (exImgs[name] || [])[0] || safeUrl(exStore[name]?.img);
    return u ? `<img class="ex-thumb" src="${esc(u)}" alt="" loading="lazy" data-n="${esc(name)}" onclick="openExDetail(this.dataset.n)" onerror="this.remove()">` : '';
};
function matchEx(alts, db) {
    for (const toks of alts) {
        const noise = NOISE.filter(n => !toks.some(t => t.includes(n) || n.includes(t)));
        let best = null;
        for (const e of db) {
            const n = e.name.toLowerCase();
            if (toks.every(t => n.includes(t)) && !noise.some(w => n.includes(w)) && (!best || e.name.length < best.name.length)) best = e;
        }
        if (best?.images?.length) return best.images.slice(0, 2).map(p => IMG_BASE + p);
    }
    return [];
}
async function ensureExImages(names) {
    const need = [...new Set(names)].filter(n => !(n in exImgs));
    if (!need.length) return false;
    if (!exImgBusy) exImgBusy = fetch(IMG_DB).then(r => r.json()).then(d => (exImgDB = d)).catch(() => null);
    const db = exImgDB || await exImgBusy;
    if (!db) { exImgBusy = null; return false; }
    need.forEach(n => {
        const en = exStore[n]?.en;
        const alts = en ? [en.toLowerCase().split(/[\s,]+/).filter(Boolean)] : EN[n];
        exImgs[n] = alts ? matchEx(alts, db) : [];
    });
    try { localStorage.setItem('cp_eximg_v1', JSON.stringify(exImgs)); } catch (e) {}
    return true;
}


// ---- قائمة الهيدر على الموبايل ----
window.toggleNavMenu = (force) => {
    const n = document.getElementById('main-navbar');
    const open = typeof force === 'boolean' ? force : !n.classList.contains('menu-open');
    n.classList.toggle('menu-open', open);
    document.getElementById('nav-toggle').setAttribute('aria-expanded', String(open));
};
document.addEventListener('click', e => {
    const n = document.getElementById('main-navbar');
    if (!n.classList.contains('menu-open')) return;
    if (!n.contains(e.target) || e.target.closest('.nav-links a, .nav-links button, .user-nav button')) toggleNavMenu(false);
});


// ========================================================
// التنبيهات (FCM): تسجيل الـ Service Worker + حفظ الجهاز والتفضيلات في devices
// ضع مفتاح VAPID هنا: Firebase Console ← Project settings ← Cloud Messaging ← Web Push certificates
// ========================================================
const VAPID_KEY = 'BDQGxeDDSVds6ecqu2ZoyvUl8TpM_2puHeEeBA4KqSci38BsWrFsrO3kUJmuHE8OP9SIMuoqrBwRas9ipj-kZSk';
let swReg = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('firebase-messaging-sw.js').then(r => { swReg = r; }).catch(() => {});

async function loadMessaging() {
    const mod = await import("https://www.gstatic.com/firebasejs/10.8.0/firebase-messaging.js");
    return mod;
}
async function pushSupported() {
    try {
        if (!VAPID_KEY || !('serviceWorker' in navigator) || !('Notification' in window)) return false;
        return await (await loadMessaging()).isSupported();
    } catch (e) { return false; }
}
const getPushToken = () => { try { return localStorage.getItem('cp_fcm'); } catch (e) { return null; } };
async function removeDeviceDoc() {
    const t = getPushToken();
    if (!t) return;
    try { await deleteDoc(doc(db, "devices", t)); } catch (e) {}
    try { localStorage.removeItem('cp_fcm'); } catch (e) {}
}

function renderPushCard() {
    const trainee = currentUser.role === 'trainee';
    const slot = document.getElementById(trainee ? 'push-slot-trainee' : 'push-slot-coach');
    if (!slot) return;
    const opts = trainee
        ? `<label class="chk"><input type="checkbox" id="pf-workout" checked> تذكير بالتمرين اليومي (إن لم تسجّل جلسة)</label>
           <div class="form-group"><label>وقت تذكير التمرين</label><input type="time" id="pf-workout-time" value="18:00"></div>
           <label class="chk"><input type="checkbox" id="pf-meals" checked> تذكير بتسجيل الوجبات</label>`
        : `<label class="chk"><input type="checkbox" id="pf-absence" checked> تنبيه بالمشتركين الغائبين</label>
           <div class="form-group"><label>وقت التنبيه</label><input type="time" id="pf-absence-time" value="10:00"></div>`;
    slot.innerHTML = `<div class="card mt-1"><h3><i class="fa-solid fa-bell"></i> التنبيهات</h3>
        <p class="text-muted mt-half" id="push-status"></p>
        <div class="mt-1">${opts}</div>
        <button class="btn-primary full-width mt-1" onclick="savePushPrefs()"><i class="fa-solid fa-bell"></i> تفعيل وحفظ التنبيهات</button>
        <button class="btn-secondary full-width mt-half" onclick="disablePush()"><i class="fa-solid fa-bell-slash"></i> إيقاف التنبيهات على هذا الجهاز</button></div>`;
    paintPushStatus();
    loadPushPrefs();
}
async function paintPushStatus() {
    const el = document.getElementById('push-status');
    if (!el) return;
    if (!(await pushSupported())) {
        el.textContent = !VAPID_KEY ? 'التنبيهات غير مفعّلة من الإدارة بعد.' : 'متصفحك لا يدعم التنبيهات. على الآيفون ثبّت التطبيق على الشاشة الرئيسية أولاً (iOS 16.4 فأحدث).';
        return;
    }
    el.textContent = getPushToken() ? 'التنبيهات مفعّلة على هذا الجهاز.' : 'فعّل التنبيهات لتصلك التذكيرات حتى والتطبيق مغلق.';
}
async function loadPushPrefs() {
    const t = getPushToken(), g = (id) => document.getElementById(id);
    if (!t) return;
    try {
        const sn = await getDoc(doc(db, "devices", t));
        if (!sn.exists()) return;
        const p = sn.data().prefs || {};
        if (g('pf-workout')) { g('pf-workout').checked = !!p.workout?.on; g('pf-workout-time').value = p.workout?.time || '18:00'; g('pf-meals').checked = !!p.meals?.on; }
        if (g('pf-absence')) { g('pf-absence').checked = !!p.absence?.on; g('pf-absence-time').value = p.absence?.time || '10:00'; }
    } catch (e) {}
}
window.savePushPrefs = async () => {
    if (!(await pushSupported())) return showErr(VAPID_KEY ? "هذا المتصفح لا يدعم التنبيهات" : "التنبيهات غير مفعّلة من الإدارة بعد");
    try {
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm !== 'granted') return showErr("لم يُسمح بالإشعارات، فعّلها من إعدادات المتصفح");
        const { getMessaging, getToken } = await loadMessaging();
        const reg = swReg || await navigator.serviceWorker.ready;
        const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
        if (!token) throw new Error('تعذر الحصول على رمز الجهاز');
        const trainee = currentUser.role === 'trainee', g = (id) => document.getElementById(id);
        const prefs = trainee
            ? { workout: { on: g('pf-workout').checked, time: g('pf-workout-time').value || '18:00' }, meals: { on: g('pf-meals').checked } }
            : { absence: { on: g('pf-absence').checked, time: g('pf-absence-time').value || '10:00' } };
        await setDoc(doc(db, "devices", token), {
            token, userId: currentUser.id, role: currentUser.role, name: currentUser.name,
            coachId: trainee ? (currentUser.coachId || '100') : currentUser.id,
            tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Damascus',
            prefs, updatedAt: Date.now()
        }, { merge: true });
        try { localStorage.setItem('cp_fcm', token); } catch (e) {}
        paintPushStatus();
        showToast("تم حفظ إعدادات التنبيهات");
    } catch (e) { showErr("تعذر تفعيل التنبيهات: " + e.message); }
};
window.disablePush = async () => {
    await removeDeviceDoc();
    paintPushStatus();
    showToast("تم إيقاف التنبيهات على هذا الجهاز");
};
