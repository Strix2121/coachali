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
        await addDoc(collection(db, "joinRequests"), { name, phone, package: pkg, goal, gender: document.getElementById('req-gender').value, createdAt: Date.now() });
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
        updateDaySummary();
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
    updateDaySummary();
}

window.setRest = (i, v) => { activeExercisesState[i].restSec = Math.max(0, Math.round(parseFloat(v) * 60) || 0); queueSave(); };
window.updateSetVal = (i, j, f, v) => { activeExercisesState[i].setsData[j][f] = v; queueSave(); updateDaySummary(); };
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

    document.querySelectorAll('[id^="trainee-view-"]').forEach(v => v.classList.add('hidden'));

    document.getElementById(`trainee-view-${viewName}`).classList.remove('hidden');

    if (viewName === 'history') loadTraineeHistory();
    if (viewName === 'nutrition') loadNutrition();
    if (viewName === 'stats') loadTraineeStats();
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
    const nut = [];
    try { const ns = await getDocs(collection(db, "nutrition")); ns.forEach(d => nut.push(d.data())); } catch (e) {}
    coachData = { trainees, logs, nut, requests };

    document.getElementById('stat-total-clients').textContent = trainees.length;
    document.getElementById('stat-compliance').textContent = (() => {
        const wk = Date.now() - 7 * 864e5;
        const active = new Set(logs.filter(l => l.timestamp > wk).map(l => l.traineeId));
        return trainees.length ? Math.round(active.size / trainees.length * 100) + "٪" : "٠٪";
    })();
    document.getElementById('stat-total-logs').textContent = logs.length;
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
};

window.handleAddClient = async (e) => {
    e.preventDefault();
    const name = document.getElementById('new-client-name').value.trim();
    const id = document.getElementById('new-client-id').value.trim();
    const pass = document.getElementById('new-client-pass').value.trim();
    const goal = document.getElementById('new-client-goal').value.trim();

    const checkSnap = await getDoc(doc(db, "users", id));
    if (checkSnap.exists()) return showErr("رقم الاشتراك مستخدم مسبقاً!");

    await setDoc(doc(db, "users", id), { id, pass, name, role: "trainee", goal, gender: document.getElementById('new-client-gender').value, compliance: "١٠٠٪" });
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
        const { name, goal, gender } = reqSnap.data();
        let newId;
        do { newId = String(Math.floor(102 + Math.random() * 890)); }
        while ((await getDoc(doc(db, "users", newId))).exists());
        await setDoc(doc(db, "users", newId), { id: newId, pass: "123", name, role: "trainee", goal, gender: gender || "", compliance: "جديد" });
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

// ---- ملخص اليوم التدريبي ----
function updateDaySummary() {
    const el = document.getElementById('day-summary');
    const ex = activeExercisesState;
    if (!ex.length) { el.innerHTML = ''; return; }
    let total = 0, done = 0, vol = 0;
    ex.forEach(e => e.setsData.forEach(s => { total++; if (s.completed) { done++; vol += num(s.weight) * (num(s.reps) || 10); } }));
    const mins = Math.round(ex.reduce((a, e) => a + e.setsData.length * (45 + (e.restSec || 90)), 0) / 60);
    const pct = total ? Math.round(done / total * 100) : 0;
    el.innerHTML = `<div class="ds-top"><strong>${done}/${total} جولة</strong><span>${pct}٪</span></div>
        <div class="mbar-bg"><i class="m-t" style="width:${pct}%"></i></div>
        <div class="ds-chips"><span><i class="fa-solid fa-weight-hanging"></i> ${Math.round(vol).toLocaleString()} كغ</span><span><i class="fa-regular fa-clock"></i> ~${mins} د</span><span><i class="fa-solid fa-dumbbell"></i> ${ex.length} تمارين</span></div>`;
}

// ---- السعرات ----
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
        await setDoc(nutRef(currentUser.id, dayKey()), { traineeId: currentUser.id, date: dayKey(), meals, kcal: Math.round(s.kcal), p: Math.round(s.p), c: Math.round(s.c), f: Math.round(s.f), updatedAt: Date.now() });
    } catch (e) { showErr("تعذر الحفظ: " + e.message); }
}
window.addMeal = async (e) => {
    e.preventDefault();
    const g = (id) => document.getElementById(id).value;
    meals.push({ name: g('meal-name').trim(), kcal: num(g('meal-kcal')), p: num(g('meal-p')), c: num(g('meal-c')), f: num(g('meal-f')) });
    e.target.reset(); renderNutrition(); await saveMeals();
};
window.quickMeal = async (i) => {
    const q = QUICK[i];
    meals.push({ name: q[0], kcal: q[1], p: q[2], c: q[3], f: q[4] });
    renderNutrition(); await saveMeals(); showToast(`أُضيف: ${q[0]}`);
};
window.removeMeal = async (i) => { meals.splice(i, 1); renderNutrition(); await saveMeals(); };

