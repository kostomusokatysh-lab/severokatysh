// =========================================================================
// === MODULE: CONFIG И СОХРАНЕНИЕ ПРОГРЕССА МЕЖДУ АКТАМИ ===
// =========================================================================
export const STORAGE_KEY = 'sever_okatysh_config_v1';
export const PROGRESS_STORAGE_KEY = 'sever_okatysh_progress_v1';

export const DEFAULT_CONFIG = {
  // Камера и управление
  mouseSensitivity: 1.0,
  invertY: false,
  fov: 74,

  // Калибровка тела
  colliderHeight: 1.78,
  eyeHeight: 1.65,
  crouchHeight: 1.10,
  crouchEyeHeight: 0.95,
  playerRadius: 0.35,

  // Движение и физика
  walkSpeed: 3.4,
  sprintSpeed: 5.6,
  crouchSpeed: 1.8,
  jumpHeight: 0.75,
  gravity: 19.5,
  stepHeight: 0.35,
  coyoteTime: 0.10,
  jumpBufferTime: 0.10,

  // Подтягивание (Mantling)
  mantleMinHeight: 0.70,
  mantleMaxHeight: 2.00,
  mantleDuration: 0.55,
  mantleHeavyLimit: 5.0,

  // Взаимодействия и диалоги
  interactDistance: 2.5,
  dialogueBreakDistance: 4.0,

  // Визуал PS1
  resolutionMode: '270p', // '270p' | '360p' | 'native'
  dithering: true,
  vertexSnap: true,

  // Аудио
  audioVolume: 0.75
};

export const CONFIG = { ...DEFAULT_CONFIG };

export function loadConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    for (const key of Object.keys(DEFAULT_CONFIG)) {
      if (parsed[key] !== undefined) {
        CONFIG[key] = parsed[key];
      }
    }
    CONFIG.colliderHeight = +(CONFIG.eyeHeight + 0.13).toFixed(2);
  } catch (err) {
    console.warn('Не удалось загрузить настройки из localStorage:', err);
  }
}

export function saveConfig() {
  try {
    CONFIG.colliderHeight = +(CONFIG.eyeHeight + 0.13).toFixed(2);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(CONFIG));
  } catch (err) {
    console.warn('Не удалось сохранить настройки:', err);
  }
}

export function createEmptyProgress() {
  return {
    version: 1,
    completedActs: [],
    savedAt: null,
    inventory: [
      { id: 'flashlight', type: 'flashlight', label: 'ФОНАРИК' }
    ],
    clues: {
      kilnCode: false,
      settlingPondNote: false,
      chalkDrawing: false,
      hollowIronHole5: false,
      canteenCharcoalDiagram: false,
      forbiddenDoorPulse: false
    },
    clueDetails: {}
  };
}

export function loadGameProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_STORAGE_KEY);
    if (!raw) return createEmptyProgress();
    const parsed = JSON.parse(raw);
    const base = createEmptyProgress();
    return {
      ...base,
      ...parsed,
      completedActs: Array.isArray(parsed.completedActs) ? [...parsed.completedActs] : [],
      inventory: Array.isArray(parsed.inventory) ? parsed.inventory.filter(Boolean) : base.inventory,
      clues: { ...base.clues, ...(parsed.clues || {}) },
      clueDetails: { ...(parsed.clueDetails || {}) }
    };
  } catch (err) {
    console.warn('Не удалось загрузить прогресс из localStorage:', err);
    return createEmptyProgress();
  }
}

export function saveGameProgress(progressData) {
  try {
    const prev = loadGameProgress();
    const mergedActs = new Set([
      ...(prev.completedActs || []),
      ...(Array.isArray(progressData?.completedActs) ? progressData.completedActs : [])
    ]);
    const payload = {
      version: 1,
      completedActs: Array.from(mergedActs),
      savedAt: new Date().toISOString(),
      inventory: Array.isArray(progressData?.inventory)
        ? progressData.inventory
            .filter(Boolean)
            .map((item) => ({
              id: item.id || item.type || 'item',
              type: item.type || 'tool',
              label: item.label || 'ПРЕДМЕТ'
            }))
        : prev.inventory,
      clues: {
        ...prev.clues,
        ...(progressData?.clues || {})
      },
      clueDetails: {
        ...prev.clueDetails,
        ...(progressData?.clueDetails || {})
      }
    };
    localStorage.setItem(PROGRESS_STORAGE_KEY, JSON.stringify(payload));
    return payload;
  } catch (err) {
    console.warn('Не удалось сохранить прогресс в localStorage:', err);
    return null;
  }
}

export function formatCalibrationBlock() {
  return [
    '=== КАЛИБРОВКА СЕВЕР-ОКАТЫШ ===',
    `mouseSensitivity: ${CONFIG.mouseSensitivity.toFixed(2)}`,
    `invertY: ${CONFIG.invertY}`,
    `fov: ${Math.round(CONFIG.fov)}`,
    `eyeHeight: ${CONFIG.eyeHeight.toFixed(2)} м (colliderHeight: ${CONFIG.colliderHeight.toFixed(2)} м)`,
    `walkSpeed: ${CONFIG.walkSpeed.toFixed(1)} м/с`,
    `sprintSpeed: ${CONFIG.sprintSpeed.toFixed(1)} м/с`,
    `jumpHeight: ${CONFIG.jumpHeight.toFixed(2)} м`,
    `resolutionMode: ${CONFIG.resolutionMode}`,
    `dithering: ${CONFIG.dithering}`,
    `vertexSnap: ${CONFIG.vertexSnap} (soft 2x)`,
    `audioVolume: ${Math.round(CONFIG.audioVolume * 100)}%`,
    '==============================='
  ].join('\n');
}

export function copyTextSafe(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.left = '-9999px';
  ta.style.top = '0';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
}
