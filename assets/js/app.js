/**
 * Fighter Workout System - Main Application
 * 7-Day Date-Wise Workout Tracker
 * No dependencies - Vanilla ES6 Modules
 */

// ========================================
// STATE MANAGEMENT
// ========================================
const State = {
    program: null,
    currentDayIndex: 0,
    completedExercises: new Set(),
    completedDays: new Set(),
    timer: {
        interval: null,
        remaining: 0,
        total: 0,
        isRunning: false,
        onTick: null,
        onComplete: null
    },
    settings: {
        reducedMotion: false,
        soundEnabled: true
    }
};

// ========================================
// DOM ELEMENTS (cached)
// ========================================
const DOM = {};

// ========================================
// UTILITY FUNCTIONS
// ========================================
const $ = (selector, context = document) => context.querySelector(selector);
const $$ = (selector, context = document) => [...context.querySelectorAll(selector)];

function formatTime(seconds) {
    const mins = Math.floor(seconds / 60).toString().padStart(2, '0');
    const secs = (seconds % 60).toString().padStart(2, '0');
    return `${mins}:${secs}`;
}

function formatDate(dateStr) {
    const date = new Date(dateStr + 'T00:00:00');
    return date.toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric'
    });
}

function getTodayIndex() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const start = new Date('2027-01-01T00:00:00');
    const diffDays = Math.floor((today - start) / (1000 * 60 * 60 * 24));
    return Math.max(0, Math.min(6, diffDays));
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

// ========================================
// TIMER LOGIC
// ========================================
function startTimer(seconds, onTick, onComplete) {
    State.timer.remaining = seconds;
    State.timer.total = seconds;
    State.timer.isRunning = true;
    State.timer.onTick = onTick;
    State.timer.onComplete = onComplete;

    updateTimerDisplay();

    State.timer.interval = setInterval(() => {
        State.timer.remaining--;
        updateTimerDisplay();
        if (State.timer.onTick) State.timer.onTick(State.timer.remaining);

        if (State.timer.remaining <= 0) {
            stopTimer();
            if (State.timer.onComplete) State.timer.onComplete();
            playCompletionSound();
        }
    }, 1000);
}

function stopTimer() {
    if (State.timer.interval) {
        clearInterval(State.timer.interval);
        State.timer.interval = null;
    }
    State.timer.isRunning = false;
}

function resetTimer() {
    stopTimer();
    State.timer.remaining = State.timer.total;
    updateTimerDisplay();
}

function updateTimerDisplay() {
    const display = $('#timerDisplay');
    if (display) display.textContent = formatTime(State.timer.remaining);
}

function playCompletionSound() {
    if (!State.settings.soundEnabled) return;
    try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = 880;
        osc.type = 'sine';
        gain.gain.setValueAtTime(0.1, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
        osc.start(ctx.currentTime);
        osc.stop(ctx.currentTime + 0.5);
    } catch (e) {
        // Silent fail
    }
}

// ========================================
// RENDER FUNCTIONS
// ========================================
function renderDayTabs() {
    const nav = $('#dayNav');
    const bottomNav = $('#bottomNav');
    if (!nav || !State.program) return;

    const todayIndex = getTodayIndex();

    State.program.schedule.forEach((day, index) => {
        const isActive = index === State.currentDayIndex;
        const isCompleted = State.completedDays.has(index);
        const isToday = index === todayIndex;

        const tab = document.createElement('button');
        tab.className = `day-tab ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''} ${isToday ? 'today' : ''}`;
        tab.dataset.dayIndex = index;
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', isActive);
        tab.setAttribute('aria-label', `Day ${day.day}: ${day.focus}`);
        tab.innerHTML = `
            <span class="day-tab-number">Day ${day.day}</span>
            <span class="day-tab-label">${day.focus.split(' ')[0]}</span>
            ${isCompleted ? '<span class="day-tab-check" aria-hidden="true"></span>' : ''}
        `;
        tab.addEventListener('click', () => switchDay(index));
        nav.appendChild(tab);

        // Bottom nav tab
        const bottomTab = document.createElement('button');
        bottomTab.className = `bottom-nav-tab ${isActive ? 'active' : ''} ${isCompleted ? 'completed' : ''}`;
        bottomTab.dataset.dayIndex = index;
        bottomTab.setAttribute('role', 'tab');
        bottomTab.innerHTML = `
            <span class="bottom-nav-tab-number">${day.day}</span>
            <span class="bottom-nav-tab-label">${day.dayName.slice(0,3)}</span>
        `;
        bottomTab.addEventListener('click', () => switchDay(index));
        bottomNav.appendChild(bottomTab);
    });

    // Scroll active into view
    const activeTab = nav.querySelector('.day-tab.active');
    if (activeTab) activeTab.scrollIntoView({ behavior: 'smooth', inline: 'center' });
}

