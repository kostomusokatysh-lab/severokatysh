import * as THREE from 'three';
import {
  DEFAULT_CONFIG,
  CONFIG,
  loadConfig,
  saveConfig,
  formatCalibrationBlock,
  copyTextSafe
} from './config.js';
import { AUDIO } from './audio.js';
import { PS1Renderer, isSoftwareGl } from './renderer.js';
import { PhysicsWorld, PlayerController, ViewModel } from './player.js';
import { InventorySystem, DialogueManager, InteractionSystem } from './systems.js';
import { buildTestLevel } from './level_quarry.js';

// =========================================================================
// === MODULE: MAIN (ИНИЦИАЛИЗАЦИЯ, КАЛИБРОВКА И ГЛАВНЫЙ ЦИКЛ) ===
// =========================================================================
function initGame() {
  loadConfig();

  const canvas = document.getElementById('game-canvas');
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    CONFIG.fov,
    window.innerWidth / Math.max(1, window.innerHeight),
    0.05,
    2500
  );
  // Добавляем камеру в сцену, чтобы дочерние PS1-руки и фонарик рендерились без задержки
  scene.add(camera);

  const ps1Renderer = new PS1Renderer(canvas);
  const world = new PhysicsWorld();
  const dialogue = new DialogueManager();
  const inventory = new InventorySystem();
  const viewModel = new ViewModel(camera);
  const interaction = new InteractionSystem(camera, world, dialogue, inventory);

  // Минимальная система строки текущей задачи (всплывает на 4 сек, переключается на J)
  const objectiveHUD = (() => {
    const el = document.getElementById('objective-line');
    let currentText = '';
    let visibleTimer = 0;

    function set(text, duration = 4.0) {
      currentText = text;
      el.innerHTML = `<span class="obj-prefix">ЗАДАЧА</span><span>${text}</span>`;
      el.classList.add('visible');
      visibleTimer = duration;
    }

    function toggle() {
      if (!currentText) return;
      if (visibleTimer > 0) {
        visibleTimer = 0;
        el.classList.remove('visible');
      } else {
        visibleTimer = 4.5;
        el.classList.add('visible');
      }
    }

    function update(dt) {
      if (visibleTimer > 0) {
        visibleTimer -= dt;
        if (visibleTimer <= 0) {
          visibleTimer = 0;
          el.classList.remove('visible');
        }
      }
    }

    return { set, toggle, update };
  })();

  let settingsOpen = false;
  let actEndOpen = false;
  let level = null;

  const actEndOverlay = document.getElementById('act-end-overlay');
  const btnContinueQuarry = document.getElementById('btn-continue-quarry');

  function setActEndOpen(open) {
    actEndOpen = open;
    if (actEndOverlay) {
      actEndOverlay.classList.toggle('open', open);
      actEndOverlay.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
    player.setPaused(open || settingsOpen);
  }

  if (btnContinueQuarry) {
    btnContinueQuarry.addEventListener('click', () => {
      setActEndOpen(false);
    });
  }

  const player = new PlayerController(camera, world, canvas, {
    onToggleSettings: () => {
      if (actEndOpen) return;
      setSettingsOpen(!settingsOpen);
    },
    onToggleObjective: () => objectiveHUD.toggle(),
    onInteract: () => interaction.handleInteract(),
    onPrimaryAction: () => {
      if (player.isInCabRide()) return;
      interaction.throwOrPrimaryAction();
    },
    onStowAction: () => {
      if (player.isInCabRide()) return;
      interaction.stowOrPullActive();
    },
    onToggleFlashlight: () => {
      if (player.isInCabRide()) return;
      inventory.toggleFlashlight();
    },
    onWheelSlot: (dir) => {
      if (dialogue.isOpen() || player.isInCabRide()) return;
      inventory.cycleSlot(dir);
      interaction.onSlotChanged();
    },
    onNumberKey: (num) => {
      if (dialogue.hasChoices()) {
        dialogue.selectChoice(num);
      } else if (!player.isInCabRide()) {
        inventory.selectSlot(num - 1);
        interaction.onSlotChanged();
      }
    },
    getHeldMass: () => interaction.getHeldMass(),
    onMantleBlocked: (msg) => dialogue.showThought(msg),
    getSumpWaterInfo: (x, z) => (level && level.state && level.state.getSumpWaterInfo ? level.state.getSumpWaterInfo(x, z) : null),
    onWaterPushback: (msg) => dialogue.showThought(msg, 4.2)
  });

  level = buildTestLevel(scene, world, interaction, {
    onCameraShake: (strength, duration) => player.addCameraShake(strength, duration),
    setObjective: (text, duration) => objectiveHUD.set(text, duration),
    enterCabRide: (getSeatTransform) => player.enterCabRide(getSeatTransform),
    exitCabRide: (worldPos, worldYaw) => player.exitCabRide(worldPos, worldYaw),
    isInCabRide: () => player.isInCabRide(),
    onActEnd: () => setActEndOpen(true)
  });

  objectiveHUD.set('ПОЛУЧИТЬ НАРЯД У МАСТЕРА СМЕНЫ', 4.5);

  // Экспортируем состояние уровня и контроллера
  window.levelState = level.state;
  window.haulRoadCurve = level.state.haulRoadCurve;
  window.getQuarryHeight = level.state.getQuarryHeight;
  window.sumpWater = level.state.sumpWater;
  window.player = player;
  window.interaction = interaction;

  if (level.spawnPos) {
    player.position.copy(level.spawnPos);
    player.yaw = level.spawnYaw ?? player.yaw;
    player.pitch = level.spawnPitch ?? player.pitch;
    player._syncCameraTransform(0);
  }

  // === ПАНЕЛЬ КАЛИБРОВКИ И ПАУЗЫ ===
  const overlayEl = document.getElementById('settings-overlay');
  const topRightBar = document.getElementById('top-right-bar');
  const copyStatusEl = document.getElementById('copy-status');

  const optSens = document.getElementById('opt-sens');
  const valSens = document.getElementById('val-sens');
  const optFov = document.getElementById('opt-fov');
  const valFov = document.getElementById('val-fov');
  const btnInvertY = document.getElementById('btn-invertY');

  const optEyeHeight = document.getElementById('opt-eyeHeight');
  const valEyeHeight = document.getElementById('val-eyeHeight');
  const optWalkSpeed = document.getElementById('opt-walkSpeed');
  const valWalkSpeed = document.getElementById('val-walkSpeed');
  const optSprintSpeed = document.getElementById('opt-sprintSpeed');
  const valSprintSpeed = document.getElementById('val-sprintSpeed');
  const optJumpHeight = document.getElementById('opt-jumpHeight');
  const valJumpHeight = document.getElementById('val-jumpHeight');

  const resButtons = Array.from(document.querySelectorAll('#res-toggle-group .text-toggle'));
  const btnDithering = document.getElementById('btn-dithering');
  const btnVertexSnap = document.getElementById('btn-vertexSnap');

  const optVolume = document.getElementById('opt-volume');
  const valVolume = document.getElementById('val-volume');

  function syncSettingsUI() {
    optSens.value = CONFIG.mouseSensitivity;
    valSens.textContent = CONFIG.mouseSensitivity.toFixed(2);

    optFov.value = CONFIG.fov;
    valFov.textContent = `${Math.round(CONFIG.fov)}°`;

    btnInvertY.textContent = CONFIG.invertY ? 'ВКЛ' : 'ВЫКЛ';
    btnInvertY.classList.toggle('on', CONFIG.invertY);

    optEyeHeight.value = CONFIG.eyeHeight;
    valEyeHeight.textContent = `${CONFIG.eyeHeight.toFixed(2)} М`;

    optWalkSpeed.value = CONFIG.walkSpeed;
    valWalkSpeed.textContent = `${CONFIG.walkSpeed.toFixed(1)} М/С`;

    optSprintSpeed.value = CONFIG.sprintSpeed;
    valSprintSpeed.textContent = `${CONFIG.sprintSpeed.toFixed(1)} М/С`;

    optJumpHeight.value = CONFIG.jumpHeight;
    valJumpHeight.textContent = `${CONFIG.jumpHeight.toFixed(2)} М`;

    for (const btn of resButtons) {
      btn.classList.toggle('on', btn.dataset.res === CONFIG.resolutionMode);
    }

    btnDithering.textContent = CONFIG.dithering ? 'ВКЛ' : 'ВЫКЛ';
    btnDithering.classList.toggle('on', CONFIG.dithering);

    btnVertexSnap.textContent = CONFIG.vertexSnap ? 'ВКЛ' : 'ВЫКЛ';
    btnVertexSnap.classList.toggle('on', CONFIG.vertexSnap);

    optVolume.value = CONFIG.audioVolume;
    valVolume.textContent = `${Math.round(CONFIG.audioVolume * 100)}%`;
  }

  function applyAllSettings() {
    CONFIG.colliderHeight = +(CONFIG.eyeHeight + 0.13).toFixed(2);
    ps1Renderer.applySettings(camera);
    AUDIO.setVolume(CONFIG.audioVolume);
    syncSettingsUI();
    saveConfig();
  }

  function setSettingsOpen(open) {
    settingsOpen = open;
    overlayEl.classList.toggle('open', open);
    topRightBar.classList.toggle('hidden', open);
    player.setPaused(open);
    if (open) {
      copyStatusEl.textContent = '';
      syncSettingsUI();
    }
  }

  optSens.addEventListener('input', () => {
    CONFIG.mouseSensitivity = parseFloat(optSens.value);
    applyAllSettings();
  });
  optFov.addEventListener('input', () => {
    CONFIG.fov = parseFloat(optFov.value);
    applyAllSettings();
  });
  btnInvertY.addEventListener('click', () => {
    CONFIG.invertY = !CONFIG.invertY;
    applyAllSettings();
  });
  optEyeHeight.addEventListener('input', () => {
    CONFIG.eyeHeight = parseFloat(optEyeHeight.value);
    applyAllSettings();
  });
  optWalkSpeed.addEventListener('input', () => {
    CONFIG.walkSpeed = parseFloat(optWalkSpeed.value);
    applyAllSettings();
  });
  optSprintSpeed.addEventListener('input', () => {
    CONFIG.sprintSpeed = parseFloat(optSprintSpeed.value);
    applyAllSettings();
  });
  optJumpHeight.addEventListener('input', () => {
    CONFIG.jumpHeight = parseFloat(optJumpHeight.value);
    applyAllSettings();
  });

  for (const btn of resButtons) {
    btn.addEventListener('click', () => {
      CONFIG.resolutionMode = btn.dataset.res;
      applyAllSettings();
    });
  }
  btnDithering.addEventListener('click', () => {
    CONFIG.dithering = !CONFIG.dithering;
    applyAllSettings();
  });
  btnVertexSnap.addEventListener('click', () => {
    CONFIG.vertexSnap = !CONFIG.vertexSnap;
    applyAllSettings();
  });
  optVolume.addEventListener('input', () => {
    CONFIG.audioVolume = parseFloat(optVolume.value);
    applyAllSettings();
  });

  document.getElementById('btn-open-settings').addEventListener('click', () => setSettingsOpen(true));
  document.getElementById('btn-close-settings').addEventListener('click', () => setSettingsOpen(false));
  document.getElementById('btn-resume').addEventListener('click', () => setSettingsOpen(false));

  document.getElementById('btn-copy-config').addEventListener('click', () => {
    const ok = copyTextSafe(formatCalibrationBlock());
    copyStatusEl.textContent = ok
      ? 'Калибровка скопирована в буфер обмена.'
      : 'Не удалось скопировать — попробуйте вручную.';
  });

  document.getElementById('btn-reset-config').addEventListener('click', () => {
    Object.assign(CONFIG, DEFAULT_CONFIG);
    applyAllSettings();
    copyStatusEl.textContent = 'Настройки сброшены к базовым.';
  });

  window.addEventListener('resize', () => ps1Renderer.applySettings(camera));

  applyAllSettings();

  // === ГЛАВНЫЙ ИГРОВОЙ ЦИКЛ ===
  let lastTime = performance.now();

  function scheduleNextFrame() {
    if (!isSoftwareGl) {
      requestAnimationFrame(animate);
      return;
    }
    const gl = ps1Renderer.renderer.getContext();
    const sync = gl && gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    if (gl && gl.flush) gl.flush();
    const poll = () => {
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        window.setTimeout(() => animate(performance.now()), 80);
      }
    };
    window.setTimeout(poll, 5);
  }

  function animate(now) {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (!settingsOpen && !actEndOpen) {
      player.update(dt);
      interaction.update(dt, player);
      dialogue.update(dt, player.position);
      inventory.update(dt);
      objectiveHUD.update(dt);
      level.update(dt, player.position);

      // Гарантированный покадровый вызов пространственного радиоприёмника в главном цикле
      if (level.state && level.state.radio) {
        AUDIO.updateRadio(dt, player.position, level.state.radio.position, level.state.radio.on);
      }

      // Состояние PS1-рук и модели фонарика (скрыты во время поездки внутри кабины БелАЗа)
      const inCab = player.isInCabRide();
      const activeSlotItem = inventory.getActiveItem();
      const flashlightSelected = !!(activeSlotItem && activeSlotItem.type === 'flashlight');
      let vmMode = 'empty';
      let showFlashlightModel = false;

      if (!inCab) {
        if (interaction.heldItem) {
          vmMode = interaction.heldItem.mass >= CONFIG.mantleHeavyLimit ? 'heavyItem' : 'lightItem';
          showFlashlightModel = false;
        } else if (flashlightSelected || inventory.flashlightOn) {
          vmMode = 'flashlight';
          showFlashlightModel = true;
        }
      }

      viewModel.update(
        dt,
        player,
        vmMode,
        interaction.getHeldMass(),
        showFlashlightModel,
        inCab ? false : inventory.flashlightOn
      );
    }

    ps1Renderer.render(scene, camera);
    scheduleNextFrame();
  }

  requestAnimationFrame(animate);
}

if (document.readyState === 'complete') {
  initGame();
} else {
  window.addEventListener('load', initGame);
}
