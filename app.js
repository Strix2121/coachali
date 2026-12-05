import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { 
    getFirestore, collection, doc, getDoc, getDocs, setDoc, addDoc, deleteDoc, query, orderBy, where 
} from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// ========================================================
// ضع مفاتيح مشروعك من فايربيس هنا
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
const FIREBASE_READY = !firebaseConfig.apiKey.includes("ضع");

// حماية من حقن HTML في النصوص القادمة من المستخدمين
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));

// متغيرات الحالة
let currentUser = null;
let currentUserProgram = {};
let previousPerformance = {}; // لتخزين الأوزان السابقة للمقارنة
let currentTraineeDay = "";
let activeExercisesState = []; // حالة الجولات الحية أثناء التمرين
let selectedClientId = null;
let selectedClientProgram = {};
let selectedEditorDay = "";

// مؤقتات الجلسة والراحة
let sessionSeconds = 0;
let sessionClockInterval = null;
let restInterval = null;
let restRemaining = 0;
let restTotal = 90;

// ========================================================
// تهيئة البيانات الأساسية في السحابة عند أول تشغيل
// ========================================================
async function initDefaultDatabase() {
    try {
        const coachSnap = await getDoc(doc(db, "users", "100"));
        if (!coachSnap.exists()) {
            await setDoc(doc(db, "users", "100"), { id: "100", pass: "123", name: "الكابتن عبد الله", role: "coach" });
            await setDoc(doc(db, "users", "101"), { id: "101", pass: "123", name: "أحمد محمد", role: "trainee", goal: "تضخيم عضلي صافي", compliance: "٩٥٪" });

            await setDoc(doc(db, "programs", "101"), {
                days: {
                    "اليوم ١: دفع (صدر وأكتاف)": [
                        { name: "بنش برس مستوي بالبار", sets: 4, reps: "٨ - ١٠", restSec: 120, notes: "تحكم بالنزول لمدة ٣ ثواني" },
                        { name: "تجميع دمبل عالي", sets: 3, reps: "١٠ - ١٢", restSec: 90, notes: "مدى حركي كامل وعصر في الأعلى" },
                        { name: "رفرفة جانبي بالدمبل", sets: 4, reps: "١٢ - ١٥", restSec: 60, notes: "بدون مرجحة الجسم" },
                        { name: "ترايسبس دفع بالحبل", sets: 3, reps: "١٢", restSec: 60, notes: "تثبيت المرفقين بجانب الجسم" }
                    ],
                    "اليوم ٢: سحب (ظهر وبايسبس)": [
                        { name: "سحب عالي أمامي واسع", sets: 4, reps: "١٠ - ١٢", restSec: 90, notes: "اسحب بالمرفقين للأسفل" },
                        { name: "تجديف بالبار المنحني", sets: 4, reps: "٨ - ١٠", restSec: 120, notes: "حافظ على استقامة الظهر" }
                    ]
                }
            });
        }
    } catch (error) {
        console.warn("يرجى التأكد من وضع مفاتيح firebaseConfig الصحيحة:", error);
    }
}
if (FIREBASE_READY) initDefaultDatabase();

let toastTimer;
function showToast(message, type = 'ok') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = 'toast' + (type === 'error' ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), 3600);
}
const showErr = (m) => showToast(m, 'error');

// --- التحكم بالنوافذ ---
window.openLoginModal = () => document.getElementById('login-modal').classList.remove('hidden');
window.openAddClientModal = () => document.getElementById('add-client-modal').classList.remove('hidden');
window.closeModal = (modalId) => document.getElementById(modalId).classList.add('hidden');
window.openJoinModal = (pkg) => {
    document.getElementById('selected-package-title').textContent = `الباقة المختارة: ${pkg}`;
    document.getElementById('join-modal').classList.remove('hidden');
};

// --- حاسبة السعرات في الصفحة الرئيسية ---
window.calculateCalories = (e) => {
    e.preventDefault();
    const weight = parseFloat(document.getElementById('calc-weight').value);
    const height = parseFloat(document.getElementById('calc-height').value);
    const age = parseFloat(document.getElementById('calc-age').value);
    const goal = document.getElementById('calc-goal').value;

    let tdee = Math.round(((10 * weight) + (6.25 * height) - (5 * age) + 5) * 1.55);
    if (goal === 'cut') tdee -= 450;
    if (goal === 'bulk') tdee += 350;

    const protein = Math.round(weight * 2);
    const fat = Math.round((tdee * 0.25) / 9);
    const carbs = Math.round((tdee - (protein * 4) - (fat * 9)) / 4);

    document.getElementById('res-cal').textContent = tdee;
    document.getElementById('res-pro').textContent = `${protein} غ`;
    document.getElementById('res-carb').textContent = `${carbs} غ`;
    document.getElementById('res-fat').textContent = `${fat} غ`;
    const rc = document.querySelector('.res-calories');
    rc.classList.remove('bump'); void rc.offsetWidth; rc.classList.add('bump');
};