function updateDayTabs() {
    const todayIndex = getTodayIndex();
    $$('.day-tab, .bottom-nav-tab').forEach((tab, idx) => {
        const dayIdx = parseInt(tab.dataset.dayIndex, 10);
        const isActive = dayIdx === State.currentDayIndex;
        const isCompleted = State.completedDays.has(dayIdx);
        const isToday = dayIdx === todayIndex;

        tab.classList.toggle('active', isActive);
        tab.classList.toggle('completed', isCompleted);
        tab.setAttribute('aria-selected', isActive);
        if (tab.classList.contains('day-tab')) {
            const check = tab.querySelector('.day-tab-check');
            if (check) check.style.display = isCompleted ? 'block' : 'none';
        }
    });
}

function updateProgressRing() {
    const totalDays = State.program?.schedule?.length || 7;
    const completed = State.completedDays.size;
    const percent = completed / totalDays;
    const circumference = 2 * Math.PI * 26; // r=26
    const offset = circumference * (1 - percent);

    const circle = $('#progressCircle');
    const text = $('#progressText');
    if (circle) circle.style.strokeDashoffset = offset;
    if (text) text.textContent = `${completed}/${totalDays}`;
}

function updateCurrentDateDisplay() {
    const display = $('#currentDate');
    if (!display || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (day) {
        display.textContent = `${day.dayName}, ${formatDate(day.date)}`;
    }
}

function renderDayContent() {
    const main = $('#mainContent');
    if (!main || !State.program) return;

    const day = State.program.schedule[State.currentDayIndex];
    if (!day) {
        main.innerHTML = '<div class="empty-state"><p>No workout data</p></div>';
        return;
    }

    const dayCompleted = State.completedDays.has(State.currentDayIndex);
    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const completedExercises = day.sections.flatMap(s => s.exercises)
        .filter(ex => State.completedExercises.has(`${State.currentDayIndex}_${ex.id}`)).length;

    main.innerHTML = `
        <header class="day-header">
            <div class="day-title-group">
                <span class="day-badge">Day ${day.day} • ${day.dayName}</span>
                <h2 class="day-title">${day.focus}</h2>
                <p class="day-focus">${day.estimatedDurationMinutes} min estimated</p>
            </div>
            <div class="day-meta">
                <div class="meta-item">
                    <span>📅</span>
                    <strong>${day.date}</strong>
                </div>
                <div class="meta-item">
                    <span>✅</span>
                    <strong>${completedExercises}/${totalExercises}</strong> exercises
                </div>
                ${dayCompleted ? '<span class="day-complete-badge">✅ Day Complete</span>' : ''}
            </div>
        </header>

        ${day.sections.map(section => renderSection(section, day.day - 1)).join('')}

        ${!dayCompleted ? `
            <button class="btn btn-primary btn-lg complete-day-btn" style="width:100%; margin-top: var(--space-lg);" id="completeDayBtn">
                ✅ Mark Day Complete
            </button>
        ` : ''}
    `;

    // Add event listeners
    $$('.exercise-card-header').forEach(header => {
        header.addEventListener('click', (e) => {
            if (e.target.closest('.btn-icon, .exercise-rest-btn')) return;
            const card = header.closest('.exercise-card');
            card.classList.toggle('expanded');
        });
    });

    $$('.exercise-rest-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const seconds = parseInt(btn.dataset.restSeconds, 10);
            const label = btn.dataset.restLabel || 'Rest';
            openTimerModal(seconds, label);
        });
    });

    $$('.btn-icon[data-exercise-id]').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleExerciseComplete(btn.dataset.exerciseId, btn);
        });
    });

    $$('.exercise-name').forEach(nameEl => {
        nameEl.addEventListener('click', (e) => {
            if (e.target.closest('.exercise-card-header')) return;
            const card = nameEl.closest('.exercise-card');
            const exerciseId = card.dataset.exerciseId;
            const dayIdx = State.currentDayIndex;
            const exercise = findExercise(dayIdx, exerciseId);
            if (exercise) openExerciseModal(exercise);
        });
    });

    const completeBtn = $('#completeDayBtn');
    if (completeBtn) {
        completeBtn.addEventListener('click', markDayComplete);
    }

    // Check for auto-complete (all exercises done)
    if (completedExercises === totalExercises && totalExercises > 0 && !dayCompleted) {
        setTimeout(() => showCelebration(day), 500);
    }
}