// ---- إحصائيات المتدرب ----
function barsHtml(vals, labels, goal) {
    const max = Math.max(...vals, goal || 0, 1);
    return `<div class="bars">${vals.map((v, i) => `<div class="bar-col"><div class="bar-val">${v ? Math.round(v).toLocaleString() : ''}</div><div class="bar-wrap"><div class="bar ${goal && v > goal ? 'over' : ''}" style="height:${Math.max(3, v / max * 100)}%"></div></div><span>${labels[i]}</span></div>`).join('')}</div>`;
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
    box.innerHTML = `<div class="tiles">${tile(l7.length, 'جلسات هذا الأسبوع')}${tile(l7.reduce((a, l) => a + (l.volume || 0), 0).toLocaleString(), 'حجم الأسبوع (كغ)')}${tile(logs.length, 'إجمالي الجلسات')}${tile(Math.round(best).toLocaleString(), 'أفضل جلسة (كغ)')}</div>
        <div class="card"><h3>حجم آخر الجلسات (كغ)</h3>${last8.length ? barsHtml(last8.map(l => l.volume || 0), last8.map(l => new Date(l.timestamp).toLocaleDateString('ar', { day: 'numeric', month: 'numeric' }))) : '<p class="text-muted mt-half">لا توجد جلسات بعد.</p>'}</div>
        <div class="card mt-1"><h3>السعرات آخر ٧ أيام</h3><p class="text-muted">الهدف ${t.kcal} · المتوسط ${avg || '—'} <span class="text-muted">(الأحمر = فوق الهدف)</span></p>${barsHtml(kc, days.map(d => d.toLocaleDateString('ar', { weekday: 'short' })), t.kcal)}</div>
        <div class="card mt-1"><h3>أفضل أوزانك المسجلة</h3>${top.length ? top.map(([n, w]) => `<div class="meal-row"><strong>${esc(n)}</strong><span class="tag-success">${w} كغ</span></div>`).join('') : '<p class="text-muted mt-half">ستظهر بعد إنهاء أول جلسة.</p>'}</div>`;
}

