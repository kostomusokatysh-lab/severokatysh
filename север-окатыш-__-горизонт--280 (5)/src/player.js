import * as THREE from 'three';
import { CONFIG } from './config.js';
import { SoundFX } from './audio.js';
import { applyPS1Shader } from './renderer.js';
import { TEXTURES } from './textures.js';
import { evaluateWaterPenalty } from './act1_rules.js';

// =========================================================================
// === MODULE: PLAYER (ФИЗИКА, КОЛЛИЗИИ, ПРИСЕД, БЕГ, ПОДТЯГИВАНИЕ) ===
// =========================================================================
export class PhysicsWorld {
  constructor() {
    this.boxes = [];
    this.cylinders = [];
    this.ramps = [];
    this.obbs = [];
    this.staticMeshes = [];
    this.terrainHeightFn = null;
  }

  setTerrain(heightFn) {
    this.terrainHeightFn = heightFn;
  }

  reset() {
    this.boxes.length = 0;
    this.cylinders.length = 0;
    this.ramps.length = 0;
    this.obbs.length = 0;
    this.staticMeshes.length = 0;
    this.terrainHeightFn = null;
  }

  getTerrainHeight(x, z) {
    return this.terrainHeightFn ? this.terrainHeightFn(x, z) : 0;
  }

  addBox(minX, minY, minZ, maxX, maxY, maxZ, materialType = 'concrete') {
    const box = { minX, minY, minZ, maxX, maxY, maxZ, enabled: true, materialType };
    this.boxes.push(box);
    return box;
  }

  addBoxFromCenter(x, y, z, w, h, l, materialType = 'concrete') {
    return this.addBox(
      x - w * 0.5,
      y - h * 0.5,
      z - l * 0.5,
      x + w * 0.5,
      y + h * 0.5,
      z + l * 0.5,
      materialType
    );
  }

  addCylinder(x, z, minY, maxY, radius, materialType = 'concrete') {
    const cyl = { x, z, minY, maxY, radius, enabled: true, materialType };
    this.cylinders.push(cyl);
    return cyl;
  }

  addRamp(minX, maxX, minZ, maxZ, yStart, yEnd, axis = 'z', thickness = 0.25, materialType = 'metal') {
    const ramp = { minX, maxX, minZ, maxZ, yStart, yEnd, axis, thickness, enabled: true, materialType };
    this.ramps.push(ramp);
    return ramp;
  }

  addOBB(cx, cy, cz, halfW, halfH, halfL, yaw = 0, materialType = 'metal') {
    const obb = { cx, cy, cz, halfW, halfH, halfL, yaw, enabled: true, materialType };
    this.obbs.push(obb);
    return obb;
  }

  getRampSurfaceY(ramp, x, z) {
    let t = 0;
    if (ramp.axis === 'z') {
      t = (z - ramp.minZ) / Math.max(0.001, ramp.maxZ - ramp.minZ);
    } else {
      t = (x - ramp.minX) / Math.max(0.001, ramp.maxX - ramp.minX);
    }
    t = Math.max(0, Math.min(1, t));
    return ramp.yStart + (ramp.yEnd - ramp.yStart) * t;
  }

  canStandAt(x, y, z, radius, height) {
    const eps = 0.02;
    const pMinY = y + eps;
    const pMaxY = y + height - eps;
    for (const b of this.boxes) {
      if (b.enabled === false) continue;
      if (pMaxY <= b.minY || pMinY >= b.maxY) continue;
      const cx = Math.max(b.minX, Math.min(x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(z, b.maxZ));
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < (radius - eps) * (radius - eps)) {
        return false;
      }
    }
    for (const c of this.cylinders) {
      if (c.enabled === false) continue;
      if (pMaxY <= c.minY || pMinY >= c.maxY) continue;
      const dx = x - c.x;
      const dz = z - c.z;
      const minDist = radius + c.radius - eps;
      if (dx * dx + dz * dz < minDist * minDist) {
        return false;
      }
    }
    for (const o of this.obbs) {
      if (o.enabled === false) continue;
      const minY = o.cy - o.halfH;
      const maxY = o.cy + o.halfH;
      if (pMaxY <= minY || pMinY >= maxY) continue;
      const dx = x - o.cx;
      const dz = z - o.cz;
      const cos = Math.cos(o.yaw);
      const sin = Math.sin(o.yaw);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      const clx = Math.max(-o.halfW, Math.min(lx, o.halfW));
      const clz = Math.max(-o.halfL, Math.min(lz, o.halfL));
      const dlx = lx - clx;
      const dlz = lz - clz;
      if (dlx * dlx + dlz * dlz < (radius - eps) * (radius - eps)) {
        return false;
      }
    }
    if (this.terrainHeightFn) {
      const ty = this.terrainHeightFn(x, z);
      if (y < ty - 0.18) {
        return false;
      }
    }
    return true;
  }

  resolveSphere(pos, vel, radius, bounce = 0.25) {
    let onGround = false;

    for (const b of this.boxes) {
      if (b.enabled === false) continue;
      const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
      const cy = Math.max(b.minY, Math.min(pos.y, b.maxY));
      const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));

      const dx = pos.x - cx;
      const dy = pos.y - cy;
      const dz = pos.z - cz;
      const distSq = dx * dx + dy * dy + dz * dz;

      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        let nx = 0, ny = 1, nz = 0, pen = radius;

        if (dist > 0.0001) {
          nx = dx / dist;
          ny = dy / dist;
          nz = dz / dist;
          pen = radius - dist;
        } else {
          const dTop = Math.abs(b.maxY - pos.y);
          const dBot = Math.abs(pos.y - b.minY);
          const dLeft = Math.abs(pos.x - b.minX);
          const dRight = Math.abs(b.maxX - pos.x);
          const dFront = Math.abs(pos.z - b.minZ);
          const dBack = Math.abs(b.maxZ - pos.z);
          const m = Math.min(dTop, dBot, dLeft, dRight, dFront, dBack);
          if (m === dTop) { ny = 1; pen = dTop + radius; }
          else if (m === dBot) { ny = -1; pen = dBot + radius; }
          else if (m === dLeft) { nx = -1; pen = dLeft + radius; }
          else if (m === dRight) { nx = 1; pen = dRight + radius; }
          else if (m === dFront) { nz = -1; pen = dFront + radius; }
          else { nz = 1; pen = dBack + radius; }
        }

        pos.x += nx * pen;
        pos.y += ny * pen;
        pos.z += nz * pen;