function renderSection(section, dayIndex) {
    const exercisesHtml = section.exercises.map((ex, idx) => renderExerciseCard(ex, dayIndex, idx + 1)).join('');

    return `
        <section class="section" data-section-id="${section.id}">
            <header class="section-header">
                <h3 class="section-title">
                    <span class="section-icon" aria-hidden="true">${section.icon}</span>
                    ${section.name}
                </h3>
                <span class="exercise-count">${section.exercises.length} exercises • ~${section.durationMinutes} min</span>
            </header>
            <div class="exercise-list">
                ${exercisesHtml}
            </div>
        </section>
    `;
}

function renderExerciseCard(exercise, dayIndex, number) {
    const exerciseKey = `${dayIndex}_${exercise.id}`;
    const isCompleted = State.completedExercises.has(exerciseKey);
    const hasRest = exercise.restSeconds && exercise.restSeconds > 0;
    const restLabel = exercise.durationSeconds
        ? `Hold: ${formatTime(exercise.durationSeconds)}`
        : `Rest: ${formatTime(exercise.restSeconds)}`;

    return `
        <article class="exercise-card ${isCompleted ? 'completed' : ''}" data-exercise-id="${exercise.id}">
            <header class="exercise-card-header">
                <div class="exercise-main">
                    <span class="exercise-number">${number}.</span>
                    <div class="exercise-info">
                        <h4 class="exercise-name">${exercise.name}</h4>
                        <div class="exercise-meta-row">
                            <span class="exercise-sets-reps">${exercise.sets}</span>
                            ${exercise.muscleGroup ? `<span class="exercise-muscle">${exercise.muscleGroup}</span>` : ''}
                        </div>
                    </div>
                </div>
                <div class="exercise-actions">
                    ${hasRest ? `
                        <button class="exercise-rest-btn" data-rest-seconds="${exercise.restSeconds}" data-rest-label="${exercise.name} - Rest" aria-label="Start rest timer for ${exercise.name}">
                            ⏱ ${formatTime(exercise.restSeconds)}
                        </button>
                    ` : ''}
                    <button class="btn-icon ${isCompleted ? 'completed' : ''}" data-exercise-id="${exerciseKey}" aria-label="${isCompleted ? 'Mark incomplete' : 'Mark complete'}" aria-pressed="${isCompleted}">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>
                    </button>
                    <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
                </div>
            </header>
            <div class="exercise-detail-panel" aria-hidden="true">
                <div class="detail-row">
                    <span class="detail-label">Sets & Reps</span>
                    <span class="detail-value">${exercise.sets}</span>
                </div>
                ${exercise.reps ? `
                <div class="detail-row">
                    <span class="detail-label">Target Reps</span>
                    <span class="detail-value">${exercise.reps}</span>
                </div>
                ` : ''}
                ${exercise.durationSeconds ? `
                <div class="detail-row">
                    <span class="detail-label">Duration</span>
                    <span class="detail-value">${formatTime(exercise.durationSeconds)}</span>
                </div>
                ` : ''}
                ${exercise.restSeconds ? `
                <div class="detail-row">
                    <span class="detail-label">Rest Between Sets</span>
                    <span class="detail-value">${formatTime(exercise.restSeconds)}</span>
                </div>
                ` : ''}
                <div class="detail-row">
                    <span class="detail-label">Muscle Group</span>
                    <span class="detail-value">${exercise.muscleGroup}</span>
                </div>
                <div class="detail-description">${exercise.description}</div>
                ${exercise.notes ? `
                <div class="detail-notes">
                    <svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                    <span>${exercise.notes}</span>
                </div>
                ` : ''}
            </div>
        </article>
    `;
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
    const isCompleted = State.completedExercises.has(exerciseKey);

    if (isCompleted) {
        State.completedExercises.delete(exerciseKey);
        btn.classList.remove('completed');
        btn.setAttribute('aria-pressed', 'false');
        btn.querySelector('svg').innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';
    } else {
        State.completedExercises.add(exerciseKey);
        btn.classList.add('completed');
        btn.setAttribute('aria-pressed', 'true');
        btn.querySelector('svg').innerHTML = '<polyline points="20 6 9 17 4 12"></polyline>';
    }

    saveToStorage('completedExercises', [...State.completedExercises]);
    renderDayContent();
    updateProgressForCurrentDay();
}

