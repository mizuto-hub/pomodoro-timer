/* =============================================
   ポモドーロタイマー — JavaScript
   ============================================= */

'use strict';

// ── SVG グラデーションを動的に追加 ──
(function injectGradients() {
  const svg = document.querySelector('.timer-ring');
  const defs = svg.querySelector('defs');

  const shortGrad = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
  shortGrad.setAttribute('id', 'ringGradientShort');
  shortGrad.setAttribute('x1', '0%');
  shortGrad.setAttribute('y1', '0%');
  shortGrad.setAttribute('x2', '100%');
  shortGrad.setAttribute('y2', '100%');
  shortGrad.innerHTML = `
    <stop offset="0%" style="stop-color:#22d3ee"/>
    <stop offset="100%" style="stop-color:#6366f1"/>
  `;

  const longGrad = document.createElementNS('http://www.w3.org/2000/svg', 'linearGradient');
  longGrad.setAttribute('id', 'ringGradientLong');
  longGrad.setAttribute('x1', '0%');
  longGrad.setAttribute('y1', '0%');
  longGrad.setAttribute('x2', '100%');
  longGrad.setAttribute('y2', '100%');
  longGrad.innerHTML = `
    <stop offset="0%" style="stop-color:#a855f7"/>
    <stop offset="100%" style="stop-color:#3b82f6"/>
  `;

  defs.appendChild(shortGrad);
  defs.appendChild(longGrad);
})();

// ── 定数 ──
const MODES = {
  pomodoro: { label: 'ポモドーロ',  time: 25 * 60, statusRunning: '集中中…',   statusPause: '一時停止',  statusReady: '準備完了' },
  short:    { label: '短い休憩',    time:  5 * 60, statusRunning: '休憩中…',   statusPause: '一時停止',  statusReady: '準備完了' },
  long:     { label: '長い休憩',    time: 15 * 60, statusRunning: '休憩中…',   statusPause: '一時停止',  statusReady: '準備完了' },
};

const RING_CIRCUMFERENCE = 2 * Math.PI * 120; // r=120

// ── 状態 ──
let currentMode   = 'pomodoro';
let totalSeconds  = MODES.pomodoro.time;
let remaining     = totalSeconds;
let isRunning     = false;
let tickInterval  = null;
let sessionCount  = 0;
let completedPomodoros = 0;
let totalFocusMinutes  = 0;
let streak             = 0;
let lastCompletedDate  = null;

// ── DOM ──
const timerDisplay    = document.getElementById('timerDisplay');
const timerStatus     = document.getElementById('timerStatus');
const ringProgress    = document.getElementById('ringProgress');
const btnStartPause   = document.getElementById('btnStartPause');
const btnReset        = document.getElementById('btnReset');
const btnSkip         = document.getElementById('btnSkip');
const sessionCount_el = document.getElementById('sessionCount');
const statCompleted   = document.getElementById('statCompleted');
const statFocusTime   = document.getElementById('statFocusTime');
const statStreak      = document.getElementById('statStreak');
const completionOverlay = document.getElementById('completionOverlay');
const completionTitle   = document.getElementById('completionTitle');
const completionMessage = document.getElementById('completionMessage');
const completionEmoji   = document.getElementById('completionEmoji');
const completionBtn     = document.getElementById('completionBtn');
const taskInput         = document.getElementById('taskInput');
const taskAddBtn        = document.getElementById('taskAddBtn');
const taskList          = document.getElementById('taskList');
const iconPlay          = btnStartPause.querySelector('.icon-play');
const iconPause         = btnStartPause.querySelector('.icon-pause');

// ── Audio Context (Web Audio API) ──
let audioCtx = null;

function getAudioCtx() {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }
  return audioCtx;
}

function playBeep(frequency = 880, duration = 0.15, volume = 0.4, delay = 0) {
  const ctx = getAudioCtx();
  const oscillator = ctx.createOscillator();
  const gainNode   = ctx.createGain();

  oscillator.connect(gainNode);
  gainNode.connect(ctx.destination);

  oscillator.type      = 'sine';
  oscillator.frequency.value = frequency;
  gainNode.gain.setValueAtTime(0, ctx.currentTime + delay);
  gainNode.gain.linearRampToValueAtTime(volume, ctx.currentTime + delay + 0.01);
  gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + duration);

  oscillator.start(ctx.currentTime + delay);
  oscillator.stop(ctx.currentTime + delay + duration + 0.05);
}

