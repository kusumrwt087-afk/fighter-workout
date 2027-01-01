/**
 * Fighter Workout System v2.0 - Main Application
 * Vanilla ES6 Modules, no dependencies, offline-capable PWA
 */

// ========================================
// STATE MANAGEMENT
// ========================================
const State = {
    program: null,
    currentDayIndex: 0,
    currentWeek: 1,
    startDate: null, // User-set start date (ISO string)

    // Progress tracking
    completedExercises: new Set(), // "week_day_exerciseId"
    completedDays: new Set(),      // "week_day"
    exerciseLogs: new Map(),       // "week_day_exerciseId" -> [{reps, weight, rpe, timestamp, setNum}]
    sessionHistory: [],            // [{week, day, date, duration, exercises: [...]}]

    // Workout mode state
    workoutMode: {
        active: false,
        exerciseQueue: [], // Flattened list of {exercise, sectionId, dayIndex, week}
        currentIndex: 0,
        currentSet: 1,
        targetSets: 0,
        restTimer: null,
        wakeLock: null
    },

    // Timer state (timestamp-based, no double-speed bug)
    timer: {
        interval: null,
        startTime: 0,
        targetDuration: 0,
        remaining: 0,
        isRunning: false,
        type: 'rest', // 'rest' | 'rounds' | 'emom' | 'intervals'
        config: {},
        roundState: { current: 0, total: 0, phase: 'work' }, // 'work' | 'rest'
        onTick: null,
        onPhaseChange: null,
        onComplete: null
    },

    // Settings
    settings: {
        reducedMotion: false,
        soundEnabled: true,
        vibrationEnabled: true,
        wakeLockEnabled: true,
        startDate: null, // ISO date string
        theme: 'dark'
    },

    // UI State
    currentView: 'today', // 'today' | 'calendar' | 'workout' | 'history' | 'settings'
    lastViewBeforeWorkout: 'today'
};

// ========================================
// DOM CACHING (populated in init)
// ========================================
const DOM = {};

// ========================================
// UTILITY FUNCTIONS
// ========================================
const $ = (selector, context = document) => context.querySelector(selector);
const $$ = (selector, context = document) => [...context.querySelectorAll(selector)];

function formatTime(seconds) {
    const mins = Math.floor(Math.max(0, seconds) / 60).toString().padStart(2, '0');
    const secs = (Math.max(0, seconds) % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
}

function formatTimeLong(seconds) {
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = seconds % 60;
    if (hrs > 0) return `${hrs}h ${mins}m ${secs}s`;
    return `${mins}m ${secs}s`;
}

function formatDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatDateFull(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
}

function getISODate(date) {
    const d = new Date(date);
    d.setHours(0,0,0,0);
    return d.toISOString().split('T')[0];
}

function addDays(dateStr, days) {
    const date = new Date(dateStr + 'T00:00:00');
    date.setDate(date.getDate() + days);
    return getISODate(date);
}

function daysBetween(startStr, endStr) {
    const start = new Date(startStr + 'T00:00:00');
    const end = new Date(endStr + 'T00:00:00');
    return Math.floor((end - start) / (1000 * 60 * 60 * 24));
}

function generateId(prefix = 'id') {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

function saveToStorage(key, data) {
    try {
        localStorage.setItem(`fighter_${key}`, JSON.stringify(data));
    } catch (e) {
        console.warn('Storage save failed:', e);
    }
}

function loadFromStorage(key, defaultValue = null) {
    try {
        const item = localStorage.getItem(`fighter_${key}`);
        return item ? JSON.parse(item) : defaultValue;
    } catch (e) {
        console.warn('Storage load failed:', e);
        return defaultValue;
    }
}

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function playSound(frequency = 880, duration = 0.5, type = 'sine') {
    if (!State.settings.soundEnabled) return;
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain); gain.connect(ctx.destination);
        osc.frequency.value = frequency; osc.type = type;
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + duration);
        osc.start(ctx.currentTime); osc.stop(ctx.currentTime + duration);
    } catch (e) { /* silent */ }
}

function vibrate(pattern) {
    if (!State.settings.vibrationEnabled || !navigator.vibrate) return;
    navigator.vibrate(pattern);
}

async function requestWakeLock() {
    if (!State.settings.wakeLockEnabled || !('wakeLock' in navigator)) return null;
    try {
        const wakeLock = await navigator.wakeLock.request('screen');
        const indicator = $('#wakeLockIndicator');
        if (indicator) indicator.hidden = false;
        wakeLock.addEventListener('release', () => {
            const ind = $('#wakeLockIndicator');
            if (ind) ind.hidden = true;
        });
        return wakeLock;
    } catch (e) {
        console.warn('Wake lock failed:', e);
        return null;
    }
}

function releaseWakeLock(wakeLock) {
    if (wakeLock) {
        wakeLock.release().catch(() => {});
        const indicator = $('#wakeLockIndicator');
        if (indicator) indicator.hidden = true;
    }
}

// ========================================
// DATE / WEEK CALCULATIONS
// ========================================
function getProgramStartDate() {
    return State.settings.startDate || State.program?.schedule?.[0]?.date || '2027-01-01';
}

function getCurrentWeekAndDay() {
    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const diffDays = daysBetween(startDate, today);

    if (diffDays < 0) return { week: 1, dayIndex: 0, isFuture: true };

    const scheduleLen = State.program.schedule.length; // 7
    const totalDays = diffDays;
    const week = Math.floor(totalDays / scheduleLen) + 1;
    const dayIndex = totalDays % scheduleLen;

    return { week, dayIndex, isFuture: false };
}

function getDayKey(week, dayIndex) {
    return `w${week}_d${dayIndex}`;
}

function getExerciseKey(week, dayIndex, exerciseId) {
    return `w${week}_d${dayIndex}_${exerciseId}`;
}

function getDayDate(week, dayIndex) {
    const startDate = getProgramStartDate();
    const dayOffset = (week - 1) * 7 + dayIndex;
    return addDays(startDate, dayOffset);
}

function isDayCompleted(week, dayIndex) {
    return State.completedDays.has(getDayKey(week, dayIndex));
}

function isExerciseCompleted(week, dayIndex, exerciseId) {
    return State.completedExercises.has(getExerciseKey(week, dayIndex, exerciseId));
}

// ========================================
// TIMER LOGIC (Timestamp-based, no double-speed)
// ========================================
function startTimer(config) {
    const { duration, type, config: timerConfig, onTick, onPhaseChange, onComplete } = config;

    // Clear any existing timer
    stopTimer();

    State.timer = {
        interval: null,
        startTime: Date.now(),
        targetDuration: duration * 1000,
        remaining: duration,
        isRunning: true,
        type,
        config: timerConfig,
        roundState: { current: 0, total: timerConfig.rounds || 1, phase: 'work' },
        onTick,
        onPhaseChange,
        onComplete
    };

    updateTimerDisplay();
    State.timer.interval = setInterval(timerTick, 50); // 50ms for smooth progress bar

    // Request wake lock for timer visibility
    if (State.settings.wakeLockEnabled) {
        State.workoutMode.wakeLock = requestWakeLock();
    }
}

function timerTick() {
    if (!State.timer.isRunning) return;

    const elapsed = Date.now() - State.timer.startTime;
    let remaining = Math.max(0, Math.ceil((State.timer.targetDuration - elapsed) / 1000));

    // Handle round-based timers (rounds, emom, intervals)
    if (State.timer.type !== 'rest') {
        const { roundState, config } = State.timer;
        const totalWorkMs = config.workSeconds * 1000;
        const totalRestMs = config.restSeconds * 1000;
        const cycleMs = totalWorkMs + totalRestMs;
        const cycleElapsed = elapsed % cycleMs;
        const cycleIndex = Math.floor(elapsed / cycleMs);

        if (cycleIndex >= config.rounds) {
            // All rounds complete
            stopTimer();
            State.timer.remaining = 0;
            updateTimerDisplay();
            if (State.timer.onComplete) State.timer.onComplete();
            playSound(880, 0.5);
            vibrate([200, 100, 200]);
            return;
        }

        if (cycleElapsed < totalWorkMs) {
            // Work phase
            remaining = Math.ceil((totalWorkMs - cycleElapsed) / 1000);
            if (roundState.phase !== 'work') {
                roundState.phase = 'work';
                roundState.current = cycleIndex + 1;
                if (State.timer.onPhaseChange) State.timer.onPhaseChange('work', roundState.current, config.rounds);
                playSound(660, 0.2);
                vibrate([50]);
            }
        } else {
            // Rest phase
            remaining = Math.ceil((cycleMs - cycleElapsed) / 1000);
            if (roundState.phase !== 'rest') {
                roundState.phase = 'rest';
                if (State.timer.onPhaseChange) State.timer.onPhaseChange('rest', roundState.current, config.rounds);
                playSound(440, 0.2);
                vibrate([100, 50, 100]);
            }
        }
        State.timer.remaining = remaining;
    } else {
        // Simple rest timer
        State.timer.remaining = remaining;
        if (remaining <= 0) {
            stopTimer();
            if (State.timer.onComplete) State.timer.onComplete();
            playSound(880, 0.5);
            vibrate([200, 100, 200]);
            return;
        }
    }

    updateTimerDisplay();
    if (State.timer.onTick) State.timer.onTick(State.timer.remaining, State.timer.roundState);
}