window.submitJoinRequest = async (e) => {
    e.preventDefault();
    const pkg = document.getElementById('selected-package-title').textContent.replace('الباقة المختارة: ', '');
    const name = document.getElementById('req-name').value.trim();
    const phone = document.getElementById('req-phone').value.trim();
    const goal = document.getElementById('req-goal').value.trim();

    if (!FIREBASE_READY) return showErr("فايربيس غير مربوط بعد — ضع مفاتيح مشروعك في firebaseConfig");
    try {
        await addDoc(collection(db, "joinRequests"), { name, phone, package: pkg, goal, createdAt: Date.now() });
        window.closeModal('join-modal');
        e.target.reset();
        showToast("تم إرسال طلبك بنجاح! سيتواصل معك المدرب قريباً.");
    } catch (err) { showErr("تعذر إرسال الطلب: " + err.message); }
};

// --- تسجيل الدخول ---
window.handleLogin = async (event) => {
    event.preventDefault();
    if (!FIREBASE_READY) return showErr("فايربيس غير مربوط بعد — ضع مفاتيح مشروعك في firebaseConfig داخل app.js");
    const idInput = document.getElementById('sub-id').value.trim();
    const passInput = document.getElementById('sub-pass').value.trim();

    try {
        const userSnap = await getDoc(doc(db, "users", idInput));
        if (!userSnap.exists() || userSnap.data().pass !== passInput) {
            showErr("رقم الاشتراك أو كلمة المرور غير صحيحة!");
            return;
        }
        currentUser = userSnap.data();
        window.closeModal('login-modal');
        setupAppView();
    } catch (err) {
        showErr("خطأ في الاتصال بالسحابة: " + err.message);
    }
};

function setupAppView() {
    document.getElementById('landing-page').classList.add('hidden');
    document.getElementById('public-nav').classList.add('hidden');
    document.getElementById('app-nav').classList.remove('hidden');
    document.getElementById('welcome-user').innerHTML = `<i class="fa-solid fa-user"></i> ${esc(currentUser.name)}`;
    document.body.classList.toggle('trainee-mode', currentUser.role === 'trainee');

    if (currentUser.role === 'trainee') {
        document.getElementById('trainee-dashboard').classList.remove('hidden');
        initTraineeApp();
    } else {
        document.getElementById('coach-dashboard').classList.remove('hidden');
        renderCoachDashboard();
    }
}

window.logout = () => {
    currentUser = null;
    flushSave();
    clearInterval(sessionClockInterval);
    sessionRunning = false;
    document.body.classList.remove('trainee-mode');
    window.stopTimer();
    document.getElementById('trainee-dashboard').classList.add('hidden');
    document.getElementById('coach-dashboard').classList.add('hidden');
    document.getElementById('app-nav').classList.add('hidden');
    document.getElementById('landing-page').classList.remove('hidden');
    document.getElementById('public-nav').classList.remove('hidden');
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

// حفظ تلقائي لأرقام الأسبوع الحالي (الأوزان، التكرارات، الراحة، عدد الجولات)
function queueSave() {
    const ref = weekRef(), day = currentTraineeDay;
    const snap = Object.fromEntries(activeExercisesState.map(ex => [ex.name, { rest: ex.restSec, sets: ex.setsData }]));
    weekData[day] = snap;
    pendingSave = () => setDoc(ref, { data: { [day]: snap }, updatedAt: Date.now() }, { merge: true })
        .catch(e => showErr("تعذر الحفظ: " + e.message));
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSave, 600);
}
function flushSave() {
    clearTimeout(saveTimer);
    if (pendingSave) { pendingSave(); pendingSave = null; }
}

async function initTraineeApp() {
    document.getElementById('t-date').textContent = new Date().toLocaleDateString('ar', { weekday: 'long', day: 'numeric', month: 'long' });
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
    renderProWorkoutCards();
}

