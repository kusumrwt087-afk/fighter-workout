'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const app = fs.readFileSync(path.join(root, 'assets/js/app.js'), 'utf8');
const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const program = JSON.parse(fs.readFileSync(path.join(root, 'assets/data/workout.json'), 'utf8'));

function extractFunction(source, startMarker, endMarker) {
    const start = source.indexOf(startMarker);
    const end = source.indexOf(endMarker, start + startMarker.length);
    assert.notEqual(start, -1, 'function start marker must exist');
    assert.notEqual(end, -1, 'function end marker must exist');
    return source.slice(start, end);
}

test('program has a valid seven-day schedule and complete exercise records', () => {
    assert.equal(program.schedule.length, 7);
    for (const [dayIndex, day] of program.schedule.entries()) {
        assert.ok(Array.isArray(day.sections), 'day ' + dayIndex + ' has sections');
        const ids = new Set();
        for (const section of day.sections) {
            assert.ok(Array.isArray(section.exercises));
            for (const exercise of section.exercises) {
                assert.equal(typeof exercise.id, 'string');
                assert.ok(exercise.id.length > 0);
                assert.equal(typeof exercise.name, 'string');
                assert.ok(exercise.name.length > 0);
                assert.equal(typeof exercise.sets, 'string');
                assert.ok(exercise.sets.length > 0);
                assert.ok(!ids.has(exercise.id), 'duplicate exercise id on day ' + dayIndex + ': ' + exercise.id);
                ids.add(exercise.id);
            }
        }
    }
});

test('all configured exercise timers are understood by the actual timer helper', () => {
    const helper = extractFunction(app, 'function getExerciseTimerSetup(exercise) {', 'function renderExerciseCard');
    const getSetup = vm.runInNewContext(helper + '\ngetExerciseTimerSetup;');
    const timedExercises = program.schedule.flatMap(day => day.sections || [])
        .flatMap(section => section.exercises || [])
        .filter(exercise => exercise.timerType);

    assert.ok(timedExercises.length > 0, 'program must include configured timers');
    for (const exercise of timedExercises) {
        const setup = getSetup(exercise);
        if (exercise.timerType === 'rounds') {
            assert.equal(setup, null, 'round-based drills are not exposed by the conditioning timer launcher');
            continue;
        }
        assert.ok(setup, 'conditioning timer setup missing for ' + exercise.name);
        assert.ok(Number.isFinite(setup.duration) && setup.duration > 0);
        assert.ok(Number.isFinite(setup.config.rounds) && setup.config.rounds >= 1);
        assert.ok(Number.isFinite(setup.config.workSeconds) && setup.config.workSeconds > 0);
        assert.ok(Number.isFinite(setup.config.restSeconds) && setup.config.restSeconds >= 0);
    }
});

test('collection event handlers use querySelectorAll, not querySelector', () => {
    const broken = app.match(/(?<!\$)\$\(['"][^'"]+['"]\)\.forEach/g) || [];
    assert.deepEqual(broken, []);
    assert.match(app, /\$\$\('\.exercise-program-timer-btn'\)\.forEach/);
    assert.match(app, /\$\$\('\.exercise-rest-btn:not\(\.exercise-program-timer-btn\)'\)\.forEach/);
});

test('progress charts filter logs by the requested exercise progress key', () => {
    const fn = extractFunction(app, 'function getProgressData(progressKey) {', 'function findExerciseByProgressKey');
    const lookup = {
        pullups: { progressKey: 'pullups' },
        pushups: { progressKey: 'pushups' }
    };
    const State = {
        exerciseLogs: new Map([
            ['w1_d0_pullups', [{ reps: 5, week: 1 }]],
            ['w1_d0_pushups', [{ reps: 20, week: 1 }]]
        ])
    };
    const getData = vm.runInNewContext(fn + '\ngetProgressData;', {
        State,
        findExercise: (_day, id) => lookup[id] || null
    });
    const result = getData('pullups');
    assert.equal(result.length, 1);
    assert.equal(result[0].sets, 1);
    assert.equal(result[0].avgReps, 5);
    assert.equal(result[0].maxReps, 5);
});

test('history resolves exercise IDs from Map keys', () => {
    assert.match(app, /function findExerciseByLog\(log\)[\s\S]*?return findExercise\(dayIndex, log\.exerciseId\)/);
    assert.match(app, /exerciseId: parsed\[3\]/);
});

test('previous-session data excludes the current workout key', () => {
    const fn = extractFunction(app, 'function getPreviousExerciseSessions(exerciseKey) {', 'function getLastSessionSummary');
    assert.match(fn, /if \(key === exerciseKey\) return/);
    assert.match(fn, /date >= currentDate/);
    assert.match(fn, /sessions\.sort/);
});

test('timer pause and resume use a persistent elapsed-time baseline', () => {
    assert.match(app, /elapsedMs:\s*0/);
    assert.match(app, /timer\.elapsedMs\s*=\s*Math\.min\(timer\.targetDuration/);
    assert.match(app, /timer\.startTime\s*=\s*Date\.now\(\)\s*-\s*timer\.elapsedMs/);
    assert.match(app, /State\.timer\.elapsedMs \/ 1000 \/ total/);
});

test('backup import validates data and replaces stored state atomically', () => {
    assert.match(app, /\[2, 3\]\.includes\(data\.version\)/);
    assert.match(app, /Backup field "completedDays" must be an array of strings/);
    assert.match(app, /await StorageManager\.importFullState\(imported\)/);
    assert.match(app, /tx\.objectStore\('state'\)\.clear\(\)/);
});

test('reset waits for both storage backends and is asynchronous', () => {
    assert.match(app, /async function resetAllData\(\)/);
    assert.match(app, /await StorageManager\.clearAll\(\)/);
    assert.match(app, /tx\.objectStore\('backups'\)\.clear\(\)/);
});

test('day completion uses one validation path in list and guided modes', () => {
    assert.match(app, /function markDayComplete\(day\)[\s\S]*?incomplete\.length[\s\S]*?State\.completedDays\.add/);
    assert.match(app, /function finishWorkout\(\)[\s\S]*?markDayComplete\(day\)/);
});

test('readiness does not add extra workout volume', () => {
    const readiness = extractFunction(app, 'function applyReadinessScaling(dayPlan, readinessScore) {', '// Periodization controls');
    assert.doesNotMatch(readiness, /volumeMult\s*=\s*1\.1/);
    assert.doesNotMatch(readiness, /intensityMult/);
});

test('service-worker update checks only report a real waiting worker', () => {
    assert.match(sw, /return Boolean\(registration\.waiting\)/);
    assert.doesNotMatch(sw, /return !!reg;/);
    assert.match(sw, /fighter-workout-v8/);
    assert.equal((html.match(/serviceWorker\.register/g) || []).length, 0);
});