function pauseTimer() {
    if (!State.timer.isRunning) return;
    State.timer.isRunning = false;
    if (State.timer.interval) {
        clearInterval(State.timer.interval);
        State.timer.interval = null;
    }
    // Adjust startTime so resume works correctly
    State.timer.startTime = Date.now() - (State.timer.targetDuration - State.timer.remaining * 1000);
}

function resumeTimer() {
    if (State.timer.isRunning) return;
    State.timer.isRunning = true;
    State.timer.startTime = Date.now() - (State.timer.targetDuration - State.timer.remaining * 1000);
    State.timer.interval = setInterval(timerTick, 50);
}

function resetTimer() {
    stopTimer();
    State.timer.remaining = Math.ceil(State.timer.targetDuration / 1000);
    updateTimerDisplay();
}

function stopTimer() {
    if (State.timer.interval) {
        clearInterval(State.timer.interval);
        State.timer.interval = null;
    }
    State.timer.isRunning = false;
    releaseWakeLock(State.workoutMode.wakeLock);
    State.workoutMode.wakeLock = null;
}

function updateTimerDisplay() {
    const display = $('#timerDisplay');
    const progressFill = $('#timerProgressFill');
    const progressBar = $('#timerProgressBar');
    const badge = $('#timerTypeBadge');
    const roundInfo = $('#timerRoundInfo');

    if (display) display.textContent = formatTime(State.timer.remaining);

    if (progressFill && progressBar) {
        const total = State.timer.targetDuration / 1000;
        const pct = total > 0 ? (1 - State.timer.remaining / total) * 100 : 0;
        progressFill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
        progressBar.setAttribute('aria-valuenow', Math.round(pct));
    }

    if (badge) {
        const labels = { rest: 'Rest', rounds: 'Round', emom: 'EMOM', intervals: 'Interval' };
        badge.textContent = labels[State.timer.type] || 'Timer';
        badge.hidden = State.timer.type === 'rest';
    }

    if (roundInfo && State.timer.type !== 'rest') {
        const { roundState, config } = State.timer;
        const phaseLabel = roundState.phase === 'work' ? 'WORK' : 'REST';
        roundInfo.innerHTML = `<strong>Round ${roundState.current} / ${config.rounds}</strong> — ${phaseLabel}`;
        roundInfo.hidden = false;
    } else if (roundInfo) {
        roundInfo.hidden = true;
    }
}

// ========================================
// RENDER: DAY TABS (Top Nav)
// ========================================
function renderDayTabs() {
    const nav = $('#dayNav');
    if (!nav || !State.program) return;

    const { week, dayIndex: todayDayIndex } = getCurrentWeekAndDay();
    State.currentWeek = week;
    State.currentDayIndex = todayDayIndex;

    nav.innerHTML = '';
    State.program.schedule.forEach((day, index) => {
        const isActive = index === State.currentDayIndex && week === State.currentWeek;
        const isCompleted = isDayCompleted(week, index);
        const isToday = index === todayDayIndex && week === State.currentWeek;

        const tab = document.createElement('button');
        tab.className = `day-tab ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''} ${isToday ? 'today' : ''}`;
        tab.dataset.dayIndex = index;
        tab.dataset.week = week;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', isActive);
        tab.setAttribute('aria-label', `Week ${week}, Day ${day.day}: ${day.focus}`);
        tab.innerHTML = `
            <span class="day-tab-number">Day ${day.day}</span>
            <span class="day-tab-label">${day.focus.split(' ')[0]}</span>
            ${isCompleted ? '<span class="day-tab-check" aria-hidden="true">✓</span>' : ''}
        `;
        tab.addEventListener('click', () => switchDay(index, week));
        nav.appendChild(tab);
    });

    const activeTab = nav.querySelector('.day-tab.active');
    if (activeTab) activeTab.scrollIntoView({ behavior: 'smooth', inline: 'center' });
}

function updateDayTabs() {
    const { week, dayIndex: todayDayIndex } = getCurrentWeekAndDay();
    $$('.day-tab').forEach(tab => {
        const dayIdx = parseInt(tab.dataset.dayIndex, 10);
        const tabWeek = parseInt(tab.dataset.week, 10) || week;
        const isActive = dayIdx === State.currentDayIndex && tabWeek === State.currentWeek;
        const isCompleted = isDayCompleted(tabWeek, dayIdx);
        const isToday = dayIdx === todayDayIndex && tabWeek === week;

        tab.classList.toggle('active', isActive);
        tab.classList.toggle('completed', isCompleted);
        tab.classList.toggle('today', isToday);
        tab.setAttribute('aria-selected', isActive);
        const check = tab.querySelector('.day-tab-check');
        if (check) check.style.display = isCompleted ? 'block' : 'none';
    });
}

// ========================================
// RENDER: PROGRESS RING
// ========================================
function updateProgressRing() {
    const scheduleLen = State.program?.schedule?.length || 7;
    const completed = Array.from(State.completedDays).filter(k => k.startsWith(`w${State.currentWeek}_`)).length;
    const percent = completed / scheduleLen;
    const offset = State.progressCircumference * (1 - percent);

    const circle = $('#progressCircle');
    const text = $('#progressText');
    if (circle) circle.style.strokeDashoffset = offset;
    if (text) text.textContent = `${completed}/${scheduleLen}`;
}

// Initialize progress ring circumference
(function() {
    const r = 24;
    State.progressCircumference = 2 * Math.PI * r;
})();

// ========================================
// RENDER: DATE DISPLAY
// ========================================
function updateCurrentDateDisplay() {
    const display = $('#currentDate');
    if (!display || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (day) {
        const dateStr = getDayDate(State.currentWeek, State.currentDayIndex);
        display.textContent = `Week ${State.currentWeek} • ${formatDate(dateStr)}`;
    }
}

// ========================================
// RENDER: MAIN CONTENT (by view)
// ========================================
function renderMainContent() {
    switch (State.currentView) {
        case 'today': renderTodayView(); break;
        case 'calendar': renderCalendarView(); break;
        case 'workout': renderWorkoutMode(); break;
        case 'history': renderHistoryView(); break;
        case 'settings': renderSettingsView(); break;
    }
}

function switchView(view) {
    State.currentView = view;
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === view);
        btn.setAttribute('aria-selected', btn.dataset.view === view);
    });
    $$('.day-tab').forEach(tab => tab.classList.remove('active'));
    renderMainContent();
    updateDayTabs();
    closeAllModals();
}

function switchDay(dayIndex, week = State.currentWeek) {
    if (dayIndex < 0 || dayIndex >= State.program.schedule.length) return;
    State.currentDayIndex = dayIndex;
    State.currentWeek = week;
    State.currentView = 'today';
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'today');
        btn.setAttribute('aria-selected', btn.dataset.view === 'today');
    });
    updateDayTabs();
    updateCurrentDateDisplay();
    renderMainContent();
    closeAllModals();
}

// ========================================
// TODAY VIEW (List of exercises)
// ========================================
function renderTodayView() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (!day) { main.innerHTML = '<div class="empty-state"><p>No workout data</p></div>'; return; }

    const dayKey = getDayKey(State.currentWeek, State.currentDayIndex);
    const dayCompleted = State.completedDays.has(dayKey);
    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const completedExercises = day.sections.flatMap(s => s.exercises)
        .filter(ex => isExerciseCompleted(State.currentWeek, State.currentDayIndex, ex.id)).length;

    // Rest day handling
    if (day.isRestDay) {
        main.innerHTML = `
            <header class="day-header">
                <div class="day-title-group">
                    <span class="day-badge">Week ${State.currentWeek} • Day ${day.day}</span>
                    <h2 class="day-title">${day.focus}</h2>
                    <p class="day-focus">Recovery day — no training scheduled</p>
                </div>
            </header>
            <div class="section">
                <div class="exercise-card" style="background: linear-gradient(135deg, rgba(34,197,94,0.1) 0%, var(--bg-card) 100%); border-color: var(--accent-success);">
                    <div class="exercise-card-header" style="cursor: default; padding: var(--space-xl); text-align: center;">
                        <div class="exercise-main" style="justify-content: center;">
                            <span class="exercise-info" style="text-align: center;">
                                <h4 class="exercise-name" style="font-size: 1.5rem; margin-bottom: var(--space-md);">🛌 Full Rest Day</h4>
                                <p style="color: var(--fg-secondary); max-width: 400px; margin: 0 auto;">Your body builds strength while you rest. Prioritize sleep (8-9 hrs), hydration (3L+), and protein (1.6-2g/kg). Light walking is fine if you feel good.</p>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
            ${!dayCompleted ? `<button class="btn btn-success btn-lg btn-full" id="completeRestDay" style="margin-top: var(--space-lg);">✅ Mark Rest Day Complete</button>` : ''}
        `;
        const btn = $('#completeRestDay');
        if (btn) btn.addEventListener('click', () => markDayComplete(day));
        return;
    }

    main.innerHTML = `
        <header class="day-header">
            <div class="day-title-group">
                <span class="day-badge">Week ${State.currentWeek} • Day ${day.day}</span>
                <h2 class="day-title">${day.focus}</h2>
                <p class="day-focus">${day.estimatedDurationMinutes} min estimated</p>
            </div>
            <div class="day-meta">
                <div class="meta-item"><span>📅</span><strong>${getDayDate(State.currentWeek, State.currentDayIndex)}</strong></div>
                <div class="meta-item"><span>✅</span><strong>${completedExercises}/${totalExercises}</strong> exercises</div>
                ${dayCompleted ? '<span class="day-complete-badge">✅ Day Complete</span>' : ''}
            </div>
        </header>

        ${day.sections.map(section => renderSection(section)).join('')}

        ${!dayCompleted ? `
            <button class="btn btn-primary btn-lg btn-full complete-day-btn" id="completeDayBtn" style="margin-top: var(--space-lg);">
                ✅ Mark Day Complete
            </button>
        ` : ''}
    `;

    attachExerciseListeners(day);
    const completeBtn = $('#completeDayBtn');
    if (completeBtn) completeBtn.addEventListener('click', () => markDayComplete(day));

    // Auto-celebrate if all exercises done
    if (completedExercises === totalExercises && totalExercises > 0 && !dayCompleted) {
        setTimeout(() => showCelebration(day), 500);
    }
}