function updateProgressForCurrentDay() {
    const day = State.program.schedule[State.currentDayIndex];
    if (!day) return;

    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const completedExercises = day.sections.flatMap(s => s.exercises)
        .filter(ex => State.completedExercises.has(`${State.currentDayIndex}_${ex.id}`)).length;

    // Update the meta display
    const metaEl = $('.meta-item strong');
    if (metaEl) metaEl.textContent = `${completedExercises}/${totalExercises}`;

    // Check for day completion
    if (completedExercises === totalExercises && totalExercises > 0) {
        if (!State.completedDays.has(State.currentDayIndex)) {
            setTimeout(() => showCelebration(day), 500);
        }
    }
}

function switchDay(dayIndex) {
    if (dayIndex < 0 || dayIndex >= State.program.schedule.length) return;
    State.currentDayIndex = dayIndex;
    updateDayTabs();
    updateCurrentDateDisplay();
    renderDayContent();
    closeAllModals();
}

function markDayComplete() {
    State.completedDays.add(State.currentDayIndex);
    saveToStorage('completedDays', [...State.completedDays]);
    updateDayTabs();
    updateProgressRing();
    renderDayContent();
    showCelebration(State.program.schedule[State.currentDayIndex]);
}

// ========================================
// MODALS
// ========================================
function openTimerModal(seconds, label) {
    const modal = $('#timerModal');
    const title = $('#timerTitle');
    const presets = $('#timerPresets');

    if (!modal) return;

    State.timer.total = seconds;
    State.timer.remaining = seconds;

    title.textContent = label;
    updateTimerDisplay();

    // Create preset buttons
    const presetTimes = [30, 60, 90, 120, 180, 240, 300];
    presets.innerHTML = presetTimes.map(t => `
        <button class="timer-preset-btn ${t === seconds ? 'active' : ''}" data-seconds="${t}" aria-label="${formatTime(t)} rest">
            ${formatTime(t)}
        </button>
    `).join('');

    $$('#timerPresets .timer-preset-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            $$('#timerPresets .timer-preset-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            const secs = parseInt(btn.dataset.seconds, 10);
            resetTimer();
            State.timer.total = secs;
            State.timer.remaining = secs;
            updateTimerDisplay();
        });
    });

    $('#timerStart').onclick = () => startTimer(State.timer.remaining, null, () => {
        // Timer completed - could add vibration
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    });
    $('#timerPause').onclick = () => State.timer.isRunning ? stopTimer() : startTimer(State.timer.remaining, null, null);
    $('#timerReset').onclick = resetTimer;
    $('#closeTimer').onclick = () => { stopTimer(); closeModal('timerModal'); };

    modal.hidden = false;
    // Focus management
    setTimeout(() => $('#timerStart')?.focus(), 100);
}

function openExerciseModal(exercise) {
    const modal = $('#exerciseModal');
    const title = $('#exerciseModalTitle');
    const content = $('#exerciseDetailContent');

    if (!modal) return;

    title.textContent = exercise.name;
    content.innerHTML = `
        <div class="exercise-detail" style="padding: 0;">
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);">
                <span class="detail-label">Sets & Reps</span>
                <span class="detail-value">${exercise.sets}</span>
            </div>
            ${exercise.reps ? `
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);">
                <span class="detail-label">Target Reps</span>
                <span class="detail-value">${exercise.reps}</span>
            </div>
            ` : ''}
            ${exercise.durationSeconds ? `
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);">
                <span class="detail-label">Duration</span>
                <span class="detail-value">${formatTime(exercise.durationSeconds)}</span>
            </div>
            ` : ''}
            ${exercise.restSeconds ? `
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);">
                <span class="detail-label">Rest Between Sets</span>
                <span class="detail-value">${formatTime(exercise.restSeconds)}</span>
            </div>
            ` : ''}
            <div class="detail-row" style="padding: var(--space-md) 0; border-bottom: 1px solid var(--border-primary);">
                <span class="detail-label">Muscle Group</span>
                <span class="detail-value">${exercise.muscleGroup}</span>
            </div>
            <div class="detail-description" style="padding: var(--space-lg) 0; border: none;">${exercise.description}</div>
            ${exercise.notes ? `
            <div class="detail-notes" style="margin-top: var(--space-lg);">
                <svg class="detail-notes-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                <span>${exercise.notes}</span>
            </div>
            ` : ''}
            ${exercise.restSeconds ? `
            <button class="btn btn-primary" style="width:100%; margin-top: var(--space-lg);" id="startRestFromModal">
                ⏱ Start Rest Timer (${formatTime(exercise.restSeconds)})
            </button>
            ` : ''}
        </div>
    `;

    const startRestBtn = $('#startRestFromModal');
    if (startRestBtn) {
        startRestBtn.onclick = () => {
            closeModal('exerciseModal');
            openTimerModal(exercise.restSeconds, `${exercise.name} - Rest`);
        };
    }

    $('#closeExerciseModal').onclick = () => closeModal('exerciseModal');
    modal.hidden = false;
    setTimeout(() => $('#closeExerciseModal')?.focus(), 100);
}