function renderProWorkoutCards() {
    const box = document.getElementById('workout-container');
    if (!activeExercisesState.length) {
        box.innerHTML = '<div class="rest-day"><i class="fa-solid fa-couch"></i>يوم راحة — استرح وتعافَ جيداً</div>';
        return;
    }
    box.innerHTML = activeExercisesState.map((ex, i) => {
        const done = ex.setsData.length > 0 && ex.setsData.every(s => s.completed);
        const mins = Math.round((ex.restSec / 60) * 10) / 10;
        const prev = previousPerformance[ex.name] ?? 0;
        return `<div class="ex-card ${done ? 'done' : ''}">
            <div class="ex-top"><span class="ex-num">${i + 1}</span><h3>${esc(ex.name)}</h3></div>
            ${ex.notes ? `<div class="ex-note"><i class="fa-solid fa-lightbulb"></i> ${esc(ex.notes)}</div>` : ''}
            <div class="ex-ctrls">
                <label class="rest-box">راحة <input type="number" min="0" step="0.5" value="${mins}" onchange="setRest(${i}, this.value)"> د</label>
                <div class="sets-box"><button onclick="removeLastSet(${i})">−</button><span>${ex.setsData.length} مجموعات</span><button onclick="addExtraSet(${i})">+</button></div>
            </div>
            <div class="grid-head"><span></span><span>الوزن (كغ)</span><span>العدات</span><span></span></div>
            ${ex.setsData.map((s, j) => `<div class="set-line ${s.completed ? 'ok' : ''}">
                <span class="set-n">${j + 1}</span>
                <input type="number" inputmode="decimal" placeholder="${esc(prev)}" value="${esc(s.weight)}" onchange="updateSetVal(${i},${j},'weight',this.value)">
                <input type="number" inputmode="numeric" placeholder="0" value="${esc(s.reps)}" onchange="updateSetVal(${i},${j},'reps',this.value)">
                <button class="set-ok" onclick="toggleSetComplete(${i},${j})"><i class="fa-solid fa-check"></i></button>
            </div>`).join('')}
        </div>`;
    }).join('');
}

window.setRest = (i, v) => { activeExercisesState[i].restSec = Math.max(0, Math.round(parseFloat(v) * 60) || 0); queueSave(); };
window.updateSetVal = (i, j, f, v) => { activeExercisesState[i].setsData[j][f] = v; queueSave(); };
window.toggleSetComplete = (i, j) => {
    const ex = activeExercisesState[i], s = ex.setsData[j];
    s.completed = !s.completed;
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
    sessionClockInterval = setInterval(() => {
        sessionSeconds++;
        btn.querySelector('span').textContent = fmtClock(sessionSeconds);
    }, 1000);
};

// --- مؤقت الراحة العائم ---
function startFloatingTimer(seconds) {
    clearInterval(restInterval);
    restTotal = seconds;
    restRemaining = seconds;
    document.getElementById('floating-rest-timer').classList.remove('hidden');
    updateFloatingTimerUI();

    restInterval = setInterval(() => {
        restRemaining--;
        updateFloatingTimerUI();
        if (restRemaining <= 0) {
            window.stopTimer();
            playBeepSound();
            showToast("انتهى وقت الراحة! انطلق للجولة التالية 💪");
        }
    }, 1000);
}

window.adjustTimer = (delta) => {
    restRemaining = Math.max(5, restRemaining + delta);
    if (restRemaining > restTotal) restTotal = restRemaining;
    updateFloatingTimerUI();
};

window.stopTimer = () => {
    clearInterval(restInterval);
    document.getElementById('floating-rest-timer').classList.add('hidden');
};

function updateFloatingTimerUI() {
    const m = String(Math.floor(restRemaining / 60)).padStart(2, '0');
    const s = String(restRemaining % 60).padStart(2, '0');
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
        // ١. حفظ التقرير في سجل التمارين للمدرب والمتدرب
        await addDoc(collection(db, "workoutLogs"), {
            traineeId: currentUser.id,
            traineeName: currentUser.name,
            day: currentTraineeDay,
            date: new Date().toLocaleDateString('ar-EG', { weekday: 'long', month: 'short', day: 'numeric' }),
            timestamp: Date.now(),
            volume: totalVolume,
            setsDone: completedSets,
            note: note,
            details: summaryArr.join(' • ')
        });

        // ٢. تحديث الأوزان السابقة للمقارنة في المرة القادمة
        await setDoc(doc(db, "programs", currentUser.id), {
            days: currentUserProgram,
            lastWeights: updatedLastWeights
        });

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

    document.getElementById('trainee-view-workout').classList.add('hidden');
    document.getElementById('trainee-view-history').classList.add('hidden');
    document.getElementById('trainee-view-tools').classList.add('hidden');

    document.getElementById(`trainee-view-${viewName}`).classList.remove('hidden');

    if (viewName === 'history') {
        loadTraineeHistory();
    }
};