function renderSection(section) {
    const exercisesHtml = section.exercises.map((ex, idx) => renderExerciseCard(ex, idx + 1)).join('');
    return `
        <section class="section" data-section-id="${section.id}">
            <header class="section-header">
                <h3 class="section-title"><span class="section-icon" aria-hidden="true">${section.icon}</span>${section.name}</h3>
                <span class="exercise-count">${section.exercises.length} exercises • ~${section.durationMinutes} min</span>
            </header>
            <div class="exercise-list">${exercisesHtml}</div>
        </section>
    `;
}

function renderExerciseCard(exercise, number) {
    const week = State.currentWeek;
    const dayIndex = State.currentDayIndex;
    const completed = isExerciseCompleted(week, dayIndex, exercise.id);
    const hasRest = exercise.restSeconds && exercise.restSeconds > 0;
    const exerciseKey = getExerciseKey(week, dayIndex, exercise.id);

    // Get last logged reps/weight for display
    const lastLog = getLastLog(exerciseKey);

    return `
        <article class="exercise-card ${completed ? 'completed' : ''}" data-exercise-id="${exercise.id}" data-exercise-key="${exerciseKey}">
            <header class="exercise-card-header">
                <div class="exercise-main">
                    <span class="exercise-number">${number}.</span>
                    <div class="exercise-info">
                        <h4 class="exercise-name">${exercise.name}</h4>
                        <div class="exercise-meta-row">
                            <span class="exercise-sets-reps">${exercise.sets}</span>
                            ${exercise.muscleGroup ? `<span class="exercise-muscle">${exercise.muscleGroup}</span>` : ''}
                        </div>
                        ${lastLog ? `<div class="exercise-meta-row" style="margin-top: 4px; color: var(--accent-info); font-size: 0.7rem;">Last: ${lastLog.reps} reps ${lastLog.weight ? '• ' + lastLog.weight + 'kg' : ''} ${lastLog.rpe ? '• RPE ' + lastLog.rpe : ''}</div>` : ''}
                    </div>
                </div>
                <div class="exercise-actions">
                    ${hasRest ? `
                        <button class="exercise-rest-btn" data-rest-seconds="${exercise.restSeconds}" data-rest-label="${exercise.name} - Rest" aria-label="Start rest timer for ${exercise.name}">
                            ⏱ ${formatTime(exercise.restSeconds)}
                        </button>
                    ` : ''}
                    <button class="btn-icon ${completed ? 'completed' : ''}" data-exercise-key="${exerciseKey}" aria-label="${completed ? 'Mark incomplete' : 'Mark complete'}" aria-pressed="${completed}">
                        <svg class="check-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </button>
                    <button class="btn-icon" data-youtube="${exercise.youtubeSearch || ''}" data-exercise-name="${exercise.name}" aria-label="Form help for ${exercise.name}" title="Form help">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                    </button>
                    <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
            </header>
            <div class="exercise-detail-panel" aria-hidden="true">
                <div class="detail-row"><span class="detail-label">Sets & Reps</span><span class="detail-value">${exercise.sets}</span></div>
                ${exercise.reps ? `<div class="detail-row"><span class="detail-label">Target Reps</span><span class="detail-value">${exercise.reps}</span></div>` : ''}
                ${exercise.durationSeconds ? `<div class="detail-row"><span class="detail-label">Duration</span><span class="detail-value">${formatTime(exercise.durationSeconds)}</span></div>` : ''}
                ${exercise.restSeconds ? `<div class="detail-row"><span class="detail-label">Rest Between Sets</span><span class="detail-value">${formatTime(exercise.restSeconds)}</span></div>` : ''}
                <div class="detail-row"><span class="detail-label">Muscle Group</span><span class="detail-value">${exercise.muscleGroup}</span></div>
                <div class="detail-description">${exercise.description}</div>
                ${exercise.notes ? `<div class="detail-notes"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}
                ${exercise.easier ? `<div class="detail-notes" style="background: rgba(34,197,94,0.1); border-color: rgba(34,197,94,0.3); color: var(--accent-success);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg><span><strong>Easier:</strong> ${exercise.easier}</span></div>` : ''}
                ${exercise.harder ? `<div class="detail-notes" style="background: rgba(249,115,22,0.1); border-color: rgba(249,115,22,0.3); color: var(--accent-secondary);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg><span><strong>Harder:</strong> ${exercise.harder}</span></div>` : ''}
            </div>
        </article>
    `;
}

function getLastLog(exerciseKey) {
    const logs = State.exerciseLogs.get(exerciseKey);
    if (!logs || logs.length === 0) return null;
    // Return most recent session's aggregate
    const latest = logs.reduce((max, log) => log.timestamp > max.timestamp ? log : max);
    return latest;
}

function attachExerciseListeners(day) {
    // Expand/collapse
    $$('.exercise-card-header').forEach(header => {
        header.addEventListener('click', (e) => {
            if (e.target.closest('.btn-icon, .exercise-rest-btn')) return;
            const card = header.closest('.exercise-card');
            card.classList.toggle('expanded');
        });
    });

    // Rest timer buttons
    $$('.exercise-rest-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const seconds = parseInt(btn.dataset.restSeconds, 10);
            const label = btn.dataset.restLabel || 'Rest';
            openTimerModal(seconds, label, 'rest');
        });
    });

    // Checkbox toggle
    $$('.btn-icon[data-exercise-key]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleExerciseComplete(btn.dataset.exerciseKey, btn);
        });
    });

    // YouTube form help
    $$('.btn-icon[data-youtube]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const search = btn.dataset.youtube;
            const name = btn.dataset.exerciseName;
            if (search) openYoutubeModal(name, search);
        });
    });

    // Exercise name click -> detail modal (optional, header already expands)
    $$('.exercise-name').forEach(nameEl => {
        nameEl.addEventListener('click', (e) => {
            if (e.target.closest('.exercise-card-header')) return;
            const card = nameEl.closest('.exercise-card');
            const exerciseId = card.dataset.exerciseId;
            const exercise = findExercise(State.currentDayIndex, exerciseId);
            if (exercise) openExerciseModal(exercise);
        });
    });
}

function findExercise(dayIndex, exerciseId) {
    if (!State.program) return null;
    const day = State.program.schedule[dayIndex];
    if (!day) return null;
    for (const section of day.sections) {
        const ex = section.exercises.find(e => e.id === exerciseId);
        if (ex) return ex;
    }
    return null;
}

function toggleExerciseComplete(exerciseKey, btn) {
    const completed = State.completedExercises.has(exerciseKey);
    if (completed) {
        State.completedExercises.delete(exerciseKey);
        btn.classList.remove('completed');
        btn.setAttribute('aria-pressed', 'false');
    } else {
        State.completedExercises.add(exerciseKey);
        btn.classList.add('completed');
        btn.setAttribute('aria-pressed', 'true');
    }
    saveToStorage('completedExercises', [...State.completedExercises]);
    renderTodayView(); // Re-render to update progress counts
    updateProgressRing();
}

function markDayComplete(day) {
    const dayKey = getDayKey(State.currentWeek, State.currentDayIndex);
    State.completedDays.add(dayKey);
    saveToStorage('completedDays', [...State.completedDays]);
    updateDayTabs();
    updateProgressRing();
    renderTodayView();
    showCelebration(day);
}

// ========================================
// WORKOUT MODE (Guided single-exercise flow)
// ========================================
function renderWorkoutMode() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    // Build exercise queue if not already built
    if (State.workoutMode.exerciseQueue.length === 0) {
        buildWorkoutQueue();
    }

    if (State.workoutMode.currentIndex >= State.workoutMode.exerciseQueue.length) {
        // Workout complete
        main.innerHTML = `
            <div class="workout-mode">
                <div class="workout-header">
                    <span class="workout-day-badge">Workout Complete</span>
                    <div class="workout-exercise-counter">🏆</div>
                    <button class="workout-close-btn" id="exitWorkoutBtn" aria-label="Exit workout mode">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                    </button>
                </div>
                <div class="workout-exercise-card" style="text-align: center; padding: var(--space-2xl);">
                    <h3 style="font-size: 2rem; margin-bottom: var(--space-md); color: var(--accent-success);">Workout Complete!</h3>
                    <p style="color: var(--fg-secondary); margin-bottom: var(--space-xl);">Great work. Log your final sets and mark the day complete.</p>
                    <button class="btn btn-primary btn-xl btn-full" id="finishWorkoutBtn">Finish & Log Workout</button>
                </div>
            </div>
        `;
        $('#finishWorkoutBtn')?.addEventListener('click', finishWorkout);
        $('#exitWorkoutBtn')?.addEventListener('click', exitWorkoutMode);
        return;
    }

    const item = State.workoutMode.exerciseQueue[State.workoutMode.currentIndex];
    const { exercise, sectionId, dayIndex, week } = item;
    const exerciseKey = getExerciseKey(week, dayIndex, exercise.id);
    const targetSets = parseTargetSets(exercise.sets);
    const currentSet = State.workoutMode.currentSet;
    const isLastSet = currentSet >= targetSets;
    const isLastExercise = State.workoutMode.currentIndex >= State.workoutMode.exerciseQueue.length - 1 && isLastSet;

    // Get previous session data for this exercise
    const prevLogs = State.exerciseLogs.get(exerciseKey) || [];
    const lastSession = getLastSessionSummary(exerciseKey);

    main.innerHTML = `
        <div class="workout-mode">
            <div class="workout-header">
                <span class="workout-day-badge">Week ${week} • Day ${State.program.schedule[dayIndex].day}</span>
                <div class="workout-exercise-counter">${State.workoutMode.currentIndex + 1} / ${State.workoutMode.exerciseQueue.length}</div>
                <button class="workout-close-btn" id="exitWorkoutBtn" aria-label="Exit workout mode">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>
                </button>
            </div>

            <article class="workout-exercise-card">
                <h3 class="workout-exercise-name">${exercise.name}</h3>
                <div class="workout-exercise-sets">${exercise.sets} ${exercise.muscleGroup ? '• ' + exercise.muscleGroup : ''}</div>

                <!-- Set Counter -->
                <div class="set-counter" role="group" aria-label="Set counter">
                    <button class="set-btn" id="setDecrement" aria-label="Previous set" ${currentSet <= 1 ? 'disabled' : ''}>−</button>
                    <div class="set-count" id="setCount" aria-live="polite">${currentSet} / ${targetSets}</div>
                    <button class="set-btn" id="setIncrement" aria-label="Next set" ${isLastSet ? 'disabled' : ''}>+</button>
                </div>

                <!-- Previous Session -->
                ${lastSession ? `
                <div class="prev-session">
                    <div class="prev-session-item"><span class="prev-session-label">Last Reps</span><span class="prev-session-value">${lastSession.avgReps}</span></div>
                    ${lastSession.avgWeight ? `<div class="prev-session-item"><span class="prev-session-label">Last Weight</span><span class="prev-session-value">${lastSession.avgWeight}kg</span></div>` : ''}
                    ${lastSession.avgRPE ? `<div class="prev-session-item"><span class="prev-session-label">Last RPE</span><span class="prev-session-value">${lastSession.avgRPE}</span></div>` : ''}
                    <div class="prev-session-item"><span class="prev-session-label">Sessions</span><span class="prev-session-value">${lastSession.count}</span></div>
                </div>
                ` : ''}

                <!-- Exercise Notes -->
                ${exercise.notes ? `<div class="detail-notes" style="margin-bottom: var(--space-lg);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}

                <!-- Easier/Harder -->
                <div style="display: flex; gap: var(--space-sm); margin-bottom: var(--space-lg); flex-wrap: wrap;">
                    ${exercise.easier ? `<button class="btn btn-secondary" data-variation="easier" style="flex: 1; min-width: 120px;">📉 Easier: ${exercise.easier}</button>` : ''}
                    ${exercise.harder ? `<button class="btn btn-secondary" data-variation="harder" style="flex: 1; min-width: 120px;">📈 Harder: ${exercise.harder}</button>` : ''}
                </div>

                <!-- Actions -->
                <div class="workout-actions">
                    <div class="workout-main-actions">
                        <button class="btn btn-primary btn-xl" id="startRestBtn" ${exercise.restSeconds ? '' : 'disabled'}>
                            ${State.timer.isRunning && State.timer.type === 'rest' ? '⏸ Pause Rest' : `⏱ Start Rest (${formatTime(exercise.restSeconds || 0)})`}
                        </button>
                        <button class="btn btn-success btn-xl" id="logSetBtn">✅ Log Set ${currentSet}</button>
                    </div>
                    <div class="workout-secondary-actions">
                        <button class="btn btn-secondary" id="prevExerciseBtn" ${State.workoutMode.currentIndex === 0 ? 'disabled' : ''}>← Previous</button>
                        <button class="btn btn-primary" id="nextExerciseBtn" ${isLastExercise ? 'disabled' : ''}>Next →</button>
                    </div>
                </div>

                <!-- Log Set Form (hidden by default) -->
                <form class="log-set-form" id="logSetForm" hidden>
                    <div class="form-group">
                        <label for="logReps">Reps</label>
                        <input type="number" id="logReps" name="reps" min="0" max="100" step="1" required autocomplete="off">
                    </div>
                    ${exercise.allowBackpackWeight ? `
                    <div class="form-group">
                        <label for="logWeight">Backpack (kg)</label>
                        <input type="number" id="logWeight" name="weight" min="0" max="50" step="0.5" autocomplete="off">
                    </div>
                    ` : ''}
                    <div class="form-group">
                        <label for="logRPE">RPE (1-10)</label>
                        <input type="number" id="logRPE" name="rpe" min="1" max="10" step="0.5" value="7" autocomplete="off">
                    </div>
                    <button type="submit" class="btn btn-primary btn-lg">Save Set</button>
                    <button type="button" class="btn btn-secondary btn-lg" id="cancelLogBtn">Cancel</button>
                </form>
            </article>
        </div>
    `;

    attachWorkoutModeListeners(exercise, item, targetSets, isLastSet, isLastExercise);
}

