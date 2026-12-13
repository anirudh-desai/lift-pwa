/* =============================================
   LIFT — Active Workout Session
   ============================================= */

let _restTimerInterval = null;
let _restTimerSeconds = 90;
let _sessionState = null; // { workoutId, workoutName, exerciseBlocks: [...] }

let _sevenMinState = null;
let _sevenMinInterval = null;

async function renderHomeView() {
  setPageTitle('LIFT');
  showBack(false);

  // Restore draft from IndexedDB if session was lost (e.g. page refresh)
  if (!_sessionState) {
    const draft = await getActiveDraft();
    if (draft) _sessionState = draft;
  }

  const content = document.getElementById('main-content');
  content.innerHTML = '';

  const hero = document.createElement('div');
  hero.className = 'home-hero';
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning.' : hour < 17 ? 'Good afternoon.' : 'Good evening.';
  hero.innerHTML = `
    <div class="home-greeting">${greeting}</div>
    <div class="home-subtitle">What are we doing today?</div>
  `;
  content.appendChild(hero);

  // Quick-launch preset cards (shown only when no active session)
  if (!_sessionState) {
    const presets = [
      { settingKey: 'sevenMinWorkoutId', icon: '⚡', label: '7-Minute Workout', meta: '12 exercises · no equipment needed' },
      { settingKey: 'postPartumWorkoutId', icon: '🌸', label: 'Post-Partum 7 Min Workout', meta: '12 exercises · low impact · core-safe' },
    ];
    for (const preset of presets) {
      const card = document.createElement('div');
      card.className = 'seven-min-launch-card';
      card.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px">
          <div style="font-size:26px;line-height:1">${preset.icon}</div>
          <div>
            <div style="font-weight:600;font-size:15px">${escapeHTML(preset.label)}</div>
            <div style="font-size:12px;color:var(--text-3);margin-top:2px">${escapeHTML(preset.meta)}</div>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" onclick="startSevenMinWorkout('${escapeAttr(preset.settingKey)}')">Launch</button>
      `;
      content.appendChild(card);
    }
  }

  // Active session resume card
  if (_sessionState) {
    let totalSets = 0, completedSets = 0;
    for (const block of _sessionState.exerciseBlocks) {
      if (block.type === 'superset') {
        totalSets += block.targetSets;
        for (let i = 0; i < block.targetSets; i++) {
          if (block.exercises.every(ex => ex.sets[i] && ex.sets[i].completed)) completedSets++;
        }
      } else {
        totalSets += block.sets.length;
        completedSets += block.sets.filter(s => s.completed).length;
      }
    }
    const resumeCard = document.createElement('div');
    resumeCard.className = 'active-session-card';
    resumeCard.innerHTML = `
      <div class="active-session-label">⚡ Workout In Progress</div>
      <div class="active-session-name">${escapeHTML(_sessionState.workoutName)}</div>
      <div class="active-session-meta">${completedSets} / ${totalSets} sets completed</div>
      <div style="display:flex;flex-direction:column;gap:8px">
        <button class="btn btn-primary btn-full" onclick="resumeSession()">Resume Workout</button>
        <button class="btn btn-danger btn-full" onclick="confirmAbortSession()">Abandon Workout</button>
      </div>
    `;
    content.appendChild(resumeCard);
    return;
  }

  // Next workout from active program
  const next = await getNextWorkoutInProgram();
  if (next && next.workout) {
    const card = document.createElement('div');
    card.className = 'next-workout-card';
    const normalized = normalizeWorkoutItems(next.workout);
    const exCount = countItemsExercises(normalized.items || []);
    card.innerHTML = `
      <div class="next-workout-label">▸ Next Up</div>
      <div class="next-workout-name">${escapeHTML(next.workout.name)}</div>
      <div class="next-workout-meta">${exCount} exercise${exCount !== 1 ? 's' : ''} · ${next.program.name}</div>
      <button class="btn btn-primary btn-full" onclick="startSession(${next.workout.id}, true)">Start Workout</button>
    `;
    content.appendChild(card);
  }

  // All workouts to select from
  const workouts = await getAllWorkouts();
  if (workouts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.innerHTML = `
      <div class="empty-state-icon">⚡</div>
      <div class="empty-state-title">No workouts yet</div>
      <div class="empty-state-text">Build workouts in the Workouts tab to get started</div>
    `;
    content.appendChild(empty);
    return;
  }

  const nextWorkoutId = next && next.workout ? next.workout.id : null;

  // If there's an active program, show only its workouts in program order (deduplicated)
  let workoutsToShow = workouts;
  let sectionTitle = 'All Workouts';
  if (next && next.program && next.program.workoutIds) {
    const seen = new Set();
    workoutsToShow = next.program.workoutIds
      .filter(id => !seen.has(id) && seen.add(id))
      .map(id => workouts.find(w => w.id === id))
      .filter(Boolean);
    sectionTitle = next.program.name;
  }

  const sectionHeader = document.createElement('div');
  sectionHeader.className = 'section-header';
  sectionHeader.innerHTML = `<span class="section-title">${escapeHTML(sectionTitle)}</span>`;
  content.appendChild(sectionHeader);

  const grid = document.createElement('div');
  grid.className = 'workout-select-grid';

  workoutsToShow.forEach(w => {
    const isNext = w.id === nextWorkoutId;
    const normalized = normalizeWorkoutItems(w);
    const exCount = countItemsExercises(normalized.items || []);
    const item = document.createElement('div');
    item.className = `workout-select-item ${isNext ? 'next-up' : ''}`;
    item.innerHTML = `
      <div>
        <div class="workout-select-item-name">${escapeHTML(w.name)}</div>
        <div class="workout-select-item-meta">${exCount} exercise${exCount !== 1 ? 's' : ''}</div>
      </div>
      ${isNext ? '<span class="next-badge">NEXT</span>' : '<span style="color:var(--text-3);font-size:18px">›</span>'}
    `;
    item.addEventListener('click', () => startSession(w.id, isNext));
    grid.appendChild(item);
  });

  content.appendChild(grid);
}

async function startSession(workoutId, isScheduled = false) {
  if (!isScheduled) {
    await anchorProgramToWorkout(workoutId);
  }

  const rawWorkout = await getWorkout(workoutId);
  if (!rawWorkout) return;
  const workout = normalizeWorkoutItems(rawWorkout);

  _restTimerSeconds = await getSetting('restTimer', 90);

  const exerciseBlocks = [];

  for (const item of (workout.items || [])) {
    if (item.type === 'exercise') {
      const ex = await getExercise(item.exerciseId);
      if (!ex) continue;
      const lastLog = await getLastExerciseLog(item.exerciseId);
      const sets = Array.from({ length: item.targetSets || 3 }, () => ({ reps: '', weight: '', time: '', completed: false }));
      exerciseBlocks.push({
        type: 'exercise',
        exerciseId: item.exerciseId,
        exercise: ex,
        targetSets: item.targetSets || 3,
        sets,
        flagNext: false,
        lastLog
      });
    } else if (item.type === 'superset') {
      const exercises = [];
      for (const exItem of (item.exercises || [])) {
        const ex = await getExercise(exItem.exerciseId);
        if (!ex) continue;
        const lastLog = await getLastExerciseLog(exItem.exerciseId);
        const sets = Array.from({ length: item.targetSets || 3 }, () => ({ reps: '', weight: '', time: '', completed: false }));
        exercises.push({
          exerciseId: exItem.exerciseId,
          exercise: ex,
          sets,
          flagNext: false,
          lastLog
        });
      }
      if (exercises.length > 0) {
        exerciseBlocks.push({ type: 'superset', targetSets: item.targetSets || 3, exercises });
      }
    }
  }

  _sessionState = { workoutId, workoutName: workout.name, exerciseBlocks };
  await saveActiveDraft(_sessionState);
  renderSessionView();
}

async function renderSessionView() {
  if (!_sessionState) return;
  setPageTitle(_sessionState.workoutName.toUpperCase());
  showBack(true, confirmAbortSession);

  const notesCollapsed = await getSetting('notesCollapsed', false);

  const content = document.getElementById('main-content');
  content.innerHTML = '';

  _sessionState.exerciseBlocks.forEach((block, blockIdx) => {
    if (block.type === 'superset') {
      content.appendChild(buildSupersetBlock(block, blockIdx, notesCollapsed));
    } else {
      content.appendChild(buildStandaloneExerciseBlock(block, blockIdx, notesCollapsed));
    }
  });

  const bottomComplete = document.createElement('div');
  bottomComplete.style.cssText = 'padding: 16px; display: flex; flex-direction: column; gap: 10px;';
  bottomComplete.innerHTML = `
    <button class="btn btn-success btn-full btn-lg" onclick="confirmCompleteWorkout()">Mark Workout Complete ✓</button>
    <button class="btn btn-danger btn-full" onclick="confirmAbortSession()">Abandon Workout</button>
  `;
  content.appendChild(bottomComplete);
}

function buildStandaloneExerciseBlock(block, blockIdx, notesCollapsed = false) {
  const exBlock = document.createElement('div');
  exBlock.className = 'session-exercise-block animate-in';
  exBlock.id = `ex-block-${blockIdx}`;

  const exHeader = document.createElement('div');
  exHeader.className = 'session-exercise-header';

  const nameEl = document.createElement('div');
  nameEl.className = 'session-exercise-name';
  if (block.flagNext) {
    const flag = document.createElement('span');
    flag.className = 'flag-icon';
    flag.title = 'Increase weight/reps this session';
    flag.textContent = '🟠';
    nameEl.appendChild(flag);
  }
  nameEl.appendChild(document.createTextNode(block.exercise.name));
  exHeader.appendChild(nameEl);

  if (block.lastLog) {
    const lastSummary = document.createElement('div');
    lastSummary.style.cssText = 'font-size:11px;color:var(--text-3)';
    lastSummary.textContent = `Last: ${summariseLastLog(block.lastLog.sets || [], block.exercise.measurements)}`;
    exHeader.appendChild(lastSummary);
  }
  exBlock.appendChild(exHeader);

  exBlock.appendChild(buildNotesBar(block.exercise, blockIdx, null, notesCollapsed));

  block.sets.forEach((set, setIdx) => {
    exBlock.appendChild(buildSetRow(block, blockIdx, setIdx));
  });

  const flagRow = document.createElement('div');
  flagRow.className = 'session-exercise-checkbox';
  flagRow.innerHTML = `
    <input type="checkbox" id="flag-${blockIdx}" ${block.flagNext ? 'checked' : ''} onchange="updateFlagNext(${blockIdx}, this.checked)">
    <label for="flag-${blockIdx}" style="cursor:pointer">Flag for increment next session 🟠</label>
  `;
  exBlock.appendChild(flagRow);

  return exBlock;
}

function buildSupersetBlock(block, blockIdx, notesCollapsed = false) {
  const container = document.createElement('div');
  container.className = 'session-superset-block animate-in';
  container.id = `ex-block-${blockIdx}`;

  const header = document.createElement('div');
  header.className = 'session-superset-header';
  header.innerHTML = `<span class="session-superset-label">Superset</span>`;
  container.appendChild(header);

  // Notes per exercise within the superset (shown once, above rounds)
  block.exercises.forEach((exBlock, exIdx) => {
    container.appendChild(buildNotesBar(exBlock.exercise, blockIdx, exIdx, notesCollapsed));
  });

  for (let roundIdx = 0; roundIdx < block.targetSets; roundIdx++) {
    container.appendChild(buildSupersetRound(block, blockIdx, roundIdx));
  }

  // Flag checkboxes, one per exercise
  const flagSection = document.createElement('div');
  flagSection.className = 'session-superset-flags';
  block.exercises.forEach((exBlock, exIdx) => {
    const flagRow = document.createElement('div');
    flagRow.className = 'session-exercise-checkbox';
    flagRow.innerHTML = `
      <input type="checkbox" id="flag-${blockIdx}-${exIdx}" ${exBlock.flagNext ? 'checked' : ''}
        onchange="updateSupersetFlagNext(${blockIdx}, ${exIdx}, this.checked)">
      <label for="flag-${blockIdx}-${exIdx}" style="cursor:pointer">
        Flag ${escapeHTML(exBlock.exercise.name)} 🟠
      </label>
    `;
    flagSection.appendChild(flagRow);
  });
  container.appendChild(flagSection);

  return container;
}

function buildSupersetRound(block, blockIdx, roundIdx) {
  const roundComplete = block.exercises.every(ex => ex.sets[roundIdx] && ex.sets[roundIdx].completed);

  const round = document.createElement('div');
  round.className = `superset-round ${roundComplete ? 'completed' : ''}`;
  round.id = `superset-round-${blockIdx}-${roundIdx}`;

  const roundHeader = document.createElement('div');
  roundHeader.className = 'superset-round-header';
  roundHeader.textContent = `Round ${roundIdx + 1}`;
  round.appendChild(roundHeader);

  block.exercises.forEach((exBlock, exIdx) => {
    const set = exBlock.sets[roundIdx];
    const lastSets = exBlock.lastLog ? (exBlock.lastLog.sets || []) : [];
    const lastSet = lastSets[roundIdx] || null;
    const measurements = exBlock.exercise.measurements || [];

    // Mini exercise header with name and last session summary
    const exHeader = document.createElement('div');
    exHeader.className = 'superset-ex-mini-header';
    if (exBlock.flagNext) {
      exHeader.appendChild(document.createTextNode('🟠 '));
    }
    exHeader.appendChild(document.createTextNode(exBlock.exercise.name));
    if (exBlock.lastLog) {
      const lastSummary = document.createElement('span');
      lastSummary.style.cssText = 'font-size:10px;color:var(--text-3);margin-left:6px';
      lastSummary.textContent = `Last: ${summariseLastLog(exBlock.lastLog.sets || [], measurements)}`;
      exHeader.appendChild(lastSummary);
    }
    round.appendChild(exHeader);

    // Input row (no individual complete button — shared at round level)
    const inputRow = document.createElement('div');
    inputRow.className = `session-set-row ${roundComplete ? 'completed' : ''}`;
    inputRow.style.cssText = 'border-bottom:none;padding-bottom:4px';

    const setNum = document.createElement('div');
    setNum.className = 'set-number';
    setNum.textContent = roundIdx + 1;
    inputRow.appendChild(setNum);

    const inputs = document.createElement('div');
    inputs.className = 'set-inputs';

    measurements.forEach(m => {
      const group = document.createElement('div');
      group.className = 'set-input-group';
      let labelText = m;
      if (m === 'weight') labelText = exBlock.exercise.unit || 'kg';
      if (m === 'time') labelText = 'sec';
      group.innerHTML = `<span class="set-input-label">${labelText}</span>`;

      const input = document.createElement('input');
      input.className = 'set-input';
      input.type = 'number';
      input.min = '0';
      input.inputMode = 'decimal';
      input.value = set ? (set[m] || '') : '';
      input.placeholder = lastSet && lastSet[m] ? lastSet[m] : '—';
      input.disabled = roundComplete;
      input.addEventListener('change', e => {
        _sessionState.exerciseBlocks[blockIdx].exercises[exIdx].sets[roundIdx][m] = e.target.value;
        saveActiveDraft(_sessionState);
      });
      group.appendChild(input);

      if (lastSet && lastSet[m]) {
        const prev = document.createElement('div');
        prev.className = 'set-prev';
        prev.textContent = `prev: ${lastSet[m]}`;
        group.appendChild(prev);
      }

      inputs.appendChild(group);
    });

    inputRow.appendChild(inputs);
    round.appendChild(inputRow);
  });

  // Shared mark complete button for this round
  const completeRow = document.createElement('div');
  completeRow.className = 'superset-round-complete-row';
  const completeBtn = document.createElement('button');
  completeBtn.className = `complete-btn ${roundComplete ? 'done' : ''}`;
  completeBtn.textContent = roundComplete ? '✓' : '○';
  completeBtn.addEventListener('click', () => toggleSupersetRound(blockIdx, roundIdx));
  completeRow.appendChild(completeBtn);
  round.appendChild(completeRow);

  return round;
}

async function toggleSupersetRound(blockIdx, roundIdx) {
  const block = _sessionState.exerciseBlocks[blockIdx];
  const wasComplete = block.exercises.every(ex => ex.sets[roundIdx] && ex.sets[roundIdx].completed);
  const newComplete = !wasComplete;

  for (const ex of block.exercises) {
    if (ex.sets[roundIdx]) ex.sets[roundIdx].completed = newComplete;
  }

  const roundEl = document.getElementById(`superset-round-${blockIdx}-${roundIdx}`);
  if (roundEl) roundEl.replaceWith(buildSupersetRound(block, blockIdx, roundIdx));

  saveActiveDraft(_sessionState);

  if (newComplete) {
    const timerEnabled = await getSetting('timerEnabled', true);
    if (timerEnabled) startRestTimer();
  }
}

function updateSupersetFlagNext(blockIdx, exIdx, value) {
  _sessionState.exerciseBlocks[blockIdx].exercises[exIdx].flagNext = value;
  saveActiveDraft(_sessionState);
}

function buildSetRow(block, blockIdx, setIdx) {
  const set = block.sets[setIdx];
  const lastSets = block.lastLog ? (block.lastLog.sets || []) : [];
  const lastSet = lastSets[setIdx] || null;
  const measurements = block.exercise.measurements || [];

  const row = document.createElement('div');
  row.className = `session-set-row ${set.completed ? 'completed' : ''}`;
  row.id = `set-row-${blockIdx}-${setIdx}`;

  const setNum = document.createElement('div');
  setNum.className = 'set-number';
  setNum.textContent = setIdx + 1;
  row.appendChild(setNum);

  const inputs = document.createElement('div');
  inputs.className = 'set-inputs';

  measurements.forEach(m => {
    const group = document.createElement('div');
    group.className = 'set-input-group';

    let labelText = m;
    if (m === 'weight') labelText = block.exercise.unit || 'kg';
    if (m === 'time') labelText = 'sec';

    group.innerHTML = `<span class="set-input-label">${labelText}</span>`;

    const input = document.createElement('input');
    input.className = 'set-input';
    input.type = 'number';
    input.min = '0';
    input.inputMode = 'decimal';
    input.value = set[m] || '';
    input.placeholder = lastSet && lastSet[m] ? lastSet[m] : '—';
    input.disabled = set.completed;
    input.addEventListener('change', e => {
      _sessionState.exerciseBlocks[blockIdx].sets[setIdx][m] = e.target.value;
      saveActiveDraft(_sessionState);
    });
    group.appendChild(input);

    if (lastSet && lastSet[m]) {
      const prev = document.createElement('div');
      prev.className = 'set-prev';
      prev.textContent = `prev: ${lastSet[m]}`;
      group.appendChild(prev);
    }

    inputs.appendChild(group);
  });

  row.appendChild(inputs);

  const completeBtn = document.createElement('button');
  completeBtn.className = `complete-btn ${set.completed ? 'done' : ''}`;
  completeBtn.textContent = set.completed ? '✓' : '○';
  completeBtn.addEventListener('click', () => toggleSetComplete(blockIdx, setIdx));
  row.appendChild(completeBtn);

  return row;
}

async function toggleSetComplete(blockIdx, setIdx) {
  const block = _sessionState.exerciseBlocks[blockIdx];
  const set = block.sets[setIdx];
  set.completed = !set.completed;

  const row = document.getElementById(`set-row-${blockIdx}-${setIdx}`);
  if (row) row.replaceWith(buildSetRow(block, blockIdx, setIdx));

  saveActiveDraft(_sessionState);

  if (set.completed) {
    const timerEnabled = await getSetting('timerEnabled', true);
    if (timerEnabled) startRestTimer();
  }
}

function updateFlagNext(blockIdx, value) {
  _sessionState.exerciseBlocks[blockIdx].flagNext = value;
  saveActiveDraft(_sessionState);
}

function summariseLastLog(sets, measurements) {
  if (!sets || sets.length === 0) return 'no data';
  const completed = sets.filter(s => s.completed !== false);
  if (completed.length === 0) return 'no data';
  const first = completed[0];
  const parts = [];
  if (measurements.includes('weight') && first.weight) parts.push(`${first.weight}`);
  if (measurements.includes('reps') && first.reps) parts.push(`${first.reps} reps`);
  if (measurements.includes('time') && first.time) parts.push(`${first.time}s`);
  return `${parts.join(' × ')} × ${completed.length} sets`;
}

/* ---- Exercise Notes ---- */

// blockIdx = index in exerciseBlocks; exIdx = index within superset exercises (null for standalone)
function buildNotesBar(exercise, blockIdx, exIdx, collapsed = false) {
  const bar = document.createElement('div');
  bar.className = 'session-notes-bar';
  bar.id = exIdx !== null ? `notes-bar-${blockIdx}-${exIdx}` : `notes-bar-${blockIdx}`;

  const hasNotes = !!exercise.notes;

  if (collapsed && hasNotes) {
    bar.classList.add('collapsed');
    const toggle = document.createElement('button');
    toggle.className = 'session-notes-toggle';
    toggle.textContent = '📋 Show notes';
    toggle.addEventListener('click', () => {
      bar.classList.remove('collapsed');
      bar.innerHTML = '';
      renderNotesBarContent(bar, exercise, blockIdx, exIdx);
    });
    bar.appendChild(toggle);
  } else if (!hasNotes) {
    bar.classList.add('collapsed');
    const addBtn = document.createElement('button');
    addBtn.className = 'session-notes-toggle';
    addBtn.textContent = '+ Add note';
    addBtn.addEventListener('click', () => editExerciseNotes(exercise, blockIdx, exIdx));
    bar.appendChild(addBtn);
  } else {
    renderNotesBarContent(bar, exercise, blockIdx, exIdx);
  }

  return bar;
}

function renderNotesBarContent(bar, exercise, blockIdx, exIdx) {
  const text = document.createElement('span');
  text.className = 'session-notes-text';
  text.textContent = exercise.notes || '';
  bar.appendChild(text);

  const editBtn = document.createElement('button');
  editBtn.className = 'icon-btn';
  editBtn.style.cssText = 'flex-shrink:0;font-size:13px;padding:4px';
  editBtn.textContent = '✏️';
  editBtn.addEventListener('click', () => editExerciseNotes(exercise, blockIdx, exIdx));
  bar.appendChild(editBtn);
}

async function editExerciseNotes(exercise, blockIdx, exIdx) {
  showModal('Notes', async () => `
    <div class="input-group">
      <label class="input-label">${escapeHTML(exercise.name)}</label>
      <textarea id="session-notes-input" class="input" rows="4"
        placeholder="e.g. Keep back straight, neutral spine"
        style="resize:vertical">${escapeHTML(exercise.notes || '')}</textarea>
    </div>
  `, async () => {
    const notes = document.getElementById('session-notes-input').value.trim();

    // Persist to IndexedDB
    exercise.notes = notes;
    await saveExercise(exercise);

    // Update the notes bar in the DOM
    const barId = exIdx !== null ? `notes-bar-${blockIdx}-${exIdx}` : `notes-bar-${blockIdx}`;
    const existing = document.getElementById(barId);
    const notesCollapsed = await getSetting('notesCollapsed', false);
    const newBar = buildNotesBar(exercise, blockIdx, exIdx, notesCollapsed);
    if (existing) {
      existing.replaceWith(newBar);
    }

    return true;
  }, 'Save');
}

/* ---- Rest Timer ---- */
function startRestTimer() {
  const overlay = document.getElementById('rest-timer');
  const display = document.getElementById('rest-timer-display');
  overlay.classList.remove('hidden');

  let remaining = _restTimerSeconds;
  updateTimerDisplay(display, remaining);

  if (_restTimerInterval) clearInterval(_restTimerInterval);
  _restTimerInterval = setInterval(() => {
    remaining--;
    updateTimerDisplay(display, remaining);
    if (remaining <= 10) display.classList.add('warning');
    else display.classList.remove('warning');
    if (remaining <= 0) stopRestTimer();
  }, 1000);
}

function stopRestTimer() {
  if (_restTimerInterval) { clearInterval(_restTimerInterval); _restTimerInterval = null; }
  const overlay = document.getElementById('rest-timer');
  const display = document.getElementById('rest-timer-display');
  overlay.classList.add('hidden');
  display.classList.remove('warning');
}

function updateTimerDisplay(el, seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  el.textContent = `${m}:${s.toString().padStart(2, '0')}`;
}

document.addEventListener('DOMContentLoaded', () => {
  const skipBtn = document.getElementById('rest-timer-skip');
  if (skipBtn) skipBtn.addEventListener('click', stopRestTimer);
});

/* ---- Complete Workout ---- */
async function confirmCompleteWorkout() {
  let hasIncomplete = false;
  for (const block of _sessionState.exerciseBlocks) {
    if (block.type === 'superset') {
      for (let i = 0; i < block.targetSets; i++) {
        if (!block.exercises.every(ex => ex.sets[i] && ex.sets[i].completed)) {
          hasIncomplete = true;
          break;
        }
      }
    } else {
      for (const set of block.sets) {
        if (!set.completed) { hasIncomplete = true; break; }
      }
    }
    if (hasIncomplete) break;
  }

  if (hasIncomplete) {
    showModal('Incomplete Sets', async () => {
      return `<p style="color:var(--text-2);font-size:15px;line-height:1.5">Some sets haven't been marked as complete. Are you sure you want to finish this workout?</p>`;
    }, async () => {
      await finishWorkout();
      return true;
    }, 'Yes, Finish', 'btn-primary');
  } else {
    await finishWorkout();
  }
}

