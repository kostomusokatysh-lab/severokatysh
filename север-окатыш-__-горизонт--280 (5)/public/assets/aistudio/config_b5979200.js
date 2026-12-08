// =========================================================================
// === MODULE: CONFIG ===
// =========================================================================
export const STORAGE_KEY = 'sever_okatysh_config_v1';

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