// ---- المدرب: تقدم المشتركين + أهداف التغذية + إحصائيات البرنامج ----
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
            <div class="prog-grid"><div><strong>${vol7.toLocaleString()}</strong><span>حجم الأسبوع (كغ)</span></div><div><strong>${avg || '—'}</strong><span>متوسط السعرات / ${t.kcal}</span></div><div><strong>${ls.length}</strong><span>إجمالي الجلسات</span></div></div>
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
        return `<div class="roster-row">
            <div class="avatar ${gc}">${esc(String(u.name || '?').trim().charAt(0))}</div>
            <div class="rr-main"><strong>${esc(u.name)}</strong><span class="text-muted">#${esc(u.id)} · ${esc(u.goal)}</span></div>
            <span class="gbadge ${gc}"><i class="fa-solid ${gi}"></i> ${gl}</span>
            <span class="stchip ${sc}">${sl}</span>
            <div class="rr-stat"><strong>${st.s7}<small>/${st.total}</small></strong><span>جلسات أسبوع / كلي</span></div>
            <div class="rr-stat"><strong>${st.avg || '—'}</strong><span>سعرات / ${t.kcal}</span></div>
            <div class="rr-stat"><strong>${ago(st.last)}</strong><span>آخر نشاط</span></div>
            <div class="rr-actions" data-id="${esc(u.id)}" data-name="${esc(u.name)}">
                <button class="btn-primary btn-sm" onclick="openProgramEditor(this.parentNode.dataset.id, this.parentNode.dataset.name)"><i class="fa-solid fa-pen-to-square"></i> البرنامج</button>
                <button class="btn-secondary btn-sm" title="تبديل الجنس" onclick="cycleGender(this.parentNode.dataset.id)"><i class="fa-solid fa-venus-mars"></i></button>
                <button class="btn-secondary btn-sm" title="نسخ بيانات الدخول" onclick="copyLogin(this.parentNode.dataset.id)"><i class="fa-regular fa-copy"></i></button>
                <button class="btn-secondary btn-sm" title="تغيير كلمة المرور" onclick="resetPass(this.parentNode.dataset.id)"><i class="fa-solid fa-key"></i></button>
                <button class="btn-danger btn-sm" title="حذف المشترك" onclick="deleteTrainee(this.parentNode.dataset.id)"><i class="fa-solid fa-trash"></i></button>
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
    try { await navigator.clipboard.writeText(`رقم الاشتراك: ${u.id}\nكلمة المرور: ${u.pass}`); showToast(`تم نسخ بيانات دخول ${u.name}`); }
    catch (e) { showErr("تعذر النسخ"); }
};
window.resetPass = async (id) => {
    const u = findT(id); if (!u) return;
    const p = (window.prompt(`كلمة المرور الجديدة لـ ${u.name}:`, '') || '').trim();
    if (!p) return;
    try { await setDoc(doc(db, "users", id), { pass: p }, { merge: true }); u.pass = p; showToast("تم تغيير كلمة المرور"); }
    catch (e) { showErr("تعذر التغيير: " + e.message); }
};
window.deleteTrainee = async (id) => {
    const u = findT(id); if (!u) return;
    if (!confirm(`حذف المشترك «${u.name}» وبرنامجه نهائياً؟ (تبقى تقارير جلساته)`)) return;
    try { await deleteDoc(doc(db, "users", id)); await deleteDoc(doc(db, "programs", id)); await renderCoachDashboard(); showToast("تم حذف المشترك"); }
    catch (e) { showErr("تعذر الحذف: " + e.message); }
};

// ---- تقارير الجلسات مع فلتر المتدرب ----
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
                <p class="mt-half">الحجم: <strong>${log.volume?.toLocaleString() || 0} كغ</strong> | ${esc(log.details)}</p>
                ${log.note ? `<p class="text-muted">ملاحظة المتدرب: <em>${esc(log.note)}</em></p>` : ''}
            </div>`).join('');
};


// ========================================================
// إعدادات المدرب: الهوية، كلمة المرور، تنبيه الخاملين، أهداف افتراضية
// ========================================================
let SETTINGS = { siteName: 'كوتش برو', logoIcon: 'fa-bolt', coachName: '', idleDays: 7, defaults: {} };
const LOGO_ICONS = ['fa-bolt', 'fa-dumbbell', 'fa-heart-pulse', 'fa-fire', 'fa-trophy', 'fa-medal', 'fa-person-running', 'fa-crown'];