function parseTargetSets(setsString) {
    // Extract first number from strings like "4 × 6–8 reps" or "3 × 10–12 reps per side"
    const match = setsString.match(/^(\d+)\s*[×x]/);
    return match ? parseInt(match[1], 10) : 3;
}

function buildWorkoutQueue() {
    State.workoutMode.exerciseQueue = [];
    const day = State.program.schedule[State.currentDayIndex];
    if (!day || day.isRestDay) return;

    day.sections.forEach(section => {
        // Skip warmup/cooldown in guided mode? Include them but without rest timers
        section.exercises.forEach(exercise => {
            State.workoutMode.exerciseQueue.push({
                exercise,
                sectionId: section.id,
                dayIndex: State.currentDayIndex,
                week: State.currentWeek
            });
        });
    });
    State.workoutMode.currentIndex = 0;
    State.workoutMode.currentSet = 1;
}

function getLastSessionSummary(exerciseKey) {
    const logs = State.exerciseLogs.get(exerciseKey) || [];
    if (logs.length === 0) return null;

    // Group by session (date)
    const sessions = new Map();
    logs.forEach(log => {
        const date = new Date(log.timestamp).toDateString();
        if (!sessions.has(date)) sessions.set(date, []);
        sessions.get(date).push(log);
    });

    const lastSessionDate = [...sessions.keys()].pop();
    const lastSessionLogs = sessions.get(lastSessionDate);
    if (!lastSessionLogs) return null;

    const avgReps = Math.round(lastSessionLogs.reduce((a, b) => a + b.reps, 0) / lastSessionLogs.length);
    const avgWeight = lastSessionLogs.some(l => l.weight) ?
        Math.round(lastSessionLogs.filter(l => l.weight).reduce((a, b) => a + b.weight, 0) / lastSessionLogs.filter(l => l.weight).length * 10) / 10
        : null;
    const avgRPE = lastSessionLogs.some(l => l.rpe) ?
        Math.round(lastSessionLogs.filter(l => l.rpe).reduce((a, b) => a + b.rpe, 0) / lastSessionLogs.filter(l => l.rpe).length * 10) / 10
        : null;

    return { avgReps, avgWeight, avgRPE, count: sessions.size };
}

function attachWorkoutModeListeners(exercise, item, targetSets, isLastSet, isLastExercise) {
    $('#exitWorkoutBtn')?.addEventListener('click', exitWorkoutMode);

    // Set counter
    $('#setDecrement')?.addEventListener('click', () => {
        if (State.workoutMode.currentSet > 1) {
            State.workoutMode.currentSet--;
            updateWorkoutSetDisplay(targetSets);
        }
    });
    $('#setIncrement')?.addEventListener('click', () => {
        if (State.workoutMode.currentSet < targetSets) {
            State.workoutMode.currentSet++;
            updateWorkoutSetDisplay(targetSets);
        }
    });

    // Rest timer
    $('#startRestBtn')?.addEventListener('click', () => {
        if (exercise.restSeconds) {
            if (State.timer.isRunning && State.timer.type === 'rest') {
                pauseTimer();
                $('#startRestBtn').innerHTML = `⏱ Resume Rest (${formatTime(State.timer.remaining)})`;
            } else if (State.timer.remaining > 0 && State.timer.type === 'rest') {
                resumeTimer();
                $('#startRestBtn').innerHTML = '⏸ Pause Rest';
            } else {
                openTimerModal(exercise.restSeconds, `${exercise.name} - Rest`, 'rest', () => {
                    $('#startRestBtn').innerHTML = `⏱ Start Rest (${formatTime(exercise.restSeconds)})`;
                });
            }
        }
    });

    // Log set
    $('#logSetBtn')?.addEventListener('click', () => showLogForm(exercise));
    $('#cancelLogBtn')?.addEventListener('click', hideLogForm);
    $('#logSetForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        saveSetLog(exercise);
    });

    // Variation buttons
    $$('[data-variation]').forEach(btn => {
        btn.addEventListener('click', () => {
            const variation = btn.dataset.variation;
            const text = variation === 'easier' ? exercise.easier : exercise.harder;
            alert(`${variation === 'easier' ? '📉 Easier' : '📈 Harder'} variation:\n\n${text}`);
        });
    });

    // Navigation
    $('#prevExerciseBtn')?.addEventListener('click', () => navigateWorkout(-1));
    $('#nextExerciseBtn')?.addEventListener('click', () => navigateWorkout(1));
}

