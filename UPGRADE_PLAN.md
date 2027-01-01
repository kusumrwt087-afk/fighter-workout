# Fighter Workout v3.0 — Senior Engineer + S&C Coach Upgrade Plan

## Executive Summary
Transform the app from a "daily workout viewer" into a **periodized, adaptive training system** that a 14-year-old returning fighter can follow for 12+ months without burnout, plateaus, or data loss. Every change preserves existing user data (History, Calendar, Settings, Readiness, Bodyweight, Pain logs).

---

## 1. Long-Term Periodization (No Plateaus)

### 1.1 Mesocycle Architecture (4-week blocks)
```
Block 1 (Weeks 1-4):  BASE CONDITIONING   — Volume focus, technique mastery, work capacity
Block 2 (Weeks 5-8):  FIGHT POWER/SPEED   — Intensity focus, explosive power, fight-specific conditioning
Block 3 (Weeks 9-12): PEAK/TAPER          — Peak performance, sharpening, reduced volume
Block 4 (Week 13):    DELLOAD/TEST        — 50% volume, testing, transition to next macrocycle
```
**Repeatable** — After Block 4, user chooses: **Repeat** (same block), **Advance** (next block), or **Deload** (recovery week).

### 1.2 Data Model Additions
```js
State.periodization = {
    currentBlock: 1,           // 1=Base, 2=Power, 3=Peak, 4=Deload
    currentWeekInBlock: 1,     // 1-4
    blockHistory: [],          // [{block, week, startDate, endDate, completed, notes}]
    autoDeloadEnabled: true,   // Auto-insert deload every 4th week
    progressionMode: 'auto'    // 'auto' | 'manual'
};
```

### 1.3 Exercise Scaling per Block
| Exercise Category | Base (Block 1) | Power (Block 2) | Peak (Block 3) | Deload (Block 4) |
|-------------------|----------------|-----------------|----------------|------------------|
| Pull-ups/Chin-ups | 3×8-10, tempo  | 4×6-8, explosive| 5×5, weighted  | 2×8, bodyweight  |
| Push-ups          | 3×10-12, std   | 3×8-10, plyo    | 4×6-8, advanced| 2×10, incline    |
| Bulgarian Split   | 3×10-12/leg    | 3×8-10/leg, jump| 4×6-8/leg, wgt | 2×10/leg, bodywt |
| Conditioning      | 5min EMOM      | 5×3min rounds   | 6×3min, max    | 3×2min, light    |

### 1.4 Readiness-Based Auto-Scaling
- **Low readiness** (avg < 4): -30% volume, swap power→technique, add mobility
- **Moderate** (4-6): -15% volume, keep intensity
- **Good** (6-8): As programmed
- **Primed** (8+): +1 set on main lifts, optional challenge set

---

## 2. Adherence & Habit Retention

### 2.1 Weekly Consistency Targets (Replace Rigid Streaks)
```js
State.adherence = {
    weeklyTargetSessions: 4,     // 4/6 training days (rest day = day 4 or 7)
    minEffectiveDose: true,      // Enable 10-min rescue workouts
    rescueWorkouts: [            // Pre-defined 10-min sessions
        { id: 'rescue1', name: 'Upper Rescue', exercises: [...] },
        { id: 'rescue2', name: 'Lower Rescue', exercises: [...] },
        { id: 'rescue3', name: 'Core + Mobility', exercises: [...] }
    ],
    streakType: 'weekly',        // 'daily' | 'weekly' | 'flexible'
    currentWeekSessions: 0,
    weekStartDate: null
};
```

### 2.2 Rest-Day Logging (Not Just "Skip")
- Log rest day with **reason**: "Planned recovery", "Life conflict", "Illness/injury", "Low readiness"
- Counts toward weekly consistency (planned rest = ✅)
- Shows in Calendar as distinct from "missed"

### 2.3 Post-Session Data Capture
After marking day complete → prompt for:
- **Session RPE** (1-10 overall)
- **Joint flags** (quick multi-select: knee, shoulder, elbow, back, hip, ankle, wrist)
- **Sleep quality** (1-10) — feeds next day's readiness
- **Notes** (free text, voice-to-text friendly)
- Stores in `sessionHistory` with timestamp