async function finishWorkout() {
  stopRestTimer();
  await clearActiveDraft();

  const now = Date.now();
  const sessionId = await saveSession({
    workoutId: _sessionState.workoutId,
    workoutName: _sessionState.workoutName,
    completedAt: now
  });

  for (const block of _sessionState.exerciseBlocks) {
    if (block.type === 'superset') {
      for (const exBlock of block.exercises) {
        await saveExerciseLog({ exerciseId: exBlock.exerciseId, sessionId, sets: exBlock.sets, flagNext: exBlock.flagNext });
        await pruneExerciseLogs(exBlock.exerciseId);
      }
    } else {
      await saveExerciseLog({ exerciseId: block.exerciseId, sessionId, sets: block.sets, flagNext: block.flagNext });
      await pruneExerciseLogs(block.exerciseId);
    }
  }

  await advanceProgramAfterWorkout(_sessionState.workoutId);
  _sessionState = null;
  showWorkoutCompleteScreen();
}

function showWorkoutCompleteScreen() {
  const screen = document.getElementById('workout-complete-screen');
  screen.classList.remove('hidden');

  setTimeout(() => {
    screen.classList.add('fade-out');
    setTimeout(() => {
      screen.classList.add('hidden');
      screen.classList.remove('fade-out');
      navigateTo('home');
    }, 600);
  }, 3000);
}