function playStartSound() {
  playBeep(660, 0.1, 0.3, 0);
  playBeep(880, 0.1, 0.3, 0.12);
}

function playCompleteSound() {
  // 明るい完了チャイム
  playBeep(523, 0.2, 0.4, 0);
  playBeep(659, 0.2, 0.4, 0.2);
  playBeep(784, 0.2, 0.4, 0.4);
  playBeep(1047, 0.4, 0.5, 0.65);
}

function playTickSound() {
  playBeep(1200, 0.03, 0.05, 0);
}

// ── タイマーフォーマット ──
function formatTime(seconds) {
  const m = Math.floor(seconds / 60).toString().padStart(2, '0');
  const s = (seconds % 60).toString().padStart(2, '0');
  return `${m}:${s}`;
}

// ── リングを更新 ──
function updateRing(remainingSeconds, totalSec) {
  const progress = remainingSeconds / totalSec;
  const offset   = RING_CIRCUMFERENCE * (1 - progress);
  ringProgress.style.strokeDashoffset = offset.toFixed(2);
}

// ── 表示を更新 ──
function updateDisplay() {
  timerDisplay.textContent = formatTime(remaining);
  document.title = `${formatTime(remaining)} — ${MODES[currentMode].label}`;
  updateRing(remaining, totalSeconds);
}

// ── 統計を更新 ──
function updateStats() {
  statCompleted.textContent = completedPomodoros;
  const h = Math.floor(totalFocusMinutes / 60);
  const m = totalFocusMinutes % 60;
  statFocusTime.textContent = h > 0 ? `${h}h${m}m` : `${m}m`;
  statStreak.textContent    = streak;
  sessionCount_el.textContent = sessionCount;
}

// ── モードを切り替え ──
function setMode(mode, autoStart = false) {
  if (isRunning) stopTimer();

  currentMode  = mode;
  totalSeconds = MODES[mode].time;
  remaining    = totalSeconds;

  // ボタンのアクティブ状態
  document.querySelectorAll('.mode-btn').forEach(btn => {
    const isActive = btn.dataset.mode === mode;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });

  // body クラスでカラーテーマ切替
  document.body.classList.remove('mode-short', 'mode-long', 'mode-pomodoro');
  if (mode !== 'pomodoro') document.body.classList.add(`mode-${mode}`);

  // SVGグラデーション切替
  const grad = mode === 'short'
    ? 'url(#ringGradientShort)'
    : mode === 'long'
    ? 'url(#ringGradientLong)'
    : 'url(#ringGradient)';
  ringProgress.setAttribute('stroke', grad);

  timerStatus.textContent = MODES[mode].statusReady;
  updateDisplay();
  setPlayIcon(false);

  if (autoStart) startTimer();
}

// ── タイマー開始 ──
function startTimer() {
  if (isRunning) return;
  isRunning = true;
  document.body.classList.add('running');
  timerStatus.textContent = MODES[currentMode].statusRunning;
  setPlayIcon(true);
  playStartSound();

  tickInterval = setInterval(() => {
    if (remaining <= 0) {
      onTimerComplete();
      return;
    }
    remaining--;
    updateDisplay();

    // 残り5秒でカウントダウン音
    if (remaining <= 5 && remaining > 0) {
      playTickSound();
    }
  }, 1000);
}

// ── タイマー停止 ──
function stopTimer() {
  if (!isRunning) return;
  isRunning = false;
  document.body.classList.remove('running');
  clearInterval(tickInterval);
  tickInterval = null;
  timerStatus.textContent = MODES[currentMode].statusPause;
  setPlayIcon(false);
}

// ── タイマー完了 ──
function onTimerComplete() {
  stopTimer();
  remaining = 0;
  updateDisplay();
  playCompleteSound();

  if (currentMode === 'pomodoro') {
    completedPomodoros++;
    sessionCount++;
    totalFocusMinutes += Math.floor(MODES.pomodoro.time / 60);

    // 連続記録
    const today = new Date().toDateString();
    if (lastCompletedDate === today) {
      streak++;
    } else if (lastCompletedDate !== new Date(Date.now() - 86400000).toDateString()) {
      streak = 1;
    } else {
      streak++;
    }
    lastCompletedDate = today;
    updateStats();

    // 4セット後は長い休憩を提案
    const nextMode = (completedPomodoros % 4 === 0) ? 'long' : 'short';
    showCompletion(
      '🎉',
      'お疲れ様でした！',
      nextMode === 'long'
        ? `${completedPomodoros}回完了！長い休憩を取りましょう。`
        : '集中セッション完了！短い休憩を取りましょう。',
      nextMode
    );
  } else {
    const emoji = currentMode === 'short' ? '✨' : '🌟';
    showCompletion(
      emoji,
      '休憩終了！',
      'リフレッシュできましたか？次のポモドーロを始めましょう！',
      'pomodoro'
    );
  }
}