        const vn = vel.x * nx + vel.y * ny + vel.z * nz;
        if (vn < 0) {
          vel.x -= (1 + bounce) * vn * nx;
          vel.y -= (1 + bounce) * vn * ny;
          vel.z -= (1 + bounce) * vn * nz;
        }
        if (ny > 0.55) {
          onGround = true;
        }
      }
    }

    for (const c of this.cylinders) {
      if (c.enabled === false) continue;
      if (pos.y - radius > c.maxY || pos.y + radius < c.minY) continue;
      const dx = pos.x - c.x;
      const dz = pos.z - c.z;
      const minDist = c.radius + radius;
      const distSq = dx * dx + dz * dz;
      if (distSq < minDist * minDist) {
        if (pos.y > c.maxY - 0.15 && vel.y <= 0) {
          pos.y = c.maxY + radius;
          vel.y = -vel.y * bounce * 0.4;
          onGround = true;
        } else {
          const dist = Math.sqrt(distSq);
          const nx = dist > 0.0001 ? dx / dist : 1;
          const nz = dist > 0.0001 ? dz / dist : 0;
          const pen = minDist - dist;
          pos.x += nx * pen;
          pos.z += nz * pen;
          const vn = vel.x * nx + vel.z * nz;
          if (vn < 0) {
            vel.x -= (1 + bounce) * vn * nx;
            vel.z -= (1 + bounce) * vn * nz;
          }
        }
      }
    }

    for (const r of this.ramps) {
      if (r.enabled === false) continue;
      if (pos.x + radius < r.minX || pos.x - radius > r.maxX) continue;
      if (pos.z + radius < r.minZ || pos.z - radius > r.maxZ) continue;
      const ry = this.getRampSurfaceY(r, pos.x, pos.z);
      if (pos.y - radius < ry && pos.y > ry - r.thickness - 0.35) {
        pos.y = ry + radius;
        if (vel.y < 0) vel.y = -vel.y * bounce * 0.5;
        onGround = true;
      }
    }

    for (const o of this.obbs) {
      if (o.enabled === false) continue;
      const dx = pos.x - o.cx;
      const dy = pos.y - o.cy;
      const dz = pos.z - o.cz;
      const cos = Math.cos(o.yaw);
      const sin = Math.sin(o.yaw);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;

      const clx = Math.max(-o.halfW, Math.min(lx, o.halfW));
      const cly = Math.max(-o.halfH, Math.min(dy, o.halfH));
      const clz = Math.max(-o.halfL, Math.min(lz, o.halfL));

      const dlx = lx - clx;
      const dly = dy - cly;
      const dlz = lz - clz;
      const distSq = dlx * dlx + dly * dly + dlz * dlz;

      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        let lnx = 0, lny = 1, lnz = 0, pen = radius;
        if (dist > 0.0001) {
          lnx = dlx / dist;
          lny = dly / dist;
          lnz = dlz / dist;
          pen = radius - dist;
        } else {
          const dTop = Math.abs(o.halfH - dy);
          const dBot = Math.abs(dy + o.halfH);
          const dLeft = Math.abs(lx + o.halfW);
          const dRight = Math.abs(o.halfW - lx);
          const dFront = Math.abs(lz + o.halfL);
          const dBack = Math.abs(o.halfL - lz);
          const m = Math.min(dTop, dBot, dLeft, dRight, dFront, dBack);
          if (m === dTop) { lny = 1; pen = dTop + radius; }
          else if (m === dBot) { lny = -1; pen = dBot + radius; }
          else if (m === dLeft) { lnx = -1; pen = dLeft + radius; }
          else if (m === dRight) { lnx = 1; pen = dRight + radius; }
          else if (m === dFront) { lnz = -1; pen = dFront + radius; }
          else { lnz = 1; pen = dBack + radius; }
        }

        const wnx = lnx * cos + lnz * sin;
        const wny = lny;
        const wnz = -lnx * sin + lnz * cos;

        pos.x += wnx * pen;
        pos.y += wny * pen;
        pos.z += wnz * pen;

        const vn = vel.x * wnx + vel.y * wny + vel.z * wnz;
        if (vn < 0) {
          vel.x -= (1 + bounce) * vn * wnx;
          vel.y -= (1 + bounce) * vn * wny;
          vel.z -= (1 + bounce) * vn * wnz;
        }
        if (wny > 0.55) {
          onGround = true;
        }
      }
    }

    // Прямая коллизия брошенных предметов с единой картой высот getQuarryHeight(x, z)
    if (this.terrainHeightFn) {
      const ty = this.terrainHeightFn(pos.x, pos.z);
      if (pos.y - radius < ty) {
        const eps = 0.35;
        const gx = (this.terrainHeightFn(pos.x + eps, pos.z) - this.terrainHeightFn(pos.x - eps, pos.z)) / (2 * eps);
        const gz = (this.terrainHeightFn(pos.x, pos.z + eps) - this.terrainHeightFn(pos.x, pos.z - eps)) / (2 * eps);
        let nx = -gx, ny = 1, nz = -gz;
        const nLen = Math.hypot(nx, ny, nz) || 1;
        nx /= nLen; ny /= nLen; nz /= nLen;

        pos.y = ty + radius;
        const vn = vel.x * nx + vel.y * ny + vel.z * nz;
        if (vn < 0) {
          vel.x -= (1 + bounce) * vn * nx;
          vel.y -= (1 + bounce) * vn * ny;
          vel.z -= (1 + bounce) * vn * nz;
        }
        if (ny > 0.55) onGround = true;
      }
    }

    return onGround;
  }
}

export class PlayerController {
  constructor(camera, world, canvas, hooks) {
    this.camera = camera;
    this.world = world;
    this.canvas = canvas;
    this.hooks = hooks || {};

    // Позиция ног (перезаписывается spawnPos уровня)
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3();

    this.yaw = 0.82;
    this.pitch = -0.02;
    this.camera.rotation.order = 'YXZ';

    // Тело и присед
    this.currentHeight = CONFIG.colliderHeight;
    this.currentEyeHeight = CONFIG.eyeHeight;
    this.isCrouching = false;

    // Прыжок и опора
    this.onGround = false;
    this.groundMaterial = 'concrete';
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.prevVelY = 0;

    // Скрытая выносливость (0..1)
    this.stamina = 1.0;
    this.exhausted = false;

    // Покачивание камеры
    this.bobPhase = 0;
    this.bobAmount = 0;
    this.lastBobSin = 0;
    this.cameraRoll = 0;
    this.landDip = 0;

    // Короткая дрожь камеры (от ударной волны далекой отбойки)
    this.shakeTimer = 0;
    this.shakeDuration = 0;
    this.shakeIntensity = 0;
    this.shakeTime = 0;

    // Подтягивание (Mantling)
    this.mantling = false;
    this.mantleTimer = 0;
    this.mantleStart = new THREE.Vector3();
    this.mantleMid = new THREE.Vector3();
    this.mantleEnd = new THREE.Vector3();
    this.mantleRollDir = 1;

    // Ввод и страховка Pointer Lock
    this.keys = Object.create(null);
    this.pointerLocked = false;
    this.rmbDragging = false;
    this.lastMouseX = 0;
    this.lastMouseY = 0;
    this.paused = false;

    // Состояние воды зумпфа и режима пассажира в кабине БелАЗа
    this.inWater = false;
    this.waterPushCooldown = 0;
    this.cabRide = null;
    this._cabSeatPos = new THREE.Vector3();

    this._bindEvents();
    this._syncCameraTransform(0);
  }