function updateWorkoutSetDisplay(targetSets) {
    const setCount = $('#setCount');
    const decBtn = $('#setDecrement');
    const incBtn = $('#setIncrement');
    const logBtn = $('#logSetBtn');

    if (setCount) setCount.textContent = `${State.workoutMode.currentSet} / ${targetSets}`;
    if (decBtn) decBtn.disabled = State.workoutMode.currentSet <= 1;
    if (incBtn) incBtn.disabled = State.workoutMode.currentSet >= targetSets;
    if (logBtn) logBtn.textContent = `✅ Log Set ${State.workoutMode.currentSet}`;
}

function showLogForm(exercise) {
    const form = $('#logSetForm');
    const btn = $('#logSetBtn');
    const repsInput = $('#logReps');
    if (form) form.hidden = false;
    if (btn) btn.hidden = true;
    if (repsInput) repsInput.focus();

    // Pre-fill with last logged values
    const exerciseKey = getExerciseKey(State.currentWeek, State.currentDayIndex, exercise.id);
    const lastLog = getLastLog(exerciseKey);
    if (lastLog) {
        const repsEl = $('#logReps');
        const weightEl = $('#logWeight');
        const rpeEl = $('#logRPE');
        if (repsEl) repsEl.value = lastLog.reps;
        if (exercise.allowBackpackWeight && lastLog.weight && weightEl) weightEl.value = lastLog.weight;
        if (lastLog.rpe && rpeEl) rpeEl.value = lastLog.rpe;
    }
}

function hideLogForm() {
    const form = $('#logSetForm');
    const btn = $('#logSetBtn');
    if (form) form.hidden = true;
    if (btn) btn.hidden = false;
}

function saveSetLog(exercise) {
    const reps = parseInt($('#logReps')?.value, 10);
    const weight = exercise.allowBackpackWeight ? parseFloat($('#logWeight')?.value) || 0 : 0;
    const rpe = parseFloat($('#logRPE')?.value) || 0;
    const exerciseKey = getExerciseKey(State.currentWeek, State.currentDayIndex, exercise.id);

    if (!reps || reps < 0) { alert('Enter valid reps'); return; }

    const logEntry = {
        reps,
        weight: weight || null,
        rpe: rpe || null,
        timestamp: Date.now(),
        setNum: State.workoutMode.currentSet,
        week: State.currentWeek,
        dayIndex: State.currentDayIndex
    };

    if (!State.exerciseLogs.has(exerciseKey)) State.exerciseLogs.set(exerciseKey, []);
    State.exerciseLogs.get(exerciseKey).push(logEntry);
    saveToStorage('exerciseLogs', Object.fromEntries(State.exerciseLogs));

    hideLogForm();
    renderWorkoutMode(); // Re-render to show updated prev session
}

function navigateWorkout(direction) {
    const { currentIndex, currentSet, exerciseQueue } = State.workoutMode;
    const targetSets = parseTargetSets(exerciseQueue[currentIndex].exercise.sets);
    const isLastSet = currentSet >= targetSets;

    if (direction === 1) {
        if (isLastSet && currentIndex < exerciseQueue.length - 1) {
            State.workoutMode.currentIndex++;
            State.workoutMode.currentSet = 1;
        } else if (!isLastSet) {
            State.workoutMode.currentSet++;
        }
    } else {
        if (currentSet <= 1 && currentIndex > 0) {
            State.workoutMode.currentIndex--;
            const prevTargetSets = parseTargetSets(exerciseQueue[State.workoutMode.currentIndex].exercise.sets);
            State.workoutMode.currentSet = prevTargetSets;
        } else if (currentSet > 1) {
            State.workoutMode.currentSet--;
        }
    }
    stopTimer();
    renderWorkoutMode();
}

function exitWorkoutMode() {
    stopTimer();
    State.workoutMode = { active: false, exerciseQueue: [], currentIndex: 0, currentSet: 1, targetSets: 0, restTimer: null, wakeLock: null };
    switchView(State.lastViewBeforeWorkout || 'today');
}

function finishWorkout() {
    // Mark day complete if all exercises have at least one log
    const day = State.program.schedule[State.currentDayIndex];
    let allLogged = true;
    day.sections.forEach(section => {
        section.exercises.forEach(ex => {
            const key = getExerciseKey(State.currentWeek, State.currentDayIndex, ex.id);
            if (!State.exerciseLogs.has(key) || State.exerciseLogs.get(key).length === 0) {
                allLogged = false;
            }
        });
    });

    exitWorkoutMode();
    if (allLogged) {
        setTimeout(() => markDayComplete(day), 300);
    } else {
        renderTodayView();
    }
}

// ========================================
// CALENDAR VIEW
// ========================================
function renderCalendarView() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const totalWeeks = 12; // Show 12 weeks

    let html = `
        <div class="calendar-view">
            <div class="calendar-header">
                <h2 class="calendar-month">Training Calendar</h2>
                <div class="calendar-nav">
                    <button class="btn btn-secondary" id="calPrevWeek" aria-label="Previous week">← Week</button>
                    <span id="calWeekDisplay" style="font-family: var(--font-mono); font-weight: 600; color: var(--accent-primary);">Week ${State.currentWeek}</span>
                    <button class="btn btn-secondary" id="calNextWeek" aria-label="Next week">Week →</button>
                </div>
            </div>
            <div class="calendar-grid" id="calendarGrid"></div>
        </div>
    `;
    main.innerHTML = html;

    renderCalendarGrid();
    $('#calPrevWeek')?.addEventListener('click', () => changeCalendarWeek(-1));
    $('#calNextWeek')?.addEventListener('click', () => changeCalendarWeek(1));
}

function renderCalendarGrid() {
    const grid = $('#calendarGrid');
    if (!grid) return;

    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    const weekStartOffset = (State.currentWeek - 1) * 7;
    const weekStartDate = addDays(startDate, weekStartOffset);

    // Day names
    let html = '';
    ['Mon','Tue','Wed','Thu','Fri','Sat','Sun'].forEach(name => {
        html += `<div class="calendar-day-name">${name}</div>`;
    });

    // Days
    for (let i = 0; i < 7; i++) {
        const dayDate = addDays(weekStartDate, i);
        const dayIndex = i;
        const dayData = State.program.schedule[dayIndex];
        const isToday = dayDate === today;
        const isCompleted = isDayCompleted(State.currentWeek, dayIndex);
        const isFuture = dayDate > today;
        const isPast = dayDate < today && !isCompleted;

        html += `
            <div class="calendar-day ${isToday ? 'today' : ''} ${isCompleted ? 'completed' : ''} ${isFuture ? 'future' : ''} ${isPast ? 'missed' : ''}"
                 data-week="${State.currentWeek}" data-day="${dayIndex}" style="cursor: ${isFuture ? 'not-allowed' : 'pointer'};">
                <span class="calendar-day-number">${new Date(dayDate + 'T00:00:00').getDate()}</span>
                ${isCompleted ? '<span class="calendar-day-check">✓</span>' : ''}
                ${dayData ? `<span class="calendar-day-day">${dayData.focus.split(' ')[0]}</span>` : ''}
            </div>
        `;
    }

    grid.innerHTML = html;
    $('#calWeekDisplay').textContent = `Week ${State.currentWeek}`;

    // Click handlers
    $$('.calendar-day:not(.future):not(.empty)').forEach(dayEl => {
        dayEl.addEventListener('click', () => {
            const week = parseInt(dayEl.dataset.week, 10);
            const day = parseInt(dayEl.dataset.day, 10);
            switchDay(day, week);
            switchView('today');
        });
    });
}

function changeCalendarWeek(delta) {
    State.currentWeek = Math.max(1, Math.min(52, State.currentWeek + delta));
    renderCalendarGrid();
}

// ========================================
// HISTORY / PROGRESS VIEW
// ========================================
function renderHistoryView() {
    const main = $('#mainContent');
    if (!main) return;

    // Calculate stats
    const totalWorkouts = State.completedDays.size;
    const totalExercisesLogged = State.exerciseLogs.size;
    let totalSets = 0, totalReps = 0;
    State.exerciseLogs.forEach(logs => {
        logs.forEach(log => { totalSets++; totalReps += log.reps; });
    });
    const currentStreak = calculateStreak();

    // Get progress data for tracked exercises
    const trackedKeys = ['pullups', 'chinups', 'pushups', 'diamondPushups', 'explosivePushups', 'pikePushups', 'pseudoPlanchePushups', 'archerPushups', 'bulgarianSplitSquats', 'singleLegRDL', 'calfRaises', 'bicepsCurls', 'overheadPress', 'australianRows', 'commandoPullups', 'tuckPullups', 'pullupPyramid', 'pushupPyramid'];

    main.innerHTML = `
        <div class="history-view">
            <h2 style="margin-bottom: var(--space-lg);">History & Progress</h2>

            <!-- Stats -->
            <div class="history-stats">
                <div class="stat-card"><div class="stat-value">${totalWorkouts}</div><div class="stat-label">Workouts Done</div></div>
                <div class="stat-card"><div class="stat-value">${currentStreak}</div><div class="stat-label">Current Streak</div></div>
                <div class="stat-card"><div class="stat-value">${totalSets}</div><div class="stat-label">Total Sets</div></div>
                <div class="stat-card"><div class="stat-value">${totalReps}</div><div class="stat-label">Total Reps</div></div>
            </div>

            <!-- Progress Charts -->
            <div class="progress-charts" id="progressCharts"></div>

            <!-- Session History -->
            <h3 style="margin: var(--space-xl) 0 var(--space-md); font-size: 1rem;">Recent Sessions</h3>
            <div class="history-list" id="historyList"></div>
        </div>
    `;

    renderProgressCharts();
    renderHistoryList();
}

