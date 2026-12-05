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
    document.getElementById('welcome-user').innerHTML = `<i class="fa-solid fa-user"></i> ${currentUser.name}`;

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
    clearInterval(sessionClockInterval);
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
async function initTraineeApp() {
    // بدء ساعة الجلسة الحية
    sessionSeconds = 0;
    clearInterval(sessionClockInterval);
    sessionClockInterval = setInterval(() => {
        sessionSeconds++;
        const m = String(Math.floor(sessionSeconds / 60)).padStart(2, '0');
        const s = String(sessionSeconds % 60).padStart(2, '0');
        document.getElementById('session-clock').textContent = `${m}:${s}`;
    }, 1000);

    // جلب البرنامج التدريبي والأداء السابق
    const progSnap = await getDoc(doc(db, "programs", currentUser.id));
    currentUserProgram = progSnap.exists() ? (progSnap.data().days || {}) : {};
    previousPerformance = progSnap.exists() ? (progSnap.data().lastWeights || {}) : {};

    const days = Object.keys(currentUserProgram);
    const tabsContainer = document.getElementById('trainee-day-tabs');

    if (days.length === 0) {
        tabsContainer.innerHTML = '';
        document.getElementById('workout-container').innerHTML = '<div class="card">لم يقم المدرب بتعيين جدولك التدريبي بعد.</div>';
        return;
    }

    currentTraineeDay = days[0];
    tabsContainer.innerHTML = days.map((day, idx) => `
        <button class="day-tab ${idx === 0 ? 'active' : ''}" onclick="selectTraineeDay(${idx}, this)">${esc(day)}</button>
    `).join('');

    loadDayExercisesState();
}

window.selectTraineeDay = (idx, btn) => {
    currentTraineeDay = Object.keys(currentUserProgram)[idx];
    document.querySelectorAll('#trainee-day-tabs .day-tab').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    loadDayExercisesState();
};

function loadDayExercisesState() {
    const rawExercises = currentUserProgram[currentTraineeDay] || [];
    activeExercisesState = rawExercises.map(ex => {
        const prevWeight = previousPerformance[ex.name] || "";
        const setsArr = [];
        for (let i = 0; i < ex.sets; i++) {
            setsArr.push({
                weight: prevWeight,
                reps: "",
                completed: false
            });
        }
        return { ...ex, setsData: setsArr, expanded: true };
    });

    renderProWorkoutCards();
}