async function loadTraineeHistory() {
    const list = document.getElementById('trainee-history-list');
    list.innerHTML = '<p class="text-muted">جاري تحميل السجل...</p>';

    const q = query(collection(db, "workoutLogs"), where("traineeId", "==", currentUser.id));
    const snap = await getDocs(q);
    const logs = [];
    snap.forEach(d => logs.push(d.data()));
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
            <p class="mt-half" style="color:var(--primary); font-weight:700;">الحجم المرفوع: ${l.volume?.toLocaleString() || 0} كغ (${l.setsDone} جولات)</p>
            <p class="text-muted mt-half">${esc(l.details)}</p>
        </div>
    `).join('');
}

window.calculate1RM = () => {
    const w = parseFloat(document.getElementById('rm-weight').value);
    const r = parseFloat(document.getElementById('rm-reps').value);
    if (!w || !r || r < 1) {
        document.getElementById('rm-output').textContent = "0 كغ";
        document.getElementById('rm-percentages').innerHTML = "";
        return;
    }
    const oneRM = Math.round(w * (1 + r / 30));
    document.getElementById('rm-output').textContent = `${oneRM} كغ`;

    const pcts = [90, 80, 70];
    document.getElementById('rm-percentages').innerHTML = pcts.map(p => `
        <div class="rm-pct-card">
            <span class="text-muted">${p}٪</span><br>
            <strong>${Math.round(oneRM * (p / 100))} كغ</strong>
        </div>
    `).join('');
};

// ========================================================
// لوحة تحكم المدرب (إدارة حية عبر السحابة)
// ========================================================
async function renderCoachDashboard() {
    const usersSnap = await getDocs(collection(db, "users"));
    const trainees = [];
    usersSnap.forEach(d => { if (d.data().role === 'trainee') trainees.push(d.data()); });

    const logsSnap = await getDocs(query(collection(db, "workoutLogs"), orderBy("timestamp", "desc")));
    const logs = [];
    logsSnap.forEach(d => logs.push(d.data()));

    const reqSnap = await getDocs(collection(db, "joinRequests"));
    const requests = [];
    reqSnap.forEach(d => requests.push({ ...d.data(), rid: d.id }));

    document.getElementById('stat-total-clients').textContent = trainees.length;
    document.getElementById('stat-compliance').textContent = (() => {
        const wk = Date.now() - 7 * 864e5;
        const active = new Set(logs.filter(l => l.timestamp > wk).map(l => l.traineeId));
        return trainees.length ? Math.round(active.size / trainees.length * 100) + "٪" : "٠٪";
    })();
    document.getElementById('stat-total-logs').textContent = logs.length;
    document.getElementById('req-count-badge').textContent = requests.length;

    document.getElementById('workout-logs-list').innerHTML = logs.length === 0 
        ? '<p class="text-muted">لا توجد جلسات مسجلة بعد.</p>'
        : logs.map(log => `
            <div class="log-card">
                <div style="display:flex; justify-content:space-between;">
                    <strong><i class="fa-solid fa-user"></i> ${esc(log.traineeName)} — ${esc(log.day)}</strong>
                    <span class="text-muted">${esc(log.date)}</span>
                </div>
                <p class="mt-half">الحجم: <strong>${log.volume?.toLocaleString() || 0} كغ</strong> | ${esc(log.details)}</p>
                <p class="text-muted">ملاحظة المتدرب: <em>${esc(log.note)}</em></p>
            </div>
        `).join('');

    document.getElementById('clients-list').innerHTML = trainees.map(client => `
        <div class="card">
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <h3>${esc(client.name)}</h3>
                <span class="tag-success">${esc(client.compliance || 'نشط')}</span>
            </div>
            <p class="text-muted mt-half">رقم الاشتراك: <strong>${esc(client.id)}</strong> | الرمز: ${esc(client.pass)}</p>
            <p class="text-muted">الهدف: ${esc(client.goal)}</p>
            <button class="btn-secondary full-width mt-1" data-id="${esc(client.id)}" data-name="${esc(client.name)}" onclick="openProgramEditor(this.dataset.id, this.dataset.name)">
                <i class="fa-solid fa-pen-to-square"></i> تعديل البرنامج التدريبي
            </button>
        </div>
    `).join('');

    document.getElementById('join-requests-list').innerHTML = requests.length === 0 
        ? '<p class="text-muted">لا توجد طلبات اشتراك جديدة.</p>'
        : requests.map(req => `
            <div class="card">
                <h3>${esc(req.name)}</h3>
                <p class="text-primary">${esc(req.package)}</p>
                <p>الهاتف: ${esc(req.phone)}</p>
                <p>الهدف: ${esc(req.goal)}</p>
                <button class="btn-primary full-width mt-1" data-rid="${esc(req.rid)}" onclick="approveRequest(this.dataset.rid)">تفعيل كمشترك</button>
            </div>
        `).join('');
}

window.switchCoachTab = (tabName, btn) => {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById('coach-stats-tab').classList.add('hidden');
    document.getElementById('coach-clients-tab').classList.add('hidden');
    document.getElementById('coach-requests-tab').classList.add('hidden');
    document.getElementById(`coach-${tabName}-tab`).classList.remove('hidden');
};

window.handleAddClient = async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-client-name').value.trim();
    const id = document.getElementById('new-client-id').value.trim();
    const pass = document.getElementById('new-client-pass').value.trim();
    const goal = document.getElementById('new-client-goal').value.trim();

    const checkSnap = await getDoc(doc(db, "users", id));
    if (checkSnap.exists()) return showErr("رقم الاشتراك مستخدم مسبقاً!");

    await setDoc(doc(db, "users", id), { id, pass, name, role: "trainee", goal, compliance: "١٠٠٪" });
    await setDoc(doc(db, "programs", id), { days: { "اليوم ١: تدريب عام": [] }, lastWeights: {} });

    window.closeModal('add-client-modal');
    e.target.reset();
    renderCoachDashboard();
    showToast(`تمت إضافة المشترك ${name} بنجاح!`);
};

window.approveRequest = async (rid) => {
    try {
        const reqSnap = await getDoc(doc(db, "joinRequests", rid));
        if (!reqSnap.exists()) return;
        const { name, goal } = reqSnap.data();
        let newId;
        do { newId = String(Math.floor(102 + Math.random() * 890)); }
        while ((await getDoc(doc(db, "users", newId))).exists());
        await setDoc(doc(db, "users", newId), { id: newId, pass: "123", name, role: "trainee", goal, compliance: "جديد" });
        await setDoc(doc(db, "programs", newId), { days: { "اليوم ١: تدريب تأسيسي": [] }, lastWeights: {} });
        await deleteDoc(doc(db, "joinRequests", rid));
        renderCoachDashboard();
        showToast(`تم تفعيل حساب ${name} برقم ${newId} والرمز 123`);
    } catch (err) { showErr("تعذر التفعيل: " + err.message); }
};

window.openProgramEditor = async (clientId, clientName) => {
    selectedClientId = clientId;
    document.getElementById('program-editor').classList.remove('hidden');
    document.getElementById('editing-client-name').textContent = `الجدول التدريبي: ${clientName}`;

    const progSnap = await getDoc(doc(db, "programs", clientId));
    selectedClientProgram = progSnap.exists() ? (progSnap.data().days || { "اليوم ١": [] }) : { "اليوم ١": [] };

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
    const progSnap = await getDoc(doc(db, "programs", selectedClientId));
    const lastWeights = progSnap.exists() ? (progSnap.data().lastWeights || {}) : {};
    await setDoc(doc(db, "programs", selectedClientId), {
        days: selectedClientProgram,
        lastWeights: lastWeights
    });
}

// ========================================================
// تفاعلات الواجهة (حركة، توهج، إغلاق النوافذ)
// ========================================================
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden')); });
document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.add('hidden'); }));
window.addEventListener('scroll', () => document.getElementById('main-navbar').classList.toggle('scrolled', window.scrollY > 10), { passive: true });
document.addEventListener('pointermove', e => {
    const c = e.target.closest?.('.card, .stat-card');
    if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`);
    c.style.setProperty('--my', `${e.clientY - r.top}px`);
});
const revealObserver = new IntersectionObserver(entries => entries.forEach(en => {
    if (en.isIntersecting) { en.target.classList.add('in'); revealObserver.unobserve(en.target); }
}), { threshold: 0.12 });
document.querySelectorAll('#landing-page .card, #landing-page .section-header-center, .calc-container').forEach(el => {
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
        await addDoc(collection(db, "templates"), { name, exercises: list, createdAt: Date.now() });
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