function calculateStreak() {
    // Simple streak: consecutive days with completed workouts from today backwards
    const startDate = getProgramStartDate();
    const today = getISODate(new Date());
    let streak = 0;
    let checkDate = today;

    for (let i = 0; i < 365; i++) {
        const diff = daysBetween(startDate, checkDate);
        if (diff < 0) break;
        const week = Math.floor(diff / 7) + 1;
        const dayIndex = diff % 7;
        if (isDayCompleted(week, dayIndex)) {
            streak++;
            checkDate = addDays(checkDate, -1);
        } else {
            break;
        }
    }
    return streak;
}

function renderProgressCharts() {
    const container = $('#progressCharts');
    if (!container) return;

    // For each tracked exercise, create a mini chart
    const trackedExercises = [
        { key: 'pullups', label: 'Pull-Ups', color: '#ef4444' },
        { key: 'chinups', label: 'Chin-Ups', color: '#f97316' },
        { key: 'diamondPushups', label: 'Diamond Push-Ups', color: '#22c55e' },
        { key: 'explosivePushups', label: 'Explosive Push-Ups', color: '#eab308' },
        { key: 'bulgarianSplitSquats', label: 'Bulgarian Split Squats', color: '#3b82f6' },
        { key: 'overheadPress', label: 'Overhead Press', color: '#a855f7' }
    ];

    let html = '';
    trackedExercises.forEach(ex => {
        const data = getProgressData(ex.key);
        if (data.length === 0) return;

        html += `
            <div class="chart-card">
                <div class="chart-title">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 20V10M12 20V4M6 20v-6"></path></svg>
                    ${ex.label}
                </div>
                <canvas class="chart-canvas" id="chart-${ex.key}" width="400" height="200"></canvas>
            </div>
        `;
    });
    container.innerHTML = html;

    // Draw charts
    trackedExercises.forEach(ex => {
        const data = getProgressData(ex.key);
        if (data.length > 0) drawChart(`chart-${ex.key}`, data, ex.color);
    });
}

function getProgressData(progressKey) {
    // Find all exercises with this progressKey and aggregate by week
    const weeklyData = new Map(); // week -> { totalReps, totalSets, maxReps, totalWeight }
    State.exerciseLogs.forEach((logs, key) => {
        // Find exercise definition to get progressKey
        const exercise = findExerciseByProgressKey(progressKey);
        if (!exercise) return;

        logs.forEach(log => {
            const week = log.week;
            if (!weeklyData.has(week)) weeklyData.set(week, { reps: [], weights: [], sets: 0 });
            const w = weeklyData.get(week);
            w.reps.push(log.reps);
            if (log.weight) w.weights.push(log.weight);
            w.sets++;
        });
    });

    // Convert to array sorted by week
    const result = [];
    for (const [week, data] of weeklyData.entries()) {
        result.push({
            week,
            avgReps: Math.round(data.reps.reduce((a,b) => a+b, 0) / data.reps.length * 10) / 10,
            maxReps: Math.max(...data.reps),
            avgWeight: data.weights.length ? Math.round(data.weights.reduce((a,b) => a+b, 0) / data.weights.length * 10) / 10 : 0,
            sets: data.sets
        });
    }
    return result.sort((a,b) => a.week - b.week);
}

function findExerciseByProgressKey(progressKey) {
    if (!State.program) return null;
    for (const day of State.program.schedule) {
        for (const section of day.sections) {
            for (const ex of section.exercises) {
                if (ex.progressKey === progressKey) return ex;
            }
        }
    }
    return null;
}

function drawChart(canvasId, data, color) {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const padding = 40;

    ctx.clearRect(0, 0, w, h);

    if (data.length < 2) {
        // Single point
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(w/2, h/2, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#71717a'; // --fg-secondary
        ctx.font = '12px JetBrains Mono';
        ctx.textAlign = 'center';
        ctx.fillText(`Week ${data[0].week}: ${data[0].avgReps} reps`, w/2, h/2 + 30);
        return;
    }

    // Find min/max
    const weeks = data.map(d => d.week);
    const values = data.map(d => d.avgReps);
    const minWeek = Math.min(...weeks), maxWeek = Math.max(...weeks);
    const minVal = Math.min(...values), maxVal = Math.max(...values);
    const valRange = maxVal - minVal || 1;

    // Axes
    ctx.strokeStyle = '#3f3f46';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padding, padding);
    ctx.lineTo(padding, h - padding);
    ctx.lineTo(w - padding, h - padding);
    ctx.stroke();

    // Grid lines
    ctx.strokeStyle = '#27272a';
    for (let i = 1; i < 5; i++) {
        const y = padding + (h - 2*padding) * i / 4;
        ctx.beginPath();
        ctx.moveTo(padding, y);
        ctx.lineTo(w - padding, y);
        ctx.stroke();
    }

    // Line
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    data.forEach((d, i) => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        const y = h - padding - (h - 2*padding) * (d.avgReps - minVal) / valRange;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
    });
    ctx.stroke();

    // Points
    ctx.fillStyle = color;
    data.forEach(d => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        const y = h - padding - (h - 2*padding) * (d.avgReps - minVal) / valRange;
        ctx.beginPath();
        ctx.arc(x, y, 5, 0, Math.PI * 2);
        ctx.fill();
    });

    // Labels
    ctx.fillStyle = '#71717a';
    ctx.font = '11px JetBrains Mono';
    ctx.textAlign = 'center';
    data.forEach(d => {
        const x = padding + (w - 2*padding) * (d.week - minWeek) / (maxWeek - minWeek || 1);
        ctx.fillText(`W${d.week}`, x, h - padding + 18);
    });
    ctx.textAlign = 'right';
    for (let i = 0; i <= 4; i++) {
        const val = minVal + valRange * (4-i) / 4;
        const y = padding + (h - 2*padding) * i / 4;
        ctx.fillText(Math.round(val).toString(), padding - 8, y + 4);
    }
}

function renderHistoryList() {
    const list = $('#historyList');
    if (!list) return;

    // Build session history from exercise logs
    const sessions = new Map(); // "week_day" -> { date, exercises: [] }
    State.exerciseLogs.forEach((logs, key) => {
        logs.forEach(log => {
            const sessionKey = `w${log.week}_d${log.dayIndex}`;
            if (!sessions.has(sessionKey)) {
                const date = getDayDate(log.week, log.dayIndex);
                sessions.set(sessionKey, { week: log.week, dayIndex: log.dayIndex, date, exercises: [] });
            }
            sessions.get(sessionKey).exercises.push(log);
        });
    });

    // Sort by date descending
    const sortedSessions = [...sessions.values()].sort((a,b) => b.date.localeCompare(a.date)).slice(0, 20);

    if (sortedSessions.length === 0) {
        list.innerHTML = '<div class="empty-state" style="min-height: 20vh;"><p class="empty-message">No workout history yet. Start your first workout!</p></div>';
        return;
    }

    list.innerHTML = sortedSessions.map(session => {
        const dayData = State.program.schedule[session.dayIndex];
        const totalSets = session.exercises.length;
        const totalReps = session.exercises.reduce((a,b) => a + b.reps, 0);
        const duration = Math.round(totalSets * 2.5); // rough estimate

        return `
            <article class="history-day">
                <header class="history-day-header">
                    <div>
                        <div class="history-day-date">${formatDateFull(session.date)}</div>
                        <div class="history-day-focus">${dayData?.focus || 'Workout'}</div>
                    </div>
                    <div style="text-align: right;">
                        <div class="history-day-complete">${totalSets} sets • ${totalReps} reps</div>
                        <div style="font-size: 0.7rem; color: var(--fg-muted);">~${duration} min</div>
                    </div>
                </header>
                <div class="history-day-exercises">
                    ${session.exercises.map(log => {
                        const ex = findExerciseByLog(log);
                        return `
                            <div class="history-exercise">
                                <span class="history-exercise-name">${ex?.name || 'Exercise'}</span>
                                <span class="history-exercise-sets">${log.reps} reps ${log.weight ? '• ' + log.weight + 'kg' : ''} ${log.rpe ? '• RPE ' + log.rpe : ''}</span>
                            </div>
                        `;
                    }).join('')}
                </div>
            </article>
        `;
    }).join('');
}

function findExerciseByLog(log) {
    if (!State.program) return null;
    const day = State.program.schedule[log.dayIndex];
    if (!day) return null;
    for (const section of day.sections) {
        const ex = section.exercises.find(e => e.id === Object.keys(State.exerciseLogs).find(k => k.endsWith('_' + e.id))?.split('_').pop());
        if (ex) return ex;
    }
    return null;
}