  _bindEvents() {
    const banner = document.getElementById('pointer-banner');
    const camStatus = document.getElementById('camera-mode-status');

    const updateModeUI = () => {
      if (this.pointerLocked) {
        banner.classList.add('hidden');
        camStatus.textContent = 'ОБЗОР: POINTER LOCK';
      } else {
        banner.classList.remove('hidden');
        camStatus.textContent = this.rmbDragging
          ? 'ОБЗОР: ЗАПАСНОЙ (ПКМ)'
          : 'ОБЗОР: КЛИК ИЛИ ПКМ + МЫШЬ';
      }
    };

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = (document.pointerLockElement === this.canvas);
      updateModeUI();
    });

    document.addEventListener('pointerlockerror', () => {
      this.pointerLocked = false;
      updateModeUI();
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      if (this.paused) return;
      SoundFX.unlock();

      if (e.button === 2) {
        this.rmbDragging = true;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        updateModeUI();
        return;
      }

      if (e.button === 0) {
        const wasLocked = this.pointerLocked;
        if (!this.pointerLocked && this.canvas.requestPointerLock) {
          try {
            const promise = this.canvas.requestPointerLock();
            if (promise && typeof promise.catch === 'function') {
              promise.catch(() => {});
            }
          } catch {}
        }
        if (wasLocked || !document.pointerLockElement) {
          if (this.hooks.onPrimaryAction) this.hooks.onPrimaryAction();
        }
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) {
        this.rmbDragging = false;
        updateModeUI();
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (this.paused) return;

      let dx = 0;
      let dy = 0;

      if (this.pointerLocked) {
        dx = e.movementX || 0;
        dy = e.movementY || 0;
        // Фильтр случайных браузерных скачков Pointer Lock
        if (Math.abs(dx) > 160 || Math.abs(dy) > 160) return;
      } else if (this.rmbDragging) {
        dx = e.clientX - this.lastMouseX;
        dy = e.clientY - this.lastMouseY;
        this.lastMouseX = e.clientX;
        this.lastMouseY = e.clientY;
        if (Math.abs(dx) > 160 || Math.abs(dy) > 160) return;
      } else {
        return;
      }

      const sens = 0.0021 * CONFIG.mouseSensitivity;
      const inv = CONFIG.invertY ? -1 : 1;
      if (this.cabRide) {
        this.cabRide.localYaw = THREE.MathUtils.clamp(this.cabRide.localYaw - dx * sens, -1.25, 1.35);
        this.cabRide.localPitch = THREE.MathUtils.clamp(this.cabRide.localPitch - dy * sens * inv, -0.52, 0.55);
      } else {
        this.yaw -= dx * sens;
        this.pitch -= dy * sens * inv;
        const maxPitch = THREE.MathUtils.degToRad(85);
        this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));
      }
    });

    window.addEventListener('wheel', (e) => {
      if (this.paused) return;
      if (Math.abs(e.deltaY) < 4) return;
      if (this.hooks.onWheelSlot) {
        this.hooks.onWheelSlot(e.deltaY > 0 ? 1 : -1);
      }
    }, { passive: true });

    window.addEventListener('keydown', (e) => {
      if (e.code === 'Tab') {
        e.preventDefault();
        if (this.hooks.onToggleSettings) this.hooks.onToggleSettings();
        return;
      }

      if (e.code === 'Escape') {
        if (this.paused) {
          if (this.hooks.onToggleSettings) this.hooks.onToggleSettings();
        } else if (!this.pointerLocked) {
          if (this.hooks.onToggleSettings) this.hooks.onToggleSettings();
        }
        return;
      }

      if (e.code === 'KeyH' && !this.paused) {
        const hud = document.getElementById('controls-hud');
        hud.classList.toggle('hidden');
        return;
      }

      if (this.paused) return;
      SoundFX.unlock();

      if (!this.keys[e.code]) {
        if (e.code === 'Space') {
          this.jumpBufferTimer = CONFIG.jumpBufferTime;
        }
        if (e.code === 'KeyE' && this.hooks.onInteract) {
          this.hooks.onInteract();
        }
        if (e.code === 'KeyF' && this.hooks.onToggleFlashlight) {
          this.hooks.onToggleFlashlight();
        }
        if (e.code === 'KeyR' && this.hooks.onStowAction) {
          this.hooks.onStowAction();
        }
        if (e.code === 'KeyJ' && this.hooks.onToggleObjective) {
          this.hooks.onToggleObjective();
        }
        const digitMatch = /^Digit([1-6])$/.exec(e.code);
        if (digitMatch) {
          const num = Number(digitMatch[1]);
          if (this.hooks.onNumberKey) this.hooks.onNumberKey(num);
        }
      }

      this.keys[e.code] = true;
    });

    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });

    window.addEventListener('blur', () => {
      for (const k of Object.keys(this.keys)) this.keys[k] = false;
      this.rmbDragging = false;
    });
  }

  setPaused(isPaused) {
    this.paused = isPaused;
    if (isPaused) {
      for (const k of Object.keys(this.keys)) this.keys[k] = false;
      this.rmbDragging = false;
      if (document.pointerLockElement === this.canvas && document.exitPointerLock) {
        try { document.exitPointerLock(); } catch {}
      }
    }
  }

  addCameraShake(intensity = 0.03, duration = 1.25) {
    if (intensity >= this.shakeIntensity * 0.5 || this.shakeTimer <= 0) {
      this.shakeIntensity = intensity;
      this.shakeDuration = Math.max(0.15, duration);
      this.shakeTimer = this.shakeDuration;
    }
  }

  enterCabRide(getSeatTransform) {
    this.cabRide = {
      getSeatTransform,
      localYaw: 0.0,
      localPitch: -0.04,
      vibPhase: 0
    };
    this.velocity.set(0, 0, 0);
    this.mantling = false;
    this.isCrouching = false;
    this.inWater = false;
    this.bobAmount = 0;
    this.syncCabCamera(0);
  }

  exitCabRide(worldPos, worldYaw) {
    this.cabRide = null;
    if (worldPos) {
      this.position.copy(worldPos);
    }
    if (typeof worldYaw === 'number') {
      this.yaw = worldYaw;
    }
    this.pitch = -0.03;
    this.velocity.set(0, 0, 0);
    this.onGround = true;
    this._syncCameraTransform(0);
  }

  isInCabRide() {
    return !!this.cabRide;
  }

  resetForLevel(spawnPos, spawnYaw = 0, spawnPitch = 0) {
    this.cabRide = null;
    this.mantling = false;
    this.isCrouching = false;
    this.inWater = false;
    this.velocity.set(0, 0, 0);
    this.shakeTimer = 0;
    this.shakeIntensity = 0;
    this.landDip = 0;
    this.bobAmount = 0;
    this.currentHeight = CONFIG.colliderHeight;
    this.currentEyeHeight = CONFIG.eyeHeight;
    this.onGround = true;
    for (const k of Object.keys(this.keys)) this.keys[k] = false;
    if (spawnPos) this.position.copy(spawnPos);
    this.yaw = typeof spawnYaw === 'number' ? spawnYaw : 0;
    this.pitch = typeof spawnPitch === 'number' ? spawnPitch : 0;
    this._syncCameraTransform(0);
  }

  // Строго вызывается ПОСЛЕ обновления позиции БелАЗа и updateMatrixWorld(true) в том же кадре
  syncCabCamera(dt = 0) {
    if (!this.cabRide) return;
    const seatData = this.cabRide.getSeatTransform(this._cabSeatPos);
    if (!seatData) return;

    this.cabRide.vibPhase += dt * (seatData.moving ? 22.0 : 10.0);
    const vibAmp = seatData.moving ? 0.008 : 0.003;
    const vibY = Math.sin(this.cabRide.vibPhase) * vibAmp;
    const vibX = Math.cos(this.cabRide.vibPhase * 0.7) * vibAmp * 0.5;

    this.position.set(this._cabSeatPos.x, this._cabSeatPos.y - 1.25, this._cabSeatPos.z);
    this.yaw = seatData.baseYaw + this.cabRide.localYaw;
    this.pitch = this.cabRide.localPitch + (seatData.pitch || 0) * 0.45;
    const cabRoll = (seatData.roll || 0) * 0.35 + Math.sin(this.cabRide.vibPhase * 0.5) * 0.004;

    this.camera.position.set(this._cabSeatPos.x + vibX, this._cabSeatPos.y + vibY, this._cabSeatPos.z);
    this.camera.rotation.set(this.pitch, this.yaw, cabRoll, 'YXZ');
  }

  getForwardFlat() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).normalize();
  }

  tryStartMantle() {
    if (this.mantling || this.isCrouching) return false;

    const fwd = this.getForwardFlat();
    const r = CONFIG.playerRadius;
    const probeDist = r + 0.52;
    const px = this.position.x + fwd.x * probeDist;
    const pz = this.position.z + fwd.z * probeDist;

    let bestTop = -Infinity;
    let bestBox = null;

    for (const b of this.world.boxes) {
      if (b.enabled === false) continue;
      if (px < b.minX - 0.16 || px > b.maxX + 0.16) continue;
      if (pz < b.minZ - 0.16 || pz > b.maxZ + 0.16) continue;

      const relH = b.maxY - this.position.y;
      if (relH >= CONFIG.mantleMinHeight && relH <= CONFIG.mantleMaxHeight) {
        if (b.maxY > bestTop) {
          bestTop = b.maxY;
          bestBox = b;
        }
      }
    }

    if (!bestBox) return false;

    const targetX = this.position.x + fwd.x * (r + 0.48);
    const targetZ = this.position.z + fwd.z * (r + 0.48);
    const targetY = bestTop + 0.01;

    if (!this.world.canStandAt(targetX, targetY, targetZ, r * 0.92, CONFIG.colliderHeight)) {
      return false;
    }

    const heldMass = this.hooks.getHeldMass ? this.hooks.getHeldMass() : 0;
    if (heldMass >= CONFIG.mantleHeavyLimit) {
      if (this.hooks.onMantleBlocked) {
        this.hooks.onMantleBlocked('Слишком тяжело. Надо бросить груз.');
      }
      return false;
    }

    this.mantling = true;
    this.mantleTimer = 0;
    this.mantleStart.copy(this.position);
    this.mantleMid.set(
      this.position.x + fwd.x * 0.14,
      targetY + 0.08,
      this.position.z + fwd.z * 0.14
    );
    this.mantleEnd.set(targetX, targetY, targetZ);
    this.mantleRollDir = Math.random() > 0.5 ? 1 : -1;
    this.velocity.set(0, 0, 0);
    this.jumpBufferTimer = 0;
    SoundFX.mantle();
    return true;
  }

  _updateMantle(dt) {
    this.mantleTimer += dt;
    const dur = CONFIG.mantleDuration;
    const t = Math.min(1, this.mantleTimer / dur);

    if (t < 0.62) {
      const k = t / 0.62;
      const ease = k * k * (3 - 2 * k);
      this.position.lerpVectors(this.mantleStart, this.mantleMid, ease);
      this.cameraRoll = Math.sin(k * Math.PI) * 0.075 * this.mantleRollDir;
    } else {
      const k = (t - 0.62) / 0.38;
      const ease = 1 - Math.pow(1 - k, 2);
      this.position.lerpVectors(this.mantleMid, this.mantleEnd, ease);
      this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, 0, Math.min(1, dt * 10));
    }

    if (t >= 1) {
      this.mantling = false;
      this.position.copy(this.mantleEnd);
      this.onGround = true;
      this.cameraRoll = 0;
    }
  }

  update(dt) {
    if (this.paused) return;

    // Режим пассажира внутри кабины БелАЗа: обновляем ввод обзора; саму камеру синхронизирует syncCabCamera() ПОСЛЕ level.update()
    if (this.cabRide) {
      const arrowYawSpeed = 1.45;
      const arrowPitchSpeed = 1.1;
      if (this.keys['ArrowLeft']) {
        this.cabRide.localYaw = THREE.MathUtils.clamp(this.cabRide.localYaw + arrowYawSpeed * dt, -1.25, 1.35);
      }
      if (this.keys['ArrowRight']) {
        this.cabRide.localYaw = THREE.MathUtils.clamp(this.cabRide.localYaw - arrowYawSpeed * dt, -1.25, 1.35);
      }
      if (this.keys['ArrowUp']) {
        this.cabRide.localPitch = THREE.MathUtils.clamp(this.cabRide.localPitch + arrowPitchSpeed * dt * (CONFIG.invertY ? -1 : 1), -0.52, 0.55);
      }
      if (this.keys['ArrowDown']) {
        this.cabRide.localPitch = THREE.MathUtils.clamp(this.cabRide.localPitch - arrowPitchSpeed * dt * (CONFIG.invertY ? -1 : 1), -0.52, 0.55);
      }
      const vigEl = document.getElementById('fatigue-vignette');
      if (vigEl) vigEl.style.opacity = '0';
      return;
    }

    // Запасной обзор стрелками клавиатуры
    const arrowYawSpeed = 1.85;
    const arrowPitchSpeed = 1.35;
    if (this.keys['ArrowLeft']) this.yaw += arrowYawSpeed * dt;
    if (this.keys['ArrowRight']) this.yaw -= arrowYawSpeed * dt;
    if (this.keys['ArrowUp']) this.pitch += arrowPitchSpeed * dt * (CONFIG.invertY ? -1 : 1);
    if (this.keys['ArrowDown']) this.pitch -= arrowPitchSpeed * dt * (CONFIG.invertY ? -1 : 1);
    const maxPitch = THREE.MathUtils.degToRad(85);
    this.pitch = Math.max(-maxPitch, Math.min(maxPitch, this.pitch));

    if (this.mantling) {
      this._updateMantle(dt);
      this._syncCameraTransform(dt);
      return;
    }

    // Приседание с проверкой потолка
    const wantsCrouch = !!(this.keys['KeyC'] || this.keys['ControlLeft'] || this.keys['ControlRight']);
    if (wantsCrouch) {
      this.isCrouching = true;
    } else if (this.isCrouching) {
      if (this.world.canStandAt(this.position.x, this.position.y, this.position.z, CONFIG.playerRadius, CONFIG.colliderHeight)) {
        this.isCrouching = false;
      }
    }

    const targetColliderH = this.isCrouching ? CONFIG.crouchHeight : CONFIG.colliderHeight;
    const targetEyeH = this.isCrouching ? CONFIG.crouchEyeHeight : CONFIG.eyeHeight;
    this.currentHeight = THREE.MathUtils.lerp(this.currentHeight, targetColliderH, Math.min(1, dt * 11));
    this.currentEyeHeight = THREE.MathUtils.lerp(this.currentEyeHeight, targetEyeH, Math.min(1, dt * 11));

    // Направление движения
    let moveF = 0;
    let moveR = 0;
    if (this.keys['KeyW']) moveF += 1;
    if (this.keys['KeyS']) moveF -= 1;
    if (this.keys['KeyD']) moveR += 1;
    if (this.keys['KeyA']) moveR -= 1;

    const isMoving = (moveF !== 0 || moveR !== 0);
    const heldMass = this.hooks.getHeldMass ? this.hooks.getHeldMass() : 0;
    const heavyLoad = heldMass >= CONFIG.mantleHeavyLimit;

    // Проверка глубины в затопленном зумпфе (физический штраф в ледяной воде)
    const waterInfo = this.hooks.getSumpWaterInfo ? this.hooks.getSumpWaterInfo(this.position.x, this.position.z) : null;
    const waterPen = waterInfo
      ? evaluateWaterPenalty(this.position.y, waterInfo.waterY, waterInfo.inSump)
      : { wading: false, waistDeep: false, speedScale: 1.0, staminaDrain: 0.0 };
    this.inWater = waterPen.wading;
    this.waterPushCooldown = Math.max(0, this.waterPushCooldown - dt);

    // Бег и скрытая выносливость (в воде выносливость тратится быстро)
    const wantsSprint = !!(this.keys['ShiftLeft'] || this.keys['ShiftRight']) && moveF > 0 && !this.isCrouching && this.onGround && !waterPen.wading;
    if (waterPen.wading) {
      const drain = waterPen.staminaDrain * (isMoving ? 1.25 : 0.65);
      this.stamina = Math.max(0, this.stamina - drain * dt);
      if (this.stamina <= 0.05) this.exhausted = true;
    } else if (wantsSprint && !this.exhausted) {
      const drain = heavyLoad ? 0.34 : 0.23;
      this.stamina = Math.max(0, this.stamina - drain * dt);
      if (this.stamina <= 0.02) this.exhausted = true;
    } else {
      const regen = isMoving ? 0.14 : 0.24;
      this.stamina = Math.min(1, this.stamina + regen * dt);
      if (this.exhausted && this.stamina > 0.32) this.exhausted = false;
    }

    const fatigueFactor = 1.0 - Math.max(0, (0.45 - this.stamina) / 0.45) * 0.35;
    let targetSpeed = CONFIG.walkSpeed;
    if (this.isCrouching) {
      targetSpeed = CONFIG.crouchSpeed;
    } else if (wantsSprint && !this.exhausted) {
      const sprintBase = heavyLoad ? CONFIG.walkSpeed + (CONFIG.sprintSpeed - CONFIG.walkSpeed) * 0.55 : CONFIG.sprintSpeed;
      targetSpeed = sprintBase * fatigueFactor;
    } else {
      targetSpeed = CONFIG.walkSpeed * (heavyLoad ? 0.88 : 1.0) * (this.exhausted ? 0.82 : 1.0);
    }
    if (waterPen.wading) {
      targetSpeed *= waterPen.speedScale;
    }

    const fwd = this.getForwardFlat();
    const right = new THREE.Vector3(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    const wishDir = new THREE.Vector3()
      .addScaledVector(fwd, moveF)
      .addScaledVector(right, moveR);
    if (wishDir.lengthSq() > 0.001) wishDir.normalize();

    const accel = this.onGround ? (waterPen.wading ? 6.0 : 11.5) : 3.6;
    const friction = this.onGround ? 10.0 : 1.2;

    if (isMoving) {
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, wishDir.x * targetSpeed, Math.min(1, dt * accel));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, wishDir.z * targetSpeed, Math.min(1, dt * accel));
    } else {
      const damp = Math.exp(-friction * dt);
      this.velocity.x *= damp;
      this.velocity.z *= damp;
      if (Math.hypot(this.velocity.x, this.velocity.z) < 0.02) {
        this.velocity.x = 0;
        this.velocity.z = 0;
      }
    }

    // При заходе по пояс мягко выталкиваем игрока к берегу зумпфа с мыслью о ледяной воде
    if (waterPen.waistDeep && waterInfo) {
      const pushSpeed = 3.2;
      this.velocity.x = THREE.MathUtils.lerp(this.velocity.x, waterInfo.shoreDirX * pushSpeed, Math.min(1, dt * 6.5));
      this.velocity.z = THREE.MathUtils.lerp(this.velocity.z, waterInfo.shoreDirZ * pushSpeed, Math.min(1, dt * 6.5));
      if (this.waterPushCooldown <= 0) {
        this.waterPushCooldown = 4.2;
        SoundFX.stepWater(true);
        if (this.hooks.onWaterPushback) {
          this.hooks.onWaterPushback('Вода ледяная, сапоги сразу набирают. Сначала надо откачать зумпф');
        }
      }
    }

    // Таймеры прыжка и проверка подтягивания
    if (this.onGround) {
      this.coyoteTimer = CONFIG.coyoteTime;
    } else {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - dt);
    }
    this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);

    if (this.keys['Space']) {
      if (this.tryStartMantle()) {
        this._syncCameraTransform(dt);
        return;
      }
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0 && !this.isCrouching && !waterPen.waistDeep) {
      const jumpVel = Math.sqrt(2 * CONFIG.gravity * CONFIG.jumpHeight) * (waterPen.wading ? 0.72 : 1.0);
      this.velocity.y = jumpVel;
      this.onGround = false;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      if (waterPen.wading) SoundFX.stepWater(true);
      else SoundFX.step(true, this.groundMaterial === 'metal');
    }

    // Гравитация
    this.prevVelY = this.velocity.y;
    this.velocity.y -= CONFIG.gravity * dt;
    if (this.velocity.y < -34) this.velocity.y = -34;

    // Перемещение и коллизии
    this._moveAndCollide(dt);

    // Покачивание камеры и шаги
    const horizSpeed = Math.hypot(this.velocity.x, this.velocity.z);
    if (this.onGround && horizSpeed > 0.22) {
      const speedRatio = horizSpeed / Math.max(1, CONFIG.walkSpeed);
      const fatigueHeavy = 1.0 + (1.0 - this.stamina) * 0.55;
      this.bobPhase += dt * (6.2 + speedRatio * 2.8);
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, Math.min(1.4, speedRatio) * fatigueHeavy, Math.min(1, dt * 8));

      const curSin = Math.sin(this.bobPhase);
      if (this.lastBobSin >= -0.75 && curSin < -0.75) {
        if (waterPen.wading) {
          SoundFX.stepWater(heavyLoad);
        } else {
          SoundFX.step(wantsSprint || heavyLoad, this.groundMaterial === 'metal');
        }
      }
      this.lastBobSin = curSin;
    } else {
      this.bobAmount = THREE.MathUtils.lerp(this.bobAmount, 0, Math.min(1, dt * 8));
    }

    this.landDip = THREE.MathUtils.lerp(this.landDip, 0, Math.min(1, dt * 9));
    this.cameraRoll = THREE.MathUtils.lerp(this.cameraRoll, -moveR * 0.012, Math.min(1, dt * 7));

    // Виньетка усталости
    const vigEl = document.getElementById('fatigue-vignette');
    const vigOpacity = Math.max(0, (0.45 - this.stamina) / 0.45) * 0.65;
    vigEl.style.opacity = vigOpacity.toFixed(3);

    this._syncCameraTransform(dt);
  }

  _getTerrainGrad(x, z) {
    const eps = 0.45;
    const y = this.world.getTerrainHeight(x, z);
    const gx = (this.world.getTerrainHeight(x + eps, z) - this.world.getTerrainHeight(x - eps, z)) / (2 * eps);
    const gz = (this.world.getTerrainHeight(x, z + eps) - this.world.getTerrainHeight(x, z - eps)) / (2 * eps);
    return { y, gx, gz, slope: Math.hypot(gx, gz) };
  }

  _moveAndCollide(dt) {
    const r = CONFIG.playerRadius;
    const h = this.currentHeight;
    const wasOnGround = this.onGround;
    const prevX = this.position.x;
    const prevY = this.position.y;
    const prevZ = this.position.z;

    const maxSlopeTan = Math.tan(THREE.MathUtils.degToRad(38)); // 38° — крутая скала блокирует шаг

    // 1. Проверка крутизны склона (> 38°) напрямую по getQuarryHeight(x, z)
    let targetX = prevX + this.velocity.x * dt;
    let targetZ = prevZ + this.velocity.z * dt;

    if (this.world.terrainHeightFn) {
      const prevSample = this._getTerrainGrad(prevX, prevZ);
      const nextSample = this._getTerrainGrad(targetX, targetZ);
      const stepDist = Math.hypot(targetX - prevX, targetZ - prevZ);
      const stepSlope = stepDist > 0.0001 ? (nextSample.y - prevSample.y) / stepDist : 0;
      const movingUphill = (nextSample.gx * (targetX - prevX) + nextSample.gz * (targetZ - prevZ)) > 0.0001;

      const hitsSteepWall =
        nextSample.y > prevY - 0.25 &&
        (stepSlope > maxSlopeTan || (nextSample.slope > maxSlopeTan && (movingUphill || nextSample.y > prevSample.y + 0.01)));

      if (hitsSteepWall) {
        const gLen = Math.hypot(nextSample.gx, nextSample.gz);
        if (gLen > 0.0001) {
          const nx = -nextSample.gx / gLen;
          const nz = -nextSample.gz / gLen;
          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
          const slideX = prevX + this.velocity.x * dt;
          const slideZ = prevZ + this.velocity.z * dt;
          const slideSample = this._getTerrainGrad(slideX, slideZ);
          const slideDist = Math.hypot(slideX - prevX, slideZ - prevZ);
          const slideStepSlope = slideDist > 0.0001 ? (slideSample.y - prevSample.y) / slideDist : 0;
          const slideBad =
            slideSample.y > prevY - 0.25 &&
            (slideStepSlope > maxSlopeTan || (slideSample.slope > maxSlopeTan && slideSample.y > prevSample.y + 0.01));

          if (!slideBad) {
            targetX = slideX;
            targetZ = slideZ;
          } else {
            targetX = prevX;
            targetZ = prevZ;
          }
        } else {
          targetX = prevX;
          targetZ = prevZ;
          this.velocity.x = 0;
          this.velocity.z = 0;
        }
      }
    }

    // Применяем проверенный горизонтальный шаг
    this.position.x = targetX;
    this.position.z = targetZ;

    // 2. Коллизии с боксами (бытовка, блоки, шлагбаум, завал) и цилиндрами (валуны, бочки, столб)
    let stepUpTargetY = -Infinity;

    for (let iter = 0; iter < 3; iter++) {
      for (const b of this.world.boxes) {
        if (b.enabled === false) continue;
        if (this.position.y + h <= b.minY + 0.04 || this.position.y >= b.maxY - 0.02) {
          continue;
        }

        const cx = Math.max(b.minX, Math.min(this.position.x, b.maxX));
        const cz = Math.max(b.minZ, Math.min(this.position.z, b.maxZ));
        const dx = this.position.x - cx;
        const dz = this.position.z - cz;
        const distSq = dx * dx + dz * dz;

        if (distSq < r * r) {
          const stepDiff = b.maxY - this.position.y;
          if (
            stepDiff > 0 &&
            stepDiff <= CONFIG.stepHeight &&
            this.velocity.y <= 0.6 &&
            this.world.canStandAt(this.position.x, b.maxY + 0.01, this.position.z, r * 0.92, h)
          ) {
            if (b.maxY > stepUpTargetY) stepUpTargetY = b.maxY;
            continue;
          }

          const dist = Math.sqrt(distSq);
          let nx = 0, nz = 0, pen = 0;
          if (dist > 0.0001) {
            nx = dx / dist;
            nz = dz / dist;
            pen = r - dist;
          } else {
            const dL = Math.abs(this.position.x - b.minX);
            const dR = Math.abs(b.maxX - this.position.x);
            const dF = Math.abs(this.position.z - b.minZ);
            const dB = Math.abs(b.maxZ - this.position.z);
            const m = Math.min(dL, dR, dF, dB);
            if (m === dL) { nx = -1; pen = dL + r; }
            else if (m === dR) { nx = 1; pen = dR + r; }
            else if (m === dF) { nz = -1; pen = dF + r; }
            else { nz = 1; pen = dB + r; }
          }

          this.position.x += nx * pen;
          this.position.z += nz * pen;

          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
        }
      }

      for (const c of this.world.cylinders) {
        if (c.enabled === false) continue;
        if (this.position.y + h <= c.minY + 0.04 || this.position.y >= c.maxY - 0.02) {
          continue;
        }
        const dx = this.position.x - c.x;
        const dz = this.position.z - c.z;
        const minDist = r + c.radius;
        const distSq = dx * dx + dz * dz;
        if (distSq < minDist * minDist) {
          const stepDiff = c.maxY - this.position.y;
          if (
            stepDiff > 0 &&
            stepDiff <= CONFIG.stepHeight &&
            this.velocity.y <= 0.6 &&
            this.world.canStandAt(this.position.x, c.maxY + 0.01, this.position.z, r * 0.92, h)
          ) {
            if (c.maxY > stepUpTargetY) stepUpTargetY = c.maxY;
            continue;
          }
          const dist = Math.sqrt(distSq);
          const nx = dist > 0.0001 ? dx / dist : 1;
          const nz = dist > 0.0001 ? dz / dist : 0;
          const pen = minDist - dist;
          this.position.x += nx * pen;
          this.position.z += nz * pen;
          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
        }
      }

      for (const o of this.world.obbs) {
        if (o.enabled === false) continue;
        const minY = o.cy - o.halfH;
        const maxY = o.cy + o.halfH;
        if (this.position.y + h <= minY + 0.04 || this.position.y >= maxY - 0.02) {
          continue;
        }

        const dx = this.position.x - o.cx;
        const dz = this.position.z - o.cz;
        const cos = Math.cos(o.yaw);
        const sin = Math.sin(o.yaw);
        const lx = dx * cos - dz * sin;
        const lz = dx * sin + dz * cos;

        const clx = Math.max(-o.halfW, Math.min(lx, o.halfW));
        const clz = Math.max(-o.halfL, Math.min(lz, o.halfL));
        const dlx = lx - clx;
        const dlz = lz - clz;
        const distSq = dlx * dlx + dlz * dlz;

        if (distSq < r * r) {
          const stepDiff = maxY - this.position.y;
          if (
            stepDiff > 0 &&
            stepDiff <= CONFIG.stepHeight &&
            this.velocity.y <= 0.6 &&
            this.world.canStandAt(this.position.x, maxY + 0.01, this.position.z, r * 0.92, h)
          ) {
            if (maxY > stepUpTargetY) stepUpTargetY = maxY;
            continue;
          }

          const dist = Math.sqrt(distSq);
          let lnx = 0, lnz = 0, pen = 0;
          if (dist > 0.0001) {
            lnx = dlx / dist;
            lnz = dlz / dist;
            pen = r - dist;
          } else {
            const dL = Math.abs(lx + o.halfW);
            const dR = Math.abs(o.halfW - lx);
            const dF = Math.abs(lz + o.halfL);
            const dB = Math.abs(o.halfL - lz);
            const m = Math.min(dL, dR, dF, dB);
            if (m === dL) { lnx = -1; pen = dL + r; }
            else if (m === dR) { lnx = 1; pen = dR + r; }
            else if (m === dF) { lnz = -1; pen = dF + r; }
            else { lnz = 1; pen = dB + r; }
          }

          const nx = lnx * cos + lnz * sin;
          const nz = -lnx * sin + lnz * cos;
          this.position.x += nx * pen;
          this.position.z += nz * pen;

          const vn = this.velocity.x * nx + this.velocity.z * nz;
          if (vn < 0) {
            this.velocity.x -= vn * nx;
            this.velocity.z -= vn * nz;
          }
          if (o.onHitPlayer) o.onHitPlayer(o);
        }
      }
    }

    if (stepUpTargetY > this.position.y) {
      this.position.y = stepUpTargetY;
      if (this.velocity.y < 0) this.velocity.y = 0;
    }

    // 3. Вертикальное движение и опора (боксы, цилиндры, рампы + прямой пол getQuarryHeight)
    this.position.y += this.velocity.y * dt;
    this.onGround = false;
    let standingOnBox = false;

    for (const b of this.world.boxes) {
      if (b.enabled === false) continue;
      const cx = Math.max(b.minX, Math.min(this.position.x, b.maxX));
      const cz = Math.max(b.minZ, Math.min(this.position.z, b.maxZ));
      const dx = this.position.x - cx;
      const dz = this.position.z - cz;
      if (dx * dx + dz * dz >= (r - 0.02) * (r - 0.02)) continue;

      if (this.velocity.y <= 0 && this.position.y <= b.maxY + 0.05 && this.position.y >= b.maxY - 0.45) {
        this.position.y = b.maxY;
        this.velocity.y = 0;
        this.onGround = true;
        standingOnBox = true;
        this.groundMaterial = b.materialType || 'concrete';
      } else if (this.velocity.y > 0 && this.position.y + h >= b.minY && this.position.y < b.minY) {
        this.position.y = b.minY - h;
        this.velocity.y = 0;
      }
    }

    for (const c of this.world.cylinders) {
      if (c.enabled === false) continue;
      const dx = this.position.x - c.x;
      const dz = this.position.z - c.z;
      const checkR = c.radius + r - 0.02;
      if (dx * dx + dz * dz >= checkR * checkR) continue;
      if (this.velocity.y <= 0 && this.position.y <= c.maxY + 0.05 && this.position.y >= c.maxY - 0.45) {
        this.position.y = c.maxY;
        this.velocity.y = 0;
        this.onGround = true;
        standingOnBox = true;
        this.groundMaterial = c.materialType || 'concrete';
      }
    }

    for (const rmp of this.world.ramps) {
      if (rmp.enabled === false) continue;
      if (this.position.x + r * 0.6 < rmp.minX || this.position.x - r * 0.6 > rmp.maxX) continue;
      if (this.position.z + r * 0.6 < rmp.minZ || this.position.z - r * 0.6 > rmp.maxZ) continue;
      const ry = this.world.getRampSurfaceY(rmp, this.position.x, this.position.z);
      if (this.velocity.y <= 0.5 && this.position.y <= ry + 0.25 && this.position.y >= ry - 0.55) {
        this.position.y = ry;
        this.velocity.y = 0;
        this.onGround = true;
        standingOnBox = true;
        this.groundMaterial = rmp.materialType || 'metal';
      }
    }

    for (const o of this.world.obbs) {
      if (o.enabled === false) continue;
      const minY = o.cy - o.halfH;
      const maxY = o.cy + o.halfH;
      const dx = this.position.x - o.cx;
      const dz = this.position.z - o.cz;
      const cos = Math.cos(o.yaw);
      const sin = Math.sin(o.yaw);
      const lx = dx * cos - dz * sin;
      const lz = dx * sin + dz * cos;
      const clx = Math.max(-o.halfW, Math.min(lx, o.halfW));
      const clz = Math.max(-o.halfL, Math.min(lz, o.halfL));
      const dlx = lx - clx;
      const dlz = lz - clz;
      if (dlx * dlx + dlz * dlz >= (r - 0.02) * (r - 0.02)) continue;

      if (this.velocity.y <= 0 && this.position.y <= maxY + 0.05 && this.position.y >= maxY - 0.45) {
        this.position.y = maxY;
        this.velocity.y = 0;
        this.onGround = true;
        standingOnBox = true;
        this.groundMaterial = o.materialType || 'metal';
      } else if (this.velocity.y > 0 && this.position.y + h >= minY && this.position.y < minY) {
        this.position.y = minY - h;
        this.velocity.y = 0;
      }
    }

    // Прямая высота земли из getQuarryHeight(x, z) — провалиться сквозь дорогу невозможно
    const ty = this.world.getTerrainHeight(this.position.x, this.position.z);
    if (this.position.y <= ty + 0.03) {
      this.position.y = ty;
      if (this.velocity.y < 0) this.velocity.y = 0;
      this.onGround = true;
      this.groundMaterial = 'concrete';
    } else if (!standingOnBox && wasOnGround && this.velocity.y <= 0 && this.position.y - ty <= 0.46) {
      this.position.y = ty;
      this.velocity.y = 0;
      this.onGround = true;
      this.groundMaterial = 'concrete';
    }

    // Если игрок оказался на слишком крутой скале (> 38°) — мягко сползает вниз по склону
    if (!standingOnBox && this.onGround && this.world.terrainHeightFn) {
      const curGrad = this._getTerrainGrad(this.position.x, this.position.z);
      if (curGrad.slope > maxSlopeTan + 0.06) {
        const gLen = curGrad.slope || 1;
        const slideSpeed = Math.min(7.0, (curGrad.slope - maxSlopeTan) * 8.5);
        this.velocity.x += (-curGrad.gx / gLen) * slideSpeed * dt * 5.0;
        this.velocity.z += (-curGrad.gz / gLen) * slideSpeed * dt * 5.0;
      }
    }

    if (!wasOnGround && this.onGround && this.prevVelY < -3.2) {
      SoundFX.land(Math.abs(this.prevVelY) / 9.0);
      this.landDip = Math.max(-0.14, this.prevVelY * 0.012);
    }
  }

  _syncCameraTransform(dt) {
    const bobY = Math.sin(this.bobPhase) * 0.036 * this.bobAmount;
    const bobX = Math.cos(this.bobPhase * 0.5) * 0.022 * this.bobAmount;
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let shX = 0, shY = 0, shPitch = 0, shYaw = 0, shRoll = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      this.shakeTime += dt;
      const k = this.shakeTimer / Math.max(0.001, this.shakeDuration);
      const env = k * k;
      const amp = this.shakeIntensity * env;
      const t = this.shakeTime;
      shX = (Math.sin(t * 47.0) + Math.cos(t * 73.0) * 0.5) * amp * 1.1;
      shY = (Math.cos(t * 53.0) + Math.sin(t * 89.0) * 0.5) * amp * 1.3;
      shPitch = Math.sin(t * 41.0) * amp * 0.65;
      shYaw = Math.cos(t * 37.0) * amp * 0.55;
      shRoll = Math.sin(t * 59.0) * amp * 0.85;
    }

    this.camera.position.set(
      this.position.x + rightX * (bobX + shX),
      this.position.y + this.currentEyeHeight + bobY + this.landDip + shY,
      this.position.z + rightZ * (bobX + shX)
    );
    this.camera.rotation.set(
      this.pitch + shPitch,
      this.yaw + shYaw,
      this.cameraRoll + shRoll,
      'YXZ'
    );
  }
}