### 2.4 Timer Cues → Next Session Adjustments
- Rest timer completions logged per exercise
- Round/EMOM/Interval completion rates stored
- History view shows "Last rest: 90s → Next: 100s" progression hints

---

## 3. Data Safety & Portability

### 3.1 Schema-Versioned State (IndexedDB + localStorage Fallback)
```js
const STORAGE_VERSION = 3;  // Increment on breaking changes
const STATE_SCHEMA = {
    version: 3,
    migratedFrom: null,      // Track migration path
    keys: [
        'completedExercises', 'completedDays', 'exerciseLogs',
        'sessionHistory', 'bodyweightLogs', 'painLogs',
        'readinessLogs', 'settings', 'periodization', 'adherence'
    ]
};
```

### 3.2 Non-Destructive Migrations (v1→v2→v3)
```js
const migrations = {
    2: (state) => { /* Add periodization, adherence */ },
    3: (state) => { /* Add blockHistory, session RPE, joint flags */ }
};
// Run on init: while (state.version < STORAGE_VERSION) migrations[state.version+1](state)
```

### 3.3 One-Tap Backup/Restore
- **Export JSON**: Full state + schema version + export timestamp
- **Import JSON**: Validates schema, merges non-destructively, shows diff preview
- **Export CSV**: Session history (date, week, day, exercise, sets, reps, weight, RPE, rest, jointFlags)
- **Auto-backup**: Weekly to localStorage key `fighter_backup_${week}` (last 4 weeks)

### 3.4 Device Sync Ready
- Export includes `deviceId` (random UUID on first init)
- Import detects conflicts (same date, different data) → shows merge UI

---

## 4. Service Worker & Release Hygiene

### 4.1 Clean Cache Versioning
```js
const CACHE_NAME = 'fighter-workout-v5';  // Bump on every deploy
const CACHE_STRATEGIES = {
    html: 'network-first',      // Always fresh HTML
    assets: 'cache-first',      // Fast static assets
    data: 'stale-while-revalidate'  // JSON data
};
```

### 4.2 Update Notification (Non-Intrusive)
```js
// SW detects new version → postMessage to client
// Client shows toast: "🔄 New version ready — Tap to reload"
// Auto-hides after 10s, persists in Settings → "Update Available"
```

### 4.3 Error Boundary + Fallback UI
```js
// index.html: <div id="app-root">...</div>
// app.js: window.addEventListener('error', handleGlobalError)
// If init() throws → show #error-fallback with "Retry" button + error details
// Never blank screen — always show something actionable
```

### 4.4 Obsolete Cache Cleanup
- On activate: delete all caches != `CACHE_NAME`
- Also delete `fighter-workout-*` prefixed caches older than 2 versions

---

## File-by-File Diff Plan

### `index.html`
- Add `#error-fallback` container (hidden by default)
- Add `#update-toast` container (hidden by default)
- Add `data-app-version` attribute for SW communication
- Add rescue workout modal markup
- Add session completion modal (RPE, joint flags, notes)
- Add periodization control UI in Settings

### `assets/css/style.css`
- Error fallback styles (centered, high contrast, retry button)
- Update toast styles (bottom, slide-in, auto-dismiss)
- Periodization block indicator (color-coded badge in header)
- Weekly consistency ring (replaces daily streak)
- Rescue workout card styles
- Session completion modal styles
- Block progression visual (4-week progress bar)

### `assets/js/app.js` — Major Modules

#### A. State & Storage Layer (lines 1-250)
- Add `periodization`, `adherence`, `sessionHistory` enrichment
- Add `STORAGE_VERSION`, `migrations`, `migrateState()`
- Replace `saveToStorage`/`loadFromStorage` with `StorageManager` class (IndexedDB + localStorage)
- Add `exportState()`, `importState()`, `exportCSV()`, `autoBackup()`

#### B. Periodization Engine (new module ~200 lines)
- `getCurrentBlock()`, `getBlockConfig(block)`, `advanceBlock()`
- `scaleExerciseForBlock(exercise, block)`, `getDeloadConfig()`
- `applyReadinessScaling(dayPlan, readinessScore)`

#### C. Adherence System (new module ~150 lines)
- `checkWeeklyConsistency()`, `logRestDay(reason)`, `getRescueWorkout(type)`
- `computeWeeklyTarget()`, `sessionCompletePrompt()`

