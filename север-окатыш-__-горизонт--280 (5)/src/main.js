import * as THREE from 'three';
import {
  DEFAULT_CONFIG,
  CONFIG,
  loadConfig,
  saveConfig,
  loadGameProgress,
  saveGameProgress,
  createEmptyProgress,
  formatCalibrationBlock,
  copyTextSafe
} from './config.js';
import { AUDIO } from './audio.js';
import { PS1Renderer, isSoftwareGl } from './renderer.js';
import { PhysicsWorld, PlayerController, ViewModel } from './player.js';
import { InventorySystem, DialogueManager, InteractionSystem } from './systems.js';
import { buildTestLevel } from './level_quarry.js';
import { buildCrushingLevel } from './level_crushing.js';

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
  // Добавляем камеру в сцену, чтобы дочерние PS1-руки и инструменты рендерились без задержки
  scene.add(camera);

  const ps1Renderer = new PS1Renderer(canvas);
  const world = new PhysicsWorld();
  const dialogue = new DialogueManager();
  const inventory = new InventorySystem();
  const viewModel = new ViewModel(camera);
  const interaction = new InteractionSystem(camera, world, dialogue, inventory);

  // Профиль текущего забега (синхронизируется с localStorage sever_okatysh_progress_v1 между Актом I и Актом II)
  let sessionProgress = createEmptyProgress();
  let currentAct = 1;

  function collectPersistableInventory() {
    const items = inventory.serialize();
    if (interaction.heldItem && interaction.heldItem.canStore) {
      const heldId = interaction.heldItem.id || interaction.heldItem.type;
      if (!items.some((x) => x.id === heldId)) {
        items.push({
          id: heldId,
          type: interaction.heldItem.type || 'pickup',
          label: interaction.heldItem.label || 'ПРЕДМЕТ'
        });
      }
    }
    return items;
  }

  function persistProgress(completedActKey = null) {
    if (completedActKey && !sessionProgress.completedActs.includes(completedActKey)) {
      sessionProgress.completedActs.push(completedActKey);
    }
    sessionProgress.inventory = collectPersistableInventory();
    return saveGameProgress(sessionProgress);
  }

  function recordClue(clueKey, clueText) {
    if (!clueKey) return;
    sessionProgress.clues[clueKey] = true;
    if (clueText) {
      sessionProgress.clueDetails[clueKey] = clueText;
    }
    persistProgress(null);
  }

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

  const hudActTitle = document.getElementById('hud-act-title');
  const transitionFadeEl = document.getElementById('transition-fade');
  const actEndOverlay = document.getElementById('act-end-overlay');
  const actEndKicker = document.getElementById('act-end-kicker');
  const actEndTitle = document.getElementById('act-end-title');
  const actEndSub = document.getElementById('act-end-sub');
  const btnNextAct = document.getElementById('btn-next-act');
  const btnContinueQuarry = document.getElementById('btn-continue-quarry');
  const btnAct1 = document.getElementById('btn-act-1');
  const btnAct2 = document.getElementById('btn-act-2');

  function setFadeAlpha(alpha) {
    if (!transitionFadeEl) return;
    const clamped = Math.max(0, Math.min(1, Number(alpha) || 0));
    transitionFadeEl.style.opacity = clamped.toFixed(3);
  }

  function syncActButtonsUI() {
    if (btnAct1) btnAct1.classList.toggle('on', currentAct === 1);
    if (btnAct2) btnAct2.classList.toggle('on', currentAct === 2);
  }

  function setActEndOpen(open) {
    actEndOpen = open;
    if (open) {
      persistProgress(currentAct === 1 ? 'act1' : 'act2');
      if (currentAct === 1) {
        if (actEndKicker) actEndKicker.textContent = 'СЕВЕР-ОКАТЫШ · СМЕНА СДАНА';
        if (actEndTitle) actEndTitle.textContent = 'АКТ I ОКОНЧЕН — ГОРИЗОНТ 0 / ПОВЕРХНОСТЬ';
        if (actEndSub) actEndSub.textContent = 'Наверху думпкары идут по кругу, не сбавляя хода. Впереди — дробильная фабрика и серый дым цеха №1.';
        if (btnNextAct) btnNextAct.textContent = '— ПЕРЕЙТИ К АКТУ II (ЦЕХ ДРОБЛЕНИЯ)';
        if (btnContinueQuarry) btnContinueQuarry.textContent = 'ОСТАТЬСЯ НА ЛОКАЦИИ';
      } else {
        if (actEndKicker) actEndKicker.textContent = 'СЕВЕР-ОКАТЫШ · ЦЕХ ДРОБЛЕНИЯ ЦД-1';
        if (actEndTitle) actEndTitle.textContent = 'АКТ II ОКОНЧЕН — КОНВЕЙЕР №4 / КОРПУС ОБОГАЩЕНИЯ';
        if (actEndSub) actEndSub.textContent = 'Грохот ККД стихает за тяжёлой гермодверью. Рудная лента уходит глубже — к корпусу обогащения.';
        if (btnNextAct) btnNextAct.textContent = '— ВЕРНУТЬСЯ В АКТ I (КАРЬЕР)';
        if (btnContinueQuarry) btnContinueQuarry.textContent = 'ОСТАТЬСЯ В ЦЕХЕ';
      }
    }
    if (actEndOverlay) {
      actEndOverlay.classList.toggle('open', open);
      actEndOverlay.setAttribute('aria-hidden', open ? 'false' : 'true');
    }
    player.setPaused(open || settingsOpen);
  }

  if (btnNextAct) {
    btnNextAct.addEventListener('click', () => {
      if (currentAct === 1) {
        loadAct(2, { directJump: false });
      } else {
        loadAct(1);
      }
    });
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
      persistProgress(null);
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

  function disposeCurrentLevel() {
    if (level && typeof level.dispose === 'function') {
      try { level.dispose(); } catch {}
    }

    // Закрываем активные субтитры и тосты без срабатывания устаревших коллбеков
    dialogue.onCloseCallback = null;
    dialogue.close();
    dialogue.toastTimer = 0;
    if (dialogue.toastEl) dialogue.toastEl.classList.remove('visible');
    if (dialogue.gradEl) dialogue.gradEl.classList.remove('visible');

    // Удаляем все объекты уровня из сцены, сохраняя камеру и дочерние PS1-руки (viewModel)
    for (let i = scene.children.length - 1; i >= 0; i--) {
      const child = scene.children[i];
      if (child === camera) continue;
      scene.remove(child);
      child.traverse((obj) => {
        if (obj.geometry && typeof obj.geometry.dispose === 'function') {
          try { obj.geometry.dispose(); } catch {}
        }
        if (obj.material) {
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m && typeof m.dispose === 'function') {
              try { m.dispose(); } catch {}
            }
          }
        }
      });
    }

    scene.background = null;
    scene.fog = null;
    world.reset();
    interaction.reset();
    setFadeAlpha(0);
    level = null;
  }

  function loadAct(actNumber, opts = {}) {
    const targetAct = actNumber === 2 ? 2 : 1;

    // Закрываем оверлеи паузы и финала
    settingsOpen = false;
    actEndOpen = false;
    if (overlayEl) overlayEl.classList.remove('open');
    if (topRightBar) topRightBar.classList.remove('hidden');
    if (actEndOverlay) {
      actEndOverlay.classList.remove('open');
      actEndOverlay.setAttribute('aria-hidden', 'true');
    }

    disposeCurrentLevel();
    currentAct = targetAct;
    syncActButtonsUI();

    const commonCallbacks = {
      onCameraShake: (strength, duration) => player.addCameraShake(strength, duration),
      setObjective: (text, duration) => objectiveHUD.set(text, duration),
      enterCabRide: (getSeatTransform) => player.enterCabRide(getSeatTransform),
      exitCabRide: (worldPos, worldYaw) => player.exitCabRide(worldPos, worldYaw),
      isInCabRide: () => player.isInCabRide(),
      onActEnd: () => setActEndOpen(true),
      onClueFound: (key, detail) => recordClue(key, detail),
      onProgressChanged: () => persistProgress(null)
    };

    if (currentAct === 1) {
      AUDIO.setEnvironment('quarry');
      if (hudActTitle) hudActTitle.textContent = 'СЕВЕР-ОКАТЫШ · ГОРИЗОНТ -280';
      // Акт I всегда стартует с чистого листа, а прогресс сохраняется в sever_okatysh_progress_v1 для Акта II
      sessionProgress = createEmptyProgress();
      inventory.restoreItems(sessionProgress.inventory);
      level = buildTestLevel(scene, world, interaction, commonCallbacks);
      objectiveHUD.set('ПОЛУЧИТЬ НАРЯД У МАСТЕРА СМЕНЫ', 4.5);
    } else {
      AUDIO.setEnvironment('crushing');
      if (hudActTitle) hudActTitle.textContent = 'СЕВЕР-ОКАТЫШ · ГОРИЗОНТ 0 / ЦД-1';
      // Загружаем сохранённый инвентарь и улики Акта I из localStorage
      sessionProgress = loadGameProgress();
      const restoredItems = Array.isArray(sessionProgress.inventory)
        ? sessionProgress.inventory.map((it) => ({ ...it }))
        : [];

      const ensureItem = (id, type, label) => {
        if (!restoredItems.some((x) => x && x.id === id)) {
          restoredItems.push({ id, type, label });
        }
      };

      // При прямом переходе из меню калибровки гарантируем стартовый набор Акта I: ФОНАРИК, ЛОПАТА, ТЕРМОС
      if (opts.directJump) {
        ensureItem('shovel', 'tool', 'ЛОПАТА');
        ensureItem('thermos', 'tool', 'ТЕРМОС');
      } else {
        // Даже при плавном переходе после Акта I страхуем наличие лопаты для расчистки просыпи в ЦД-1
        ensureItem('shovel', 'tool', 'ЛОПАТА');
      }

      inventory.restoreItems(restoredItems);
      persistProgress(null);

      level = buildCrushingLevel(scene, world, interaction, {
        ...commonCallbacks,
        setFadeAlpha,
        getProgress: () => sessionProgress
      });
      objectiveHUD.set('ПЕРЕВЕСТИ ТОРМОЗНОЙ СЕМАФОР В БУДКЕ И ЗАПРЫГНУТЬ НА СОСТАВ', 5.5);
    }

    player.resetForLevel(level.spawnPos, level.spawnYaw, level.spawnPitch);
    player.setPaused(false);

    // Экспортируем состояние уровня, контроллера и функции сохранения для отладки
    window.currentAct = currentAct;
    window.levelState = level.state;
    window.haulRoadCurve = level.state ? (level.state.haulRoadCurve || null) : null;
    window.getQuarryHeight = level.state ? (level.state.getQuarryHeight || null) : null;
    window.sumpWater = level.state ? (level.state.sumpWater || null) : null;
    window.player = player;
    window.interaction = interaction;
    window.loadAct = loadAct;
    window.saveGameProgress = () => persistProgress(null);
    window.loadGameProgress = loadGameProgress;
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

    syncActButtonsUI();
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

  if (btnAct1) {
    btnAct1.addEventListener('click', () => {
      loadAct(1);
    });
  }
  if (btnAct2) {
    btnAct2.addEventListener('click', () => {
      loadAct(2, { directJump: true });
    });
  }

  window.addEventListener('resize', () => ps1Renderer.applySettings(camera));

  applyAllSettings();
  loadAct(1);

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

    if (!settingsOpen && !actEndOpen && level) {
      player.update(dt);
      level.update(dt, player.position);

      // Строго ПОСЛЕ обновления позиции БелАЗа/состава и updateMatrixWorld(true) синхронизируем камеру пассажира (без 1-кадрового лага)
      if (player.isInCabRide()) {
        player.syncCabCamera(dt);
      }

      interaction.update(dt, player);
      dialogue.update(dt, player.position);
      inventory.update(dt);
      objectiveHUD.update(dt);

      // Гарантированный покадровый вызов пространственного радиоприёмника в главном цикле (Акт I)
      if (level.state && level.state.radio) {
        AUDIO.updateRadio(dt, player.position, level.state.radio.position, level.state.radio.on);
      }

      // Состояние PS1-рук и видимых инструментов (полностью скрыты в кабине БелАЗа)
      const inCab = player.isInCabRide();
      const activeSlotItem = inventory.getActiveItem();
      const flashlightSelected = !!(activeSlotItem && activeSlotItem.type === 'flashlight');
      const shovelSelected = !!(activeSlotItem && activeSlotItem.id === 'shovel');
      const holdTool = interaction.getActiveHoldTool();
      const wiringActive = !!(level.state && level.state.isWiringModeActive && level.state.isWiringModeActive());

      let vmMode = 'empty';
      let showFlashlightModel = false;
      let toolAction = null;

      if (!inCab) {
        if (holdTool === 'gel') {
          vmMode = 'gelNozzle';
          toolAction = 'gel';
        } else if (holdTool === 'shovel') {
          vmMode = 'shovel';
          toolAction = 'shovel';
        } else if (interaction.heldItem) {
          vmMode = interaction.heldItem.mass >= CONFIG.mantleHeavyLimit ? 'heavyItem' : 'lightItem';
          showFlashlightModel = false;
        } else if (shovelSelected) {
          vmMode = 'shovel';
        } else if (flashlightSelected || inventory.flashlightOn) {
          vmMode = 'flashlight';
          showFlashlightModel = true;
        } else if (wiringActive) {
          vmMode = 'cableReel';
        }
      }

      viewModel.update(
        dt,
        player,
        vmMode,
        interaction.getHeldMass(),
        showFlashlightModel,
        inCab ? false : inventory.flashlightOn,
        { inCab, toolAction }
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