async function resumeSession() {
  if (!_sessionState) return;
  _restTimerSeconds = await getSetting('restTimer', 90);
  renderSessionView();
}

function confirmAbortSession() {
  showModal('Abort Workout', async () => {
    return `<p style="color:var(--text-2);font-size:15px;line-height:1.5">Abandon this session? Progress will not be saved.</p>`;
  }, async () => {
    stopRestTimer();
    await clearActiveDraft();
    _sessionState = null;
    renderHomeView();
    showBack(false);
    return true;
  }, 'Abandon', 'btn-danger');
}

/* =============================================
   7-Minute Workout
   ============================================= */

function cancelSevenMinIfActive() {
  if (_sevenMinInterval) {
    clearInterval(_sevenMinInterval);
    _sevenMinInterval = null;
  }
  _sevenMinState = null;
}

async function startSevenMinWorkout(settingKey = 'sevenMinWorkoutId') {
  const workoutId = await getSetting(settingKey);
  if (!workoutId) { showToast('Workout not set up'); return; }

  const workout = await getWorkout(workoutId);
  if (!workout) { showToast('Workout not found'); return; }

  const restDuration = await getSetting('sevenMinRest', 15);
  const normalized = normalizeWorkoutItems(workout);

  const exercises = [];
  for (const item of (normalized.items || [])) {
    if (item.type === 'exercise') {
      const ex = await getExercise(item.exerciseId);
      if (ex) exercises.push(ex);
    }
  }
  if (exercises.length === 0) { showToast('No exercises found'); return; }

  cancelSevenMinIfActive();

  _sevenMinState = {
    workoutId,
    exercises,
    currentIdx: -1,
    phase: 'countdown',
    timeLeft: 10,
    exerciseDuration: 30,
    restDuration,
    paused: false,
  };

  renderSevenMinView();
  _sevenMinInterval = setInterval(tickSevenMin, 1000);
}