// =========================================================================
// === MODULE: VIEWMODEL (PS1-РУКИ, ФОНАРИК, ЛОПАТА, ПИСТОЛЕТ ГЕЛЯ, КАТУШКА) ===
// =========================================================================
export class ViewModel {
  constructor(camera) {
    this.camera = camera;
    this.root = new THREE.Group();
    this.camera.add(this.root);

    const sleeveMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.robeSleeve }));
    const gloveMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.canvasGlove }));
    const flashMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.flashlightMetal }));
    const rustToolMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.rustMetal, color: 0x7b8286 }));
    const darkSteelMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.rustMetal, color: 0x3b4044 }));
    const woodHandleMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x7c6044 }));
    const brassMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xb98d44 }));
    const hazardMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.hazard }));

    this.lensMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x3b4244 }));

    const buildArm = (side) => {
      const g = new THREE.Group();

      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.056, 0.068, 0.40, 7), sleeveMat);
      sleeve.rotation.x = Math.PI / 2;
      sleeve.position.set(0, -0.01, 0.24);

      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.058, 0.07, 7), sleeveMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(0, -0.004, 0.05);

      const mitten = new THREE.Mesh(new THREE.SphereGeometry(0.056, 7, 5), gloveMat);
      mitten.scale.set(0.86, 0.78, 1.38);
      mitten.position.set(0, 0, -0.04);

      const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.017, 0.020, 0.065, 6), gloveMat);
      thumb.rotation.x = Math.PI / 2 - 0.35;
      thumb.rotation.z = -side * 0.42;
      thumb.position.set(-side * 0.044, 0.018, -0.03);

      g.add(sleeve, cuff, mitten, thumb);
      return g;
    };

    this.rightArm = buildArm(1);
    this.leftArm = buildArm(-1);
    this.root.add(this.rightArm, this.leftArm);

    // 1. Низкополигональный промышленный фонарик в правой руке
    this.flashlightGroup = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.024, 0.21, 8), flashMat);
    body.rotation.x = Math.PI / 2;
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.040, 0.027, 0.06, 8), flashMat);
    head.rotation.x = Math.PI / 2;
    head.position.z = -0.12;
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.034, 8), this.lensMat);
    lens.position.z = -0.151;
    lens.rotation.y = Math.PI;

    this.beamConeMat = new THREE.MeshBasicMaterial({
      color: 0xcbe0ec,
      transparent: true,
      opacity: 0.055,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });
    const beamConeGeo = new THREE.ConeGeometry(0.75, 4.6, 10, 1, true);
    beamConeGeo.translate(0, -2.3, 0);
    beamConeGeo.rotateX(-Math.PI / 2);
    this.beamCone = new THREE.Mesh(beamConeGeo, this.beamConeMat);
    this.beamCone.position.z = -0.15;

    this.flashlightGroup.add(body, head, lens, this.beamCone);
    this.flashlightGroup.position.set(0.0, 0.024, -0.085);
    this.rightArm.add(this.flashlightGroup);

    // 2. Низкополигональная PS1-лопата (деревянный черенок + грязный металлический штык)
    this.shovelGroup = new THREE.Group();
    const shovShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.68, 6), woodHandleMat);
    shovShaft.rotation.x = Math.PI / 2;
    shovShaft.position.set(0, 0.01, -0.16);
    const shovSocket = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.018, 0.09, 6), darkSteelMat);
    shovSocket.rotation.x = Math.PI / 2;
    shovSocket.position.set(0, 0.01, -0.50);
    const shovBlade = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.016, 0.20), rustToolMat);
    shovBlade.position.set(0, -0.004, -0.62);
    shovBlade.rotation.x = 0.14;
    const shovLipL = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.17), darkSteelMat);
    shovLipL.position.set(-0.072, 0.008, -0.61);
    shovLipL.rotation.x = 0.14;
    const shovLipR = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.028, 0.17), darkSteelMat);
    shovLipR.position.set(0.072, 0.008, -0.61);
    shovLipR.rotation.x = 0.14;
    this.shovelGroup.add(shovShaft, shovSocket, shovBlade, shovLipL, shovLipR);
    this.shovelGroup.position.set(-0.02, 0.02, -0.04);
    this.shovelGroup.rotation.set(0.18, 0.24, -0.22);
    this.shovelGroup.visible = false;
    this.rightArm.add(this.shovelGroup);

    // 3. Заправочный пистолет / металлическая насадка для подачи эмульсионного геля
    this.gelNozzleGroup = new THREE.Group();
    const gunGrip = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.11, 0.052), darkSteelMat);
    gunGrip.position.set(0, -0.03, -0.04);
    gunGrip.rotation.x = 0.25;
    const gunValve = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.058, 0.14), rustToolMat);
    gunValve.position.set(0, 0.032, -0.08);
    const gunPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.019, 0.28, 7), darkSteelMat);
    gunPipe.rotation.x = Math.PI / 2;
    gunPipe.position.set(0, 0.035, -0.25);
    const gunTip = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.018, 0.06, 7), brassMat);
    gunTip.rotation.x = Math.PI / 2;
    gunTip.position.set(0, 0.035, -0.40);
    const gunCollar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.04, 7), hazardMat);
    gunCollar.rotation.x = Math.PI / 2;
    gunCollar.position.set(0, 0.035, -0.15);
    const gunHoseStub = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.024, 0.14, 6), darkSteelMat);
    gunHoseStub.position.set(0, -0.10, -0.02);
    gunHoseStub.rotation.x = -0.35;
    this.gelNozzleGroup.add(gunGrip, gunValve, gunPipe, gunTip, gunCollar, gunHoseStub);
    this.gelNozzleGroup.position.set(0, 0.02, -0.05);
    this.gelNozzleGroup.visible = false;
    this.rightArm.add(this.gelNozzleGroup);

    // 4. Ручная катушка размотки кабеля при прокладке схемы 3-4-2-5-1-6
    this.cableReelGroup = new THREE.Group();
    this.cableReelCore = new THREE.Group();
    const rFlangeL = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.016, 8), woodHandleMat);
    rFlangeL.rotation.z = Math.PI / 2;
    rFlangeL.position.x = -0.055;
    const rFlangeR = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.016, 8), woodHandleMat);
    rFlangeR.rotation.z = Math.PI / 2;
    rFlangeR.position.x = 0.055;
    const rWireCore = new THREE.Mesh(new THREE.CylinderGeometry(0.072, 0.072, 0.095, 8), darkSteelMat);
    rWireCore.rotation.z = Math.PI / 2;
    const rBand = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.076, 0.024, 8), hazardMat);
    rBand.rotation.z = Math.PI / 2;
    this.cableReelCore.add(rFlangeL, rFlangeR, rWireCore, rBand);
    const rAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.15, 6), rustToolMat);
    rAxle.rotation.z = Math.PI / 2;
    this.cableReelGroup.add(this.cableReelCore, rAxle);
    this.cableReelGroup.position.set(-0.02, 0.045, -0.14);
    this.cableReelGroup.rotation.set(0.16, -0.32, 0.12);
    this.cableReelGroup.visible = false;
    this.rightArm.add(this.cableReelGroup);

    // Реальный прожектор SpotLight, жестко привязанный к камере
    this.spotLight = new THREE.SpotLight(0xd9ebf7, 0, 44, Math.PI / 5.4, 0.52, 1.25);
    this.spotLight.position.set(0.16, -0.10, -0.18);
    this.spotTarget = new THREE.Object3D();
    this.spotTarget.position.set(0.0, -0.06, -8.0);
    this.camera.add(this.spotLight, this.spotTarget);
    this.spotLight.target = this.spotTarget;

    this.rightRaise = 0;
    this.leftRaise = 0;
    this.actionPhase = 0;
    this.rightArm.visible = false;
    this.leftArm.visible = false;
  }

  update(dt, player, mode, heldMass, showFlashlightModel, flashlightOn, opts = {}) {
    // Полностью и мгновенно скрываем ViewModel при поездке в кабине БелАЗа (без мерцания перед камерой)
    if (opts.inCab) {
      this.root.visible = false;
      this.rightArm.visible = false;
      this.leftArm.visible = false;
      this.rightRaise = 0;
      this.leftRaise = 0;
      this.spotLight.intensity = 0.0;
      return;
    }
    this.root.visible = true;

    const wantRight = (mode !== 'empty');
    const wantLeft = (mode === 'heavyItem');
    const speed = Math.min(1, dt * 14);

    this.rightRaise = THREE.MathUtils.lerp(this.rightRaise, wantRight ? 1 : 0, speed);
    this.leftRaise = THREE.MathUtils.lerp(this.leftRaise, wantLeft ? 1 : 0, speed);

    this.rightArm.visible = this.rightRaise > 0.02;
    this.leftArm.visible = this.leftRaise > 0.02;

    const heavyFactor = heldMass >= CONFIG.mantleHeavyLimit ? 1.65 : 1.0;
    const bobX = Math.cos(player.bobPhase * 0.5) * 0.014 * player.bobAmount * heavyFactor;
    const bobY = Math.sin(player.bobPhase) * 0.017 * player.bobAmount * heavyFactor;
    const stepDip = Math.min(0, Math.sin(player.bobPhase)) * 0.012 * player.bobAmount * (heavyFactor - 0.65);

    let rx = 0.25, ry = -0.22, rz = -0.36;
    let rRotX = 0.04, rRotY = -0.12, rRotZ = 0.08;

    if (mode === 'lightItem') {
      rx = 0.23; ry = -0.25; rz = -0.44;
      rRotX = 0.14; rRotY = -0.22; rRotZ = 0.12;
    } else if (mode === 'heavyItem') {
      rx = 0.27; ry = -0.27; rz = -0.46;
      rRotX = 0.20; rRotY = -0.28; rRotZ = 0.18;
    } else if (mode === 'shovel') {
      rx = 0.26; ry = -0.23; rz = -0.35;
      rRotX = -0.06; rRotY = -0.18; rRotZ = 0.14;
      if (opts.toolAction === 'shovel') {
        this.actionPhase += dt * 10.5;
        const dig = Math.sin(this.actionPhase);
        const scoop = Math.max(0, dig);
        rx -= scoop * 0.06;
        ry -= scoop * 0.085;
        rz -= scoop * 0.12;
        rRotX -= scoop * 0.42;
        rRotZ += Math.cos(this.actionPhase) * 0.16;
      } else {
        this.actionPhase = 0;
      }
    } else if (mode === 'gelNozzle') {
      this.actionPhase += dt * 44.0;
      const vibX = Math.sin(this.actionPhase) * 0.0045;
      const vibY = Math.cos(this.actionPhase * 1.27) * 0.0045;
      rx = 0.22 + vibX;
      ry = -0.21 + vibY;
      rz = -0.34;
      rRotX = -0.18;
      rRotY = -0.14;
      rRotZ = 0.06;
    } else if (mode === 'cableReel') {
      rx = 0.24; ry = -0.24; rz = -0.38;
      rRotX = 0.10; rRotY = -0.20; rRotZ = 0.08;
      const moveSpd = Math.hypot(player.velocity.x, player.velocity.z);
      if (moveSpd > 0.2) {
        this.cableReelCore.rotation.x -= dt * moveSpd * 3.8;
      }
    }

    const rDrop = (1 - this.rightRaise) * 0.34;
    this.rightArm.position.set(rx + bobX, ry + bobY + stepDip - rDrop, rz);
    this.rightArm.rotation.set(rRotX - rDrop * 1.1, rRotY, rRotZ);

    const lDrop = (1 - this.leftRaise) * 0.34;
    this.leftArm.position.set(-0.27 + bobX, -0.27 + bobY + stepDip - lDrop, -0.46);
    this.leftArm.rotation.set(0.20 - lDrop * 1.1, 0.28, -0.18);

    // Переключение видимых моделей инструментов в правой руке
    this.flashlightGroup.visible = !!showFlashlightModel;
    this.shovelGroup.visible = (mode === 'shovel');
    this.gelNozzleGroup.visible = (mode === 'gelNozzle');
    this.cableReelGroup.visible = (mode === 'cableReel');

    this.beamCone.visible = !!showFlashlightModel && !!flashlightOn;
    this.lensMat.color.setHex(flashlightOn ? 0xeef8ff : 0x2f3538);
    this.spotLight.intensity = flashlightOn ? 38.0 : 0.0;
  }
}