#### D. Enhanced Init & Error Boundary (lines 2950+)
- Wrap `init()` in try/catch → show `#error-fallback` on failure
- Register SW message listener for update notifications
- Run migrations before loading program data

#### E. UI Rendering Updates
- `renderTodayView()`: Show block badge, weekly consistency, rescue workout button
- `renderCalendarView()`: Color-code by block, show rest-day reasons
- `renderHistoryView()`: Session RPE, joint flags, CSV export button
- `renderSettingsView()`: Periodization controls, backup/restore, data management

#### F. New Modals
- `showRescueWorkoutModal()`, `showSessionCompleteModal()`, `showPeriodizationModal()`
- `showUpdateToast()`, `showErrorFallback()`

### `sw.js` — Complete Rewrite
```js
// v5: Network-first HTML, Cache-first assets, Stale-while-revalidate data
// Update detection → postMessage('update-available')
// Skip waiting on user click → clients.claim()
// Comprehensive error handling in fetch handlers
// Cache version cleanup on activate
```

### `manifest.json`
- Update version to "3.0"
- Add shortcut for "Rescue Workout"

### `assets/data/workout.json`
- Add `blockConfig` object with per-block exercise modifications
- Add `rescueWorkouts` array
- Keep backward compatible (existing schedule unchanged)

---

## Migration Test Checklist

| Scenario | Steps | Expected |
|----------|-------|----------|
| **Fresh Install** | 1. Clear site data 2. Open app 3. Complete Day 1 | No errors, defaults v3 schema, block=1, week=1 |
| **v4 → v5 Upgrade** | 1. Load v4 data in localStorage 2. Deploy v5 3. Open app | Migrations run, periodization=Block1, adherence enabled, no data loss |
| **Offline Mode** | 1. Load app online 2. Disconnect network 3. Navigate all tabs 4. Log workout 5. Reconnect | All views work, data queues, syncs on reconnect |
| **GitHub Pages Subpath** | 1. Deploy to `/fighter-workout/` 2. Open via `https://user.github.io/fighter-workout/` 3. Add to homescreen 4. Open PWA | All relative paths resolve, SW registers, manifests works |
| **Backup/Restore** | 1. Export JSON 2. Clear data 3. Import JSON | Full state restored, schema version correct |
| **CSV Export** | 1. Complete 3 sessions 2. Export CSV 3. Open in Sheets | Columns: Date,Week,Day,Exercise,Sets,Reps,Weight,RPE,Rest,JointFlags |
| **Update Notification** | 1. Deploy v5.1 (bump CACHE_NAME) 2. Keep v5 tab open 3. Wait for SW update | Toast appears, click reloads, new version active |
| **Error Boundary** | 1. Inject `throw new Error('test')` in init 2. Reload | #error-fallback shows, "Retry" button works |

---

## Implementation Order (Safe, Incremental)

1. **Storage Layer + Migrations** (foundation, no UI changes)
2. **Periodization Engine** (logic only, gated behind flag)
3. **Adherence System** (logic only)
4. **Enhanced Init + Error Boundary** (safety net)
5. **SW v5 + Update Toast** (release hygiene)
6. **UI Integration** (Today, Calendar, History, Settings)
7. **New Modals** (Rescue, Session Complete, Periodization)
8. **Backup/Restore + CSV** (data portability)
9. **workout.json enhancements** (block configs, rescue workouts)
10. **Full Integration Test** (checklist above)

---

## Risk Mitigation

| Risk | Mitigation |
|------|------------|
| Migration corrupts data | Dry-run migration in console first; backup auto-created before migrate |
| SW serves stale HTML | Network-first for navigate requests; version check on load |
| Block scaling breaks existing schedule | Default block=1 matches current program; opt-in for blocks 2-4 |
| CSV export too large | Stream write; limit to last 52 weeks |
| Mobile PWA blank screen | Error boundary catches all; fallback UI always renders |

---

## Success Metrics (Post-Launch)
- **Zero console errors** on fresh/upgrade/offline
- **<2s TTI** on 3G mobile
- **100% data retention** across v4→v5 upgrade (verified by test suite)
- **Weekly consistency ≥80%** for active users (proxy for adherence)
- **<1% crash rate** (error boundary catches all)

---

*Plan authored by Senior Frontend Engineer + Combat-Sports S&C Coach*  
*Target: Fighter Workout v3.0 — "The 12-Month System"*