function renderSevenMinView() {
  const s = _sevenMinState;
  if (!s) return;

  setPageTitle('7-MIN WORKOUT');
  showBack(true, confirmQuitSevenMin);

  let phaseLabel, mainText, nextText;

  if (s.phase === 'countdown') {
    phaseLabel = 'GET READY';
    mainText = s.exercises[0].name;
    nextText = null;
  } else if (s.phase === 'exercise') {
    phaseLabel = `EXERCISE ${s.currentIdx + 1} OF ${s.exercises.length}`;
    mainText = s.exercises[s.currentIdx].name;
    nextText = s.currentIdx < s.exercises.length - 1 ? s.exercises[s.currentIdx + 1].name : null;
  } else {
    phaseLabel = 'REST';
    mainText = 'REST';
    nextText = s.currentIdx + 1 < s.exercises.length ? s.exercises[s.currentIdx + 1].name : null;
  }

  const timerStr = s.timeLeft < 60 ? String(s.timeLeft) : `${Math.floor(s.timeLeft / 60)}:${(s.timeLeft % 60).toString().padStart(2, '0')}`;
  const isWarning = s.timeLeft <= 5;

  const completedCount = s.phase === 'exercise' ? s.currentIdx : (s.phase === 'rest' ? s.currentIdx + 1 : 0);
  const dots = s.exercises.map((_, i) => {
    const done = i < completedCount;
    const active = s.phase === 'exercise' && i === s.currentIdx;
    return `<span class="seven-min-dot ${done ? 'done' : ''} ${active ? 'active' : ''}"></span>`;
  }).join('');

  const content = document.getElementById('main-content');
  content.innerHTML = `
    <div class="seven-min-view">
      <div class="seven-min-phase-label">${escapeHTML(phaseLabel)}</div>
      <div class="seven-min-exercise-name">${escapeHTML(mainText)}</div>
      ${nextText ? `<div class="seven-min-next">Next: ${escapeHTML(nextText)}</div>` : '<div class="seven-min-next-placeholder"></div>'}
      <div class="seven-min-timer${isWarning ? ' warning' : ''}">${escapeHTML(timerStr)}</div>
      ${s.paused ? '<div style="font-size:11px;font-weight:700;letter-spacing:2px;color:var(--text-3);margin-top:-20px;margin-bottom:4px">PAUSED</div>' : '<div style="min-height:20px;margin-top:-20px;margin-bottom:4px"></div>'}
      <div class="seven-min-dots">${dots}</div>
      <div class="seven-min-controls">
        <button class="btn ${s.paused ? 'btn-primary' : 'btn-secondary'}" onclick="toggleSevenMinPause()">${s.paused ? 'Resume' : 'Pause'}</button>
        <button class="btn btn-secondary" onclick="skipSevenMinPhase()">Skip</button>
        <button class="btn btn-danger" onclick="confirmQuitSevenMin()">Quit</button>
      </div>
    </div>
  `;
}