function applySettings() {
    const st = SETTINGS;
    document.title = `${st.siteName} | منصة التدريب الشخصي والمتابعة الذكية`;
    document.querySelectorAll('.logo').forEach(l => l.innerHTML = `<i class="fa-solid ${esc(st.logoIcon)}"></i> <span>${esc(st.siteName)}</span>`);
    document.querySelectorAll('.site-name').forEach(e => e.textContent = st.siteName);
    const tc = document.getElementById('t-coach');
    if (tc) tc.textContent = st.coachName ? `مدربك: ${st.coachName}` : '';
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
        `<button class="logo-opt ${ic === SETTINGS.logoIcon ? 'active' : ''}" onclick="pickLogo('${ic}')"><i class="fa-solid ${ic}"></i></button>`).join('');
}
window.pickLogo = (ic) => { SETTINGS.logoIcon = ic; renderLogoPicker(); applySettings(); };
function fillSettingsForm() {
    document.getElementById('set-site').value = SETTINGS.siteName;
    document.getElementById('set-coach').value = SETTINGS.coachName || '';
    document.getElementById('set-idle').value = String(SETTINGS.idleDays || 7);
    ['kcal', 'p', 'c', 'f'].forEach(k => document.getElementById('df-' + k).value = SETTINGS.defaults?.[k] ?? '');
    document.getElementById('pw-warning').classList.toggle('hidden', currentUser.pass !== '123');
    renderLogoPicker();
}
window.saveSettings = async () => {
    const g = (id) => document.getElementById(id).value;
    const defaults = {};
    ['kcal', 'p', 'c', 'f'].forEach(k => { const v = parseInt(g('df-' + k)); if (v > 0) defaults[k] = v; });
    const next = { siteName: g('set-site').trim() || 'كوتش برو', coachName: g('set-coach').trim(), logoIcon: SETTINGS.logoIcon, idleDays: parseInt(g('set-idle')) || 7, defaults };
    try {
        await setDoc(doc(db, "settings", "site"), next);
        SETTINGS = next; applySettings(); renderRoster(); renderIdleAlert();
        showToast("تم حفظ الإعدادات");
    } catch (e) { showErr("تعذر الحفظ: " + e.message); }
};
window.changeCoachPass = async () => {
    const g = (id) => document.getElementById(id).value;
    if (g('pw-cur') !== currentUser.pass) return showErr("كلمة المرور الحالية غير صحيحة");
    if (g('pw-new').length < 4) return showErr("كلمة المرور الجديدة قصيرة (٤ أحرف على الأقل)");
    if (g('pw-new') !== g('pw-conf')) return showErr("تأكيد كلمة المرور غير مطابق");
    try {
        await setDoc(doc(db, "users", currentUser.id), { pass: g('pw-new') }, { merge: true });
        currentUser.pass = g('pw-new');
        ['pw-cur', 'pw-new', 'pw-conf'].forEach(i => document.getElementById(i).value = '');
        document.getElementById('pw-warning').classList.add('hidden');
        showToast("تم تغيير كلمة المرور");
    } catch (e) { showErr("تعذر التغيير: " + e.message); }
};

// ---- تنبيه الخاملين ----
function renderIdleAlert() {
    const el = document.getElementById('idle-alert'), d = SETTINGS.idleDays || 7;
    const idle = coachData.trainees.map(u => ({ u, st: traineeStats(u) })).filter(r => statusOf(r.st) === 'idle');
    el.innerHTML = idle.length ? `<div class="idle-alert"><div class="ia-head"><i class="fa-solid fa-bell"></i><strong>${idle.length} مشتركين لم يتمرنوا منذ أكثر من ${d} أيام</strong></div>
        ${idle.map(({ u, st }) => `<div class="ia-row"><span><strong>${esc(u.name)}</strong> · آخر نشاط: ${ago(st.last)}</span><button class="btn-secondary btn-sm" data-id="${esc(u.id)}" onclick="copyReminder(this.dataset.id)"><i class="fa-regular fa-copy"></i> نسخ رسالة تذكير</button></div>`).join('')}</div>` : '';
}
window.copyReminder = async (id) => {
    const u = findT(id); if (!u) return;
    const msg = `مرحباً ${u.name} 👋\nلاحظت أنك لم تسجّل تمرينك منذ فترة، كيف الأمور؟ جاهز نرجع على البرنامج؟ 💪${SETTINGS.coachName ? '\n— ' + SETTINGS.coachName : ''}`;
    try { await navigator.clipboard.writeText(msg); showToast("تم نسخ رسالة التذكير"); } catch (e) { showErr("تعذر النسخ"); }
};

if (FIREBASE_READY) loadSettings();