function showCelebration(day) {
    const modal = $('#celebrationModal');
    const message = $('#celebrationMessage');
    const stats = $('#celebrationStats');

    if (!modal) return;

    const totalExercises = day.sections.flatMap(s => s.exercises).length;
    const totalMinutes = day.sections.reduce((sum, s) => sum + s.durationMinutes, 0);

    message.textContent = `You crushed ${day.focus}!`;
    stats.innerHTML = `
        <div class="celebration-stat">
            <span class="celebration-stat-value">${totalExercises}</span>
            <span class="celebration-stat-label">Exercises</span>
        </div>
        <div class="celebration-stat">
            <span class="celebration-stat-value">${totalMinutes}</span>
            <span class="celebration-stat-label">Minutes</span>
        </div>
    `;

    $('#celebrationClose').onclick = () => {
        closeModal('celebrationModal');
        markDayComplete();
    };

    modal.hidden = false;
    if (navigator.vibrate) navigator.vibrate([100, 50, 100, 50, 200]);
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
// KEYBOARD NAVIGATION
// ========================================
function handleKeydown(e) {
    // Don't interfere with input fields
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;

    // Modal ESC to close
    if (e.key === 'Escape') {
        closeAllModals();
        return;
    }

    // Left/Right arrows for day navigation (when not in modal)
    if (!document.querySelector('.modal-overlay:not([hidden])')) {
        if (e.key === 'ArrowLeft' && State.currentDayIndex > 0) {
            switchDay(State.currentDayIndex - 1);
        } else if (e.key === 'ArrowRight' && State.currentDayIndex < State.program.schedule.length - 1) {
            switchDay(State.currentDayIndex + 1);
        }
    }

    // Space to toggle exercise (when focused on exercise card)
    if (e.key === ' ' || e.key === 'Enter') {
        const focused = document.activeElement;
        if (focused?.classList.contains('btn-icon') && focused.dataset.exerciseId) {
            e.preventDefault();
            toggleExerciseComplete(focused.dataset.exerciseId, focused);
        }
    }
}

// ========================================
// INITIALIZATION
// ========================================
async function init() {
    // Cache DOM
    DOM.mainContent = $('#mainContent');
    DOM.dayNav = $('#dayNav');
    DOM.bottomNav = $('#bottomNav');

    // Load saved state
    State.completedExercises = new Set(loadFromStorage('completedExercises', []));
    State.completedDays = new Set(loadFromStorage('completedDays', []));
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

    // Determine starting day (today or last incomplete)
    const todayIndex = getTodayIndex();
    let startDay = todayIndex;

    // Find first incomplete day from today backwards
    for (let i = todayIndex; i >= 0; i--) {
        if (!State.completedDays.has(i)) {
            startDay = i;
            break;
        }
    }
    // If all past days complete, start at today
    if (State.completedDays.size >= todayIndex + 1) {
        startDay = todayIndex;
    }

    State.currentDayIndex = startDay;

    // Initial render
    renderDayTabs();
    updateDayTabs();
    updateCurrentDateDisplay();
    updateProgressRing();
    renderDayContent();

    // Event listeners
    document.addEventListener('keydown', handleKeydown);

    // Close modals on overlay click
    $$('.modal-overlay').forEach(overlay => {
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) closeAllModals();
        });
    });

    // Service Worker registration for offline (optional)
    if ('serviceWorker' in navigator) {
        try {
            await navigator.serviceWorker.register('/sw.js');
        } catch (e) {
            // SW optional
        }
    }

    console.log('🥊 Fighter Workout System initialized');
    console.log(`📅 Starting at Day ${State.currentDayIndex + 1}: ${State.program.schedule[State.currentDayIndex].focus}`);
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
window.FighterWorkout = {
    State,
    switchDay,
    getState: () => State
};