function tickSevenMin() {
  const s = _sevenMinState;
  if (!s) { clearInterval(_sevenMinInterval); _sevenMinInterval = null; return; }

  s.timeLeft--;

  if (s.timeLeft <= 0) {
    if (s.phase === 'countdown') {
      s.phase = 'exercise';
      s.currentIdx = 0;
      s.timeLeft = s.exerciseDuration;
    } else if (s.phase === 'exercise') {
      if (s.currentIdx >= s.exercises.length - 1) {
        clearInterval(_sevenMinInterval);
        _sevenMinInterval = null;
        finishSevenMinWorkout();
        return;
      } else {
        s.phase = 'rest';
        s.timeLeft = s.restDuration;
      }
    } else {
      s.currentIdx++;
      s.phase = 'exercise';
      s.timeLeft = s.exerciseDuration;
    }
  }

  renderSevenMinView();
}

function toggleSevenMinPause() {
  const s = _sevenMinState;
  if (!s) return;
  if (s.paused) {
    s.paused = false;
    _sevenMinInterval = setInterval(tickSevenMin, 1000);
  } else {
    s.paused = true;
    clearInterval(_sevenMinInterval);
    _sevenMinInterval = null;
  }
  renderSevenMinView();
}

function skipSevenMinPhase() {
  const s = _sevenMinState;
  if (!s) return;
  s.paused = false;
  clearInterval(_sevenMinInterval);
  _sevenMinInterval = null;

  if (s.phase === 'countdown') {
    s.phase = 'exercise';
    s.currentIdx = 0;
    s.timeLeft = s.exerciseDuration;
  } else if (s.phase === 'exercise') {
    if (s.currentIdx >= s.exercises.length - 1) {
      finishSevenMinWorkout();
      return;
    } else {
      s.phase = 'rest';
      s.timeLeft = s.restDuration;
    }
  } else {
    s.currentIdx++;
    s.phase = 'exercise';
    s.timeLeft = s.exerciseDuration;
  }

  renderSevenMinView();
  _sevenMinInterval = setInterval(tickSevenMin, 1000);
}

function confirmQuitSevenMin() {
  showModal('Quit Workout', async () => {
    return `<p style="color:var(--text-2);font-size:15px;line-height:1.5">Quit the 7-minute workout? Progress will not be saved.</p>`;
  }, async () => {
    cancelSevenMinIfActive();
    navigateTo('home');
    return true;
  }, 'Quit', 'btn-danger');
}

async function finishSevenMinWorkout() {
  const s = _sevenMinState;
  _sevenMinState = null;
  clearInterval(_sevenMinInterval);
  _sevenMinInterval = null;

  const now = Date.now();
  const sessionId = await saveSession({
    workoutId: s.workoutId,
    workoutName: '7-Minute Workout',
    completedAt: now,
  });

  for (const ex of s.exercises) {
    await saveExerciseLog({
      exerciseId: ex.id,
      sessionId,
      sets: [{ time: s.exerciseDuration, completed: true }],
      flagNext: false,
    });
    await pruneExerciseLogs(ex.id);
  }

  showWorkoutCompleteScreen();
}