// ── 完了オーバーレイ表示 ──
function showCompletion(emoji, title, message, nextMode) {
  completionEmoji.textContent   = emoji;
  completionTitle.textContent   = title;
  completionMessage.textContent = message;
  completionOverlay.classList.remove('hidden');
  completionOverlay.dataset.nextMode = nextMode;
}

// ── リセット ──
function resetTimer() {
  stopTimer();
  remaining = totalSeconds;
  timerStatus.textContent = MODES[currentMode].statusReady;
  updateDisplay();
}

// ── アイコン切り替え ──
function setPlayIcon(playing) {
  iconPlay.classList.toggle('hidden', playing);
  iconPause.classList.toggle('hidden', !playing);
}

// ── タスク管理 ──
function addTask(text) {
  const trimmed = text.trim();
  if (!trimmed) return;

  const li = document.createElement('li');
  li.className = 'task-item';
  li.setAttribute('role', 'listitem');

  const checkbox = document.createElement('button');
  checkbox.className = 'task-checkbox';
  checkbox.setAttribute('aria-label', 'タスクを完了にする');

  const taskText = document.createElement('span');
  taskText.className = 'task-text';
  taskText.textContent = trimmed;

  const deleteBtn = document.createElement('button');
  deleteBtn.className = 'task-delete';
  deleteBtn.setAttribute('aria-label', 'タスクを削除');
  deleteBtn.innerHTML = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round">
      <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
    </svg>
  `;

  checkbox.addEventListener('click', () => {
    const done = checkbox.classList.toggle('checked');
    li.classList.toggle('done', done);
    checkbox.setAttribute('aria-label', done ? 'タスクを未完了にする' : 'タスクを完了にする');
  });

  deleteBtn.addEventListener('click', () => {
    li.style.animation = 'taskSlideIn 0.2s reverse ease-in forwards';
    setTimeout(() => li.remove(), 180);
  });

  li.appendChild(checkbox);
  li.appendChild(taskText);
  li.appendChild(deleteBtn);
  taskList.appendChild(li);

  taskInput.value = '';
  taskInput.focus();
}

// ── イベントリスナー ──

// スタート/一時停止
btnStartPause.addEventListener('click', () => {
  if (isRunning) {
    stopTimer();
  } else {
    startTimer();
  }
});

// リセット
btnReset.addEventListener('click', () => {
  resetTimer();
});

// スキップ
btnSkip.addEventListener('click', () => {
  stopTimer();
  remaining = 0;
  onTimerComplete();
});

// モード切替
document.querySelectorAll('.mode-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    setMode(btn.dataset.mode);
  });
});

// 完了オーバーレイ
completionBtn.addEventListener('click', () => {
  const nextMode = completionOverlay.dataset.nextMode || 'pomodoro';
  completionOverlay.classList.add('hidden');
  setMode(nextMode, true);
});

// オーバーレイ外クリックで閉じる
completionOverlay.addEventListener('click', (e) => {
  if (e.target === completionOverlay) {
    const nextMode = completionOverlay.dataset.nextMode || 'pomodoro';
    completionOverlay.classList.add('hidden');
    setMode(nextMode);
  }
});

// タスク追加
taskAddBtn.addEventListener('click', () => {
  addTask(taskInput.value);
});

taskInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    addTask(taskInput.value);
  }
});

// キーボードショートカット
document.addEventListener('keydown', (e) => {
  // タスク入力中は無視
  if (document.activeElement === taskInput) return;

  switch (e.code) {
    case 'Space':
      e.preventDefault();
      if (isRunning) stopTimer(); else startTimer();
      break;
    case 'KeyR':
      resetTimer();
      break;
    case 'Digit1':
      setMode('pomodoro');
      break;
    case 'Digit2':
      setMode('short');
      break;
    case 'Digit3':
      setMode('long');
      break;
  }
});

// ── 初期化 ──
updateDisplay();
updateStats();