// ========================================
// SETTINGS VIEW
// ========================================
function renderSettingsView() {
    const main = $('#mainContent');
    if (!main) return;

    main.innerHTML = `
        <div class="settings-view" style="max-width: 500px; margin: 0 auto;">
            <h2 style="margin-bottom: var(--space-xl);">Settings</h2>

            <div class="settings-content">
                <div class="settings-section">
                    <h3>Program</h3>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Start Date</span>
                            <span class="setting-desc">When did/will you start Week 1?</span>
                        </div>
                        <div class="select-wrap">
                            <input type="date" id="settingStartDate" class="btn btn-secondary" style="padding: var(--space-sm) var(--space-md); font-family: var(--font-mono);" value="${State.settings.startDate || ''}">
                        </div>
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Timers & Feedback</h3>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Sound</span>
                            <span class="setting-desc">Play completion sounds</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingSound" ${State.settings.soundEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Vibration</span>
                            <span class="setting-desc">Haptic feedback on timer complete</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingVibration" ${State.settings.vibrationEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                    <div class="setting-row">
                        <div class="setting-label">
                            <span class="setting-title">Screen Wake Lock</span>
                            <span class="setting-desc">Keep screen on during timers</span>
                        </div>
                        <label class="toggle"><input type="checkbox" id="settingWakeLock" ${State.settings.wakeLockEnabled ? 'checked' : ''}><span class="toggle-slider"></span></label>
                    </div>
                </div>

                <div class="settings-section">
                    <h3>Data</h3>
                    <div class="backup-btns">
                        <button class="btn btn-primary" id="btnExport">📤 Export Progress (JSON)</button>
                        <button class="btn btn-secondary" id="btnImport">📥 Import Progress</button>
                        <button class="btn btn-danger" id="btnResetAll">🗑️ Reset All Data</button>
                    </div>
                    <div class="backup-info" id="storageInfo"></div>
                </div>

                <div class="settings-section">
                    <h3>Safety Rules</h3>
                    <div style="font-size: 0.85rem; color: var(--fg-secondary); line-height: 1.8;">
                        ${State.program?.program?.safetyRules?.map(rule => `<div>• ${rule}</div>`).join('') || ''}
                    </div>
                </div>
            </div>
        </div>
    `;

    // Event listeners
    $('#settingStartDate')?.addEventListener('change', (e) => {
        State.settings.startDate = e.target.value || null;
        saveToStorage('settings', State.settings);
        renderDayTabs();
        updateCurrentDateDisplay();
        renderTodayView();
    });

    $('#settingSound')?.addEventListener('change', (e) => {
        State.settings.soundEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingVibration')?.addEventListener('change', (e) => {
        State.settings.vibrationEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#settingWakeLock')?.addEventListener('change', (e) => {
        State.settings.wakeLockEnabled = e.target.checked;
        saveToStorage('settings', State.settings);
    });

    $('#btnExport')?.addEventListener('click', exportProgress);
    $('#btnImport')?.addEventListener('click', () => $('#importFile')?.click());
    $('#btnResetAll')?.addEventListener('click', resetAllData);

    // Hidden file input for import
    if (!$('#importFile')) {
        const input = document.createElement('input');
        input.type = 'file';
        input.id = 'importFile';
        input.accept = '.json';
        input.hidden = true;
        input.addEventListener('change', importProgress);
        document.body.appendChild(input);
    }

    updateStorageInfo();
}

function updateStorageInfo() {
    const info = $('#storageInfo');
    if (!info) return;
    const logsCount = State.exerciseLogs.size;
    const completedCount = State.completedDays.size;
    const exercisesCount = State.completedExercises.size;
    info.textContent = `Stored: ${completedCount} days, ${exercisesCount} exercises checked, ${logsCount} exercises with logs.`;
}

function exportProgress() {
    const data = {
        version: 2,
        exportedAt: new Date().toISOString(),
        settings: State.settings,
        completedDays: [...State.completedDays],
        completedExercises: [...State.completedExercises],
        exerciseLogs: Object.fromEntries(State.exerciseLogs),
        sessionHistory: State.sessionHistory
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fighter-workout-backup-${getISODate(new Date())}.json`;
    a.click();
    URL.revokeObjectURL(url);
}

function importProgress(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
        try {
            const data = JSON.parse(event.target.result);
            if (data.version !== 2) throw new Error('Incompatible backup version');

            State.settings = { ...State.settings, ...data.settings };
            State.completedDays = new Set(data.completedDays || []);
            State.completedExercises = new Set(data.completedExercises || []);
            State.exerciseLogs = new Map(Object.entries(data.exerciseLogs || {}));
            State.sessionHistory = data.sessionHistory || [];

            saveToStorage('settings', State.settings);
            saveToStorage('completedDays', [...State.completedDays]);
            saveToStorage('completedExercises', [...State.completedExercises]);
            saveToStorage('exerciseLogs', Object.fromEntries(State.exerciseLogs));

            alert('Progress imported successfully!');
            renderSettingsView();
            renderTodayView();
            updateProgressRing();
            updateDayTabs();
        } catch (err) {
            alert('Import failed: ' + err.message);
        }
    };
    reader.readAsText(file);
    e.target.value = ''; // Allow re-importing same file
}

function resetAllData() {
    if (!confirm('⚠️ This will DELETE ALL your progress permanently. Are you sure?')) return;
    if (!confirm('Last chance! This cannot be undone. Continue?')) return;

    localStorage.clear();
    State.completedDays.clear();
    State.completedExercises.clear();
    State.exerciseLogs.clear();
    State.sessionHistory = [];
    State.settings = { reducedMotion: prefersReducedMotion(), soundEnabled: true, vibrationEnabled: true, wakeLockEnabled: true, startDate: null, theme: 'dark' };
    saveToStorage('settings', State.settings);

    alert('All data reset. Starting fresh.');
    renderSettingsView();
    renderTodayView();
    updateProgressRing();
    updateDayTabs();
}

// ========================================
// MODALS
// ========================================
function openTimerModal(seconds, label, type = 'rest', config = {}, onComplete) {
    const modal = $('#timerModal');
    if (!modal) return;

    State.timer.targetDuration = seconds * 1000;
    State.timer.remaining = seconds;

    $('#timerTitle').textContent = label;
    updateTimerDisplay();

    // Presets
    const presets = [30, 60, 90, 120, 180, 240, 300];
    $('#timerPresets').innerHTML = presets.map(t => `
        <button class="timer-preset-btn ${t === seconds ? 'active' : ''}" data-seconds="${t}">${formatTime(t)}</button>
    `).join('');

    $$('#timerPresets .timer-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            $$('#timerPresets .timer-preset-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const secs = parseInt(btn.dataset.seconds, 10);
            resetTimer();
            State.timer.targetDuration = secs * 1000;
            State.timer.remaining = secs;
            updateTimerDisplay();
        });
    });

    // Start/Pause/Reset
    $('#timerStart').onclick = () => {
        if (State.timer.isRunning) {
            pauseTimer();
            $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Resume</span>';
        } else {
            startTimer({
                duration: State.timer.remaining,
                type,
                config,
                onComplete: () => {
                    $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Start</span>';
                    if (onComplete) onComplete();
                }
            });
            $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg><span>Pause</span>';
        }
    };
    $('#timerPause').onclick = () => {
        if (State.timer.isRunning) {
            pauseTimer();
            $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Resume</span>';
        } else {
            resumeTimer();
            $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="6" y="4" width="4" height="16"></rect><rect x="14" y="4" width="4" height="16"></rect></svg><span>Pause</span>';
        }
    };
    $('#timerReset').onclick = () => {
        resetTimer();
        $('#timerStart').innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg><span>Start</span>';
    };
    $('#closeTimer').onclick = () => { stopTimer(); closeModal('timerModal'); };

    modal.hidden = false;
    setTimeout(() => $('#timerStart')?.focus(), 100);
}

function openExerciseModal(exercise) {
    const modal = $('#exerciseModal');
    if (!modal) return;

    $('#exerciseModalTitle').textContent = exercise.name;
    $('#exerciseDetailContent').innerHTML = `
        <div class="exercise-detail" style="padding: 0;">
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Sets & Reps</span><span class="detail-value">${exercise.sets}</span></div>
            ${exercise.reps ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Target Reps</span><span class="detail-value">${exercise.reps}</span></div>` : ''}
            ${exercise.durationSeconds ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Duration</span><span class="detail-value">${formatTime(exercise.durationSeconds)}</span></div>` : ''}
            ${exercise.restSeconds ? `<div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Rest Between Sets</span><span class="detail-value">${formatTime(exercise.restSeconds)}</span></div>` : ''}
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);"><span class="detail-label">Muscle Group</span><span class="detail-value">${exercise.muscleGroup}</span></div>
            <div class="detail-description" style="padding: var(--space-lg) 0; border: none;">${exercise.description}</div>
            ${exercise.notes ? `<div class="detail-notes" style="margin-top: var(--space-lg);"><svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg><span>${exercise.notes}</span></div>` : ''}
            ${exercise.easier ? `<div class="detail-notes" style="background: rgba(34,197,94,0.1); border-color: rgba(34,197,94,0.3); color: var(--accent-success); margin-top: var(--space-md);"><strong>Easier:</strong> ${exercise.easier}</div>` : ''}
            ${exercise.harder ? `<div class="detail-notes" style="background: rgba(249,115,22,0.1); border-color: rgba(249,115,22,0.3); color: var(--accent-secondary); margin-top: var(--space-md);"><strong>Harder:</strong> ${exercise.harder}</div>` : ''}
            ${exercise.restSeconds ? `<button class="btn btn-primary" style="width:100%; margin-top: var(--space-lg);" id="startRestFromModal">⏱ Start Rest Timer (${formatTime(exercise.restSeconds)})</button>` : ''}
        </div>
    `;

    $('#startRestFromModal')?.addEventListener('click', () => {
        closeModal('exerciseModal');
        openTimerModal(exercise.restSeconds, `${exercise.name} - Rest`, 'rest');
    });

    $('#closeExerciseModal').onclick = () => closeModal('exerciseModal');
    modal.hidden = false;
    setTimeout(() => $('#closeExerciseModal')?.focus(), 100);
}

function openYoutubeModal(exerciseName, searchQuery) {
    const modal = $('#youtubeModal');
    if (!modal) return;

    $('#youtubeTitle').textContent = `${exerciseName} — Form Help`;
    const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(searchQuery + ' form tutorial')}`;
    $('#youtubeContent').innerHTML = `
        <a class="youtube-link" href="${url}" target="_blank" rel="noopener noreferrer">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M22.54 6.42a2.78 2.78 0 00-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 00-1.94 2A29 29 0 00.5 11.98a29 29 0 000 4.04A2.78 2.78 0 003.06 19.54C6.92 20 12 20 12 20s5.08 0 8.6-.46a2.78 2.78 0 001.94-2 29 29 0 000-4.04A29 29 0 0022.54 6.42z"></path><polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02"></polygon></svg>
            <div class="youtube-link-info">
                <div class="youtube-link-title">Search YouTube: "${searchQuery} form tutorial"</div>
                <div class="youtube-link-desc">Opens in new tab • Results filtered for technique videos</div>
            </div>
        </a>
        <p style="font-size: 0.8rem; color: var(--fg-muted); margin-top: var(--space-md);">We don't store or recommend specific videos. Search results show current best tutorials.</p>
    `;

    $('#closeYoutube').onclick = () => closeModal('youtubeModal');
    modal.hidden = false;
    setTimeout(() => $('#closeYoutube')?.focus(), 100);
}

