import { state } from './state.js';

let audioCtx = null;
let alarmIntervalId = null;
let chimeCount = 0;
let listenersBound = false;

function ensureAudioContext() {
  if (!audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) {
      audioCtx = new Ctx();
    }
  }
  return audioCtx;
}

export async function unlockAudio() {
  const isNew = !audioCtx;
  const ctx = ensureAudioContext();
  if (!ctx) return 'unsupported';
  if (ctx.state === 'running') {
    if (isNew) updateAudioPillUI();
    return 'running';
  }
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch (_) {
      // Ignore browser autoplay block until real gesture
    }
  }
  updateAudioPillUI();
  return ctx.state;
}

export function playTwoToneChime() {
  const ctx = ensureAudioContext();
  if (!ctx || ctx.state !== 'running') return false;

  const now = ctx.currentTime;
  const tones = [
    { freq: 880, start: 0, dur: 0.18 },
    { freq: 660, start: 0.22, dur: 0.22 }
  ];

  for (const t of tones) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(t.freq, now + t.start);
    gain.gain.setValueAtTime(0.001, now + t.start);
    gain.gain.exponentialRampToValueAtTime(0.22, now + t.start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, now + t.start + t.dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + t.start);
    osc.stop(now + t.start + t.dur + 0.02);
  }
  chimeCount += 1;
  return true;
}

export function syncAlarmSound(activeUnackedAlarms) {
  const hasActive = Array.isArray(activeUnackedAlarms) && activeUnackedAlarms.length > 0;
  if (hasActive && !state.audioMutedLocally) {
    if (!alarmIntervalId) {
      playTwoToneChime();
      alarmIntervalId = setInterval(() => {
        if (!state.audioMutedLocally) {
          playTwoToneChime();
        }
      }, 3000);
    }
  } else if (alarmIntervalId) {
    clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  updateAudioPillUI();
}

export function setAudioMutedLocally(muted) {
  state.audioMutedLocally = Boolean(muted);
  if (state.audioMutedLocally && alarmIntervalId) {
    clearInterval(alarmIntervalId);
    alarmIntervalId = null;
  }
  updateAudioPillUI();
}

export function updateAudioPillUI() {
  const pill = document.getElementById('audioStatusBtn');
  if (!pill) return;

  if (state.audioMutedLocally) {
    pill.textContent = 'Suara Dimatikan Sementara';
    pill.className = 'btn btn-audio-pill muted';
    return;
  }

  if (audioCtx && audioCtx.state === 'running') {
    pill.textContent = 'Suara Alarm: Aktif';
    pill.className = 'btn btn-audio-pill';
  } else {
    pill.textContent = 'Aktifkan Suara Alarm';
    pill.className = 'btn btn-audio-pill suspended';
  }
}

export function bindGlobalAudioUnlock() {
  if (listenersBound) return;
  listenersBound = true;

  const gestureHandler = () => {
    unlockAudio();
  };

  window.addEventListener('pointerdown', gestureHandler, { passive: true });
  window.addEventListener('keydown', gestureHandler, { passive: true });
  window.addEventListener('click', gestureHandler, { passive: true });

  const pill = document.getElementById('audioStatusBtn');
  if (pill) {
    pill.addEventListener('click', async () => {
      if (state.audioMutedLocally) {
        setAudioMutedLocally(false);
        const activeAlarms = (state.alarms || []).filter((a) => a.status === 'aktif');
        syncAlarmSound(activeAlarms);
      }
      await unlockAudio();
      playTwoToneChime();
    });
  }

  const testBtn = document.getElementById('testAudioBtn');
  if (testBtn) {
    testBtn.addEventListener('click', async () => {
      await unlockAudio();
      playTwoToneChime();
    });
  }

  window.__vaxchainAudio = {
    getState: () => (audioCtx ? audioCtx.state : 'uninitialized'),
    getChimeCount: () => chimeCount,
    isLoopRunning: () => Boolean(alarmIntervalId),
    unlockAudio
  };

  updateAudioPillUI();
}