function renderProWorkoutCards() {
    const container = document.getElementById('workout-container');
    
    container.innerHTML = activeExercisesState.map((ex, exIdx) => {
        const completedCount = ex.setsData.filter(s => s.completed).length;
        const isAllDone = completedCount === ex.setsData.length && ex.setsData.length > 0;
        const prevLabel = previousPerformance[ex.name] ? `${previousPerformance[ex.name]} كغ` : '—';

        const setsRowsHtml = ex.setsData.map((set, setIdx) => `
            <div class="pro-set-row ${set.completed ? 'set-completed' : ''}">
                <div class="set-num-cell">${setIdx + 1}</div>
                <div class="prev-weight-cell">${prevLabel}</div>
                <input type="number" class="set-input-box" placeholder="كغ" value="${set.weight}" 
                    onchange="updateSetVal(${exIdx}, ${setIdx}, 'weight', this.value)">
                <input type="number" class="set-input-box" placeholder="${esc(ex.reps)}" value="${set.reps}" 
                    onchange="updateSetVal(${exIdx}, ${setIdx}, 'reps', this.value)">
                <button class="set-check-btn" onclick="toggleSetComplete(${exIdx}, ${setIdx})">
                    <i class="fa-solid fa-check"></i>
                </button>
            </div>
        `).join('');

        return `
            <div class="pro-exercise-card ${isAllDone ? 'all-done' : ''}">
                <div class="pro-ex-header" onclick="toggleExerciseExpand(${exIdx})">
                    <div class="pro-ex-title-group">
                        <div class="ex-number-badge">${exIdx + 1}</div>
                        <div>
                            <div class="pro-ex-title">${esc(ex.name)}</div>
                            <div class="pro-ex-sub">
                                <span><i class="fa-solid fa-layer-group"></i> ${completedCount}/${ex.setsData.length} جولات</span>
                                <span><i class="fa-solid fa-repeat"></i> ${esc(ex.reps)}</span>
                                <span><i class="fa-regular fa-clock"></i> ${ex.restSec || 90} ث</span>
                            </div>
                        </div>
                    </div>
                    <i class="fa-solid fa-chevron-${ex.expanded ? 'up' : 'down'} text-muted"></i>
                </div>

                <div class="pro-ex-body ${ex.expanded ? '' : 'hidden'}">
                    ${ex.notes ? `<div class="coach-tip-banner"><i class="fa-solid fa-lightbulb"></i> ${esc(ex.notes)}</div>` : ''}
                    
                    <div class="sets-table-header">
                        <span>جولة</span>
                        <span>السابق</span>
                        <span>الوزن (كغ)</span>
                        <span>التكرار</span>
                        <span>تم</span>
                    </div>

                    ${setsRowsHtml}

                    <div class="set-actions-bar">
                        <button class="btn-ghost" onclick="addExtraSet(${exIdx})"><i class="fa-solid fa-plus"></i> إضافة جولة</button>
                        <button class="btn-ghost" style="color:var(--text-muted)" onclick="removeLastSet(${exIdx})"><i class="fa-solid fa-minus"></i> حذف جولة</button>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    recalculateSessionMetrics();
}

window.toggleExerciseExpand = (exIdx) => {
    activeExercisesState[exIdx].expanded = !activeExercisesState[exIdx].expanded;
    renderProWorkoutCards();
};

window.updateSetVal = (exIdx, setIdx, field, value) => {
    activeExercisesState[exIdx].setsData[setIdx][field] = value;
    recalculateSessionMetrics();
};

window.toggleSetComplete = (exIdx, setIdx) => {
    const setObj = activeExercisesState[exIdx].setsData[setIdx];
    setObj.completed = !setObj.completed;

    // تشغيل مؤقت الراحة التلقائي عند إتمام الجولة
    if (setObj.completed) {
        const restDuration = parseInt(activeExercisesState[exIdx].restSec) || 90;
        startFloatingTimer(restDuration);
    }

    renderProWorkoutCards();
};

window.addExtraSet = (exIdx) => {
    const lastSet = activeExercisesState[exIdx].setsData.slice(-1)[0];
    activeExercisesState[exIdx].setsData.push({
        weight: lastSet ? lastSet.weight : "",
        reps: "",
        completed: false
    });
    renderProWorkoutCards();
};

window.removeLastSet = (exIdx) => {
    if (activeExercisesState[exIdx].setsData.length > 1) {
        activeExercisesState[exIdx].setsData.pop();
        renderProWorkoutCards();
    }
};

function recalculateSessionMetrics() {
    let totalSets = 0;
    let completedSets = 0;
    let totalVolume = 0;

    activeExercisesState.forEach(ex => {
        ex.setsData.forEach(s => {
            totalSets++;
            if (s.completed) {
                completedSets++;
                const w = parseFloat(s.weight) || 0;
                const r = parseFloat(s.reps) || 10; // افتراضي في حال لم يدخل التكرار
                totalVolume += (w * r);
            }
        });
    });

    document.getElementById('session-volume').textContent = `${totalVolume.toLocaleString()} كغ`;
    document.getElementById('session-sets-count').textContent = `${completedSets} / ${totalSets}`;
    
    const pct = totalSets > 0 ? Math.round((completedSets / totalSets) * 100) : 0;
    document.getElementById('workout-progress-fill').style.width = `${pct}%`;
}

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
        ? '<p class="text-muted">لا توجد تمارين في هذا اليوم بعد.</p>'
        : exercises.map((ex, idx) => `
            <div class="editor-ex-item">
                <div>
                    <strong>${esc(ex.name)}</strong>
                    <span class="text-muted"> (${ex.sets} جولات × ${ex.reps} | راحة: ${ex.restSec || 90} ث)</span>
                </div>
                <button class="btn-danger btn-sm" onclick="removeExercise(${idx})"><i class="fa-solid fa-trash"></i></button>
            </div>
        `).join('');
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