function showCelebration(day) {
    const modal = $('#celebrationModal');
    if (!modal) return;

    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const totalMinutes = day.sections.reduce((sum, s) => sum + s.durationMinutes, 0);

    $('#celebrationMessage').textContent = `You crushed ${day.focus}!`;
    $('#celebrationStats').innerHTML = `
        <div class="celebration-stat"><span class="celebration-stat-value">${totalExercises}</span><span class="celebration-stat-label">Exercises</span></div>
        <div class="celebration-stat"><span class="celebration-stat-value">${totalMinutes}</span><span class="celebration-stat-label">Minutes</span></div>
    `;

    $('#celebrationClose').onclick = () => {
        closeModal('celebrationModal');
        // Don't auto-mark day complete here - let user decide
    };

    modal.hidden = false;
    vibrate([100, 50, 100, 50, 200]);
    setTimeout(() => $('#celebrationClose')?.focus(), 100);
}

function closeModal(modalId) {
    const modal = $(`#${modalId}`);
    if (modal) modal.hidden = true;
    if (modalId === 'timerModal') stopTimer();
}

function closeAllModals() {
    $$('.modal-overlay').forEach(m => m.hidden = true);
    stopTimer();
}

// ========================================
// PAIN CHECK (Before Workout Mode)
// ========================================
function showPainCheck() {
    const modal = $('#painCheckModal');
    if (!modal) return;

    $('#painYes').onclick = () => {
        closeModal('painCheckModal');
        alert('⚠️ STOP. Sharp joint pain means do not train. Tell an adult/coach. Rest and recover.');
    };

    $('#painNo').onclick = () => {
        closeModal('painCheckModal');
        enterWorkoutMode();
    };

    modal.hidden = false;
    setTimeout(() => $('#painNo')?.focus(), 100);
}

function enterWorkoutMode() {
    State.lastViewBeforeWorkout = State.currentView;
    State.currentView = 'workout';
    State.workoutMode.active = true;
    $$('.nav-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.view === 'workout');
        btn.setAttribute('aria-selected', btn.dataset.view === 'workout');
    });
    renderMainContent();
}

// ========================================
// KEYBOARD NAVIGATION
// ========================================
function handleKeydown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;

    if (e.key === 'Escape') {
        closeAllModals();
        if (State.currentView === 'workout') exitWorkoutMode();
        return;
    }

    // Modal-specific keys
    if (!document.querySelector('.modal-overlay:not([hidden])')) {
        // View switching with numbers
        if (e.key >= '1' && e.key <= '5') {
            const views = ['today', 'calendar', 'workout', 'history', 'settings'];
            switchView(views[parseInt(e.key) - 1]);
        }

        // Arrow keys for day navigation (when in today view)
        if (State.currentView === 'today') {
            if (e.key === 'ArrowLeft' && State.currentDayIndex > 0) {
                switchDay(State.currentDayIndex - 1);
            } else if (e.key === 'ArrowRight' && State.currentDayIndex < State.program.schedule.length - 1) {
                switchDay(State.currentDayIndex + 1);
            }
        }

        // Space/Enter to toggle exercise (when focused on checkbox)
        if ((e.key === ' ' || e.key === 'Enter')) {
            const focused = document.activeElement;
            if (focused?.classList.contains('btn-icon') && focused.dataset.exerciseKey) {
                e.preventDefault();
                toggleExerciseComplete(focused.dataset.exerciseKey, focused);
            }
        }
    } else {
        // Timer modal shortcuts
        const timerModal = $('#timerModal');
        if (timerModal && !timerModal.hidden) {
            if (e.key === ' ') {
                e.preventDefault();
                if (State.timer.isRunning) pauseTimer(); else resumeTimer();
            }
            if (e.key === 'r' || e.key === 'R') resetTimer();
        }
    }
}

// ========================================
// INITIALIZATION
// ========================================
async function init() {
    // Cache DOM elements
    DOM.mainContent = $('#mainContent');
    DOM.dayNav = $('#dayNav');
    DOM.bottomNav = $('#bottomNav');
    DOM.fabWorkout = $('#fabWorkout');
    DOM.wakeLockIndicator = $('#wakeLockIndicator');

    // Load saved state
    State.completedExercises = new Set(loadFromStorage('completedExercises', []));
    State.completedDays = new Set(loadFromStorage('completedDays', []));
    State.exerciseLogs = new Map(Object.entries(loadFromStorage('exerciseLogs', {})));
    State.sessionHistory = loadFromStorage('sessionHistory', []);
    State.settings = { ...State.settings, ...loadFromStorage('settings', {}) };
    State.settings.reducedMotion = prefersReducedMotion();

    // Load workout data
    try {
        const response = await fetch('assets/data/workout.json');
        if (!response.ok) throw new Error('Failed to load workout data');
        State.program = await response.json();
    } catch (error) {
        console.error('Failed to load program:', error);
        $('#mainContent').innerHTML = `
            <div class="empty-state">
                <div class="empty-icon">⚠️</div>
                <h3 class="empty-title">Failed to Load Workout</h3>
                <p class="empty-message">Could not load workout data. Please check console.</p>
            </div>
        `;
        return;
    }

    // Determine starting day
    const { week, dayIndex } = getCurrentWeekAndDay();
    State.currentWeek = week;
    State.currentDayIndex = dayIndex;

    // Initial render
    renderDayTabs();
    updateDayTabs();
    updateCurrentDateDisplay();
    updateProgressRing();

    // Show pain check before first workout of the day? No, only when entering workout mode.
    // But show safety reminder on first load
    const hasSeenSafety = localStorage.getItem('fighter_safety_seen');
    if (!hasSeenSafety) {
        setTimeout(() => {
            alert('⚠️ SAFETY FIRST: Sharp joint pain = STOP. Tell an adult. Warm-up 10 min every session. Form > Reps > Weight.');
            localStorage.setItem('fighter_safety_seen', 'true');
        }, 1000);
    }

    renderMainContent();

    // Event listeners
    document.addEventListener('keydown', handleKeydown);

    // Bottom nav & FAB - both must show pain check before workout
    $$('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.dataset.view === 'workout') {
                showPainCheck();
            } else {
                switchView(btn.dataset.view);
            }
        });
    });

    // FAB
    const fab = $('#fabWorkout');
    if (fab) {
        fab.addEventListener('click', () => {
            if (State.currentView !== 'workout') {
                showPainCheck();
            }
        });
    }

    // Close modals on overlay click
    $$('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeAllModals();
        });
    });

    // Service Worker registration (relative path for GitHub Pages)
    if ('serviceWorker' in navigator) {
        try {
            await navigator.serviceWorker.register('sw.js', { scope: './' });
        } catch (e) { /* SW optional */ }
    }

    console.log('🥊 Fighter Workout System v2.0 initialized');
    console.log(`📅 Week ${State.currentWeek}, Day ${State.currentDayIndex + 1}: ${State.program.schedule[State.currentDayIndex].focus}`);
}

// ========================================
// START APP
// ========================================
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
} else {
    init();
}

// Export for debugging
window.FighterWorkout = { State, switchDay, switchView, getState: () => State };