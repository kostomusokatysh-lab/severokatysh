import * as THREE from 'three';
import { CONFIG } from './config.js';
import { SoundFX } from './audio.js';

// =========================================================================
// === MODULE: INVENTORY (6-СЛОТОВЫЙ ПОЯСНОЙ ИНВЕНТАРЬ И ФОНАРИК) ===
// =========================================================================
export class InventorySystem {
  constructor() {
    this.slots = [
      { id: 'flashlight', type: 'flashlight', label: 'ФОНАРИК' },
      null,
      null,
      null,
      null,
      null
    ];
    this.activeIndex = 0;
    this.flashlightOn = false;
    this.hudTimer = 0;
    this.hudEl = document.getElementById('inventory-hud');
    this._renderHUD();
  }

  getActiveItem() {
    return this.slots[this.activeIndex];
  }

  showHUD(duration = 2.5) {
    this.hudTimer = duration;
    this._renderHUD();
    this.hudEl.classList.add('visible');
  }

  selectSlot(index) {
    if (index < 0 || index >= this.slots.length) return;
    this.activeIndex = index;
    SoundFX.rustle();
    this.showHUD(2.5);
  }

  cycleSlot(dir) {
    const len = this.slots.length;
    this.activeIndex = (this.activeIndex + dir + len) % len;
    SoundFX.rustle();
    this.showHUD(2.5);
  }

  toggleFlashlight() {
    this.flashlightOn = !this.flashlightOn;
    SoundFX.flashlightClick(this.flashlightOn);
    this.showHUD(2.5);
  }

  storeItem(itemObj) {
    if (itemObj && itemObj.id) {
      const existingIdx = this.slots.findIndex((s) => s && s.id === itemObj.id);
      if (existingIdx !== -1) {
        this.showHUD(2.5);
        return existingIdx;
      }
    }
    for (let i = 1; i < this.slots.length; i++) {
      if (!this.slots[i]) {
        this.slots[i] = itemObj;
        this.showHUD(2.5);
        return i;
      }
    }
    return -1;
  }

  hasItem(id) {
    return this.slots.some((s) => s && s.id === id);
  }

  takeFromSlot(index) {
    if (index <= 0 || index >= this.slots.length) return null;
    const item = this.slots[index];
    this.slots[index] = null;
    this.showHUD(2.5);
    return item;
  }

  serialize() {
    return this.slots
      .filter(Boolean)
      .map((item) => ({
        id: item.id || item.type || 'item',
        type: item.type || 'tool',
        label: item.label || 'ПРЕДМЕТ'
      }));
  }

  restoreItems(itemsArray = []) {
    this.slots = [
      { id: 'flashlight', type: 'flashlight', label: 'ФОНАРИК' },
      null,
      null,
      null,
      null,
      null
    ];
    this.activeIndex = 0;
    this.flashlightOn = false;
    for (const raw of itemsArray) {
      if (!raw || raw.id === 'flashlight' || raw.type === 'flashlight') continue;
      this.storeItem({
        id: raw.id || raw.type || 'item',
        type: raw.type === 'pickup' ? 'tool' : (raw.type || 'tool'),
        label: raw.label || 'ПРЕДМЕТ'
      });
    }
    this._renderHUD();
  }

  _renderHUD() {
    let html = '';
    for (let i = 0; i < this.slots.length; i++) {
      const item = this.slots[i];
      const isActive = (i === this.activeIndex);
      const name = item ? item.label : 'ПУСТО';
      const stateHtml = (item && item.type === 'flashlight')
        ? `<span class="inv-state">${this.flashlightOn ? 'ВКЛ' : 'ВЫКЛ'}</span>`
        : '';
      html += `
        <div class="inv-slot${isActive ? ' active' : ''}">
          <span class="inv-dash"></span>
          <span class="inv-num">${i + 1}</span>
          <span>${name}</span>
          ${stateHtml}
        </div>
      `;
    }
    this.hudEl.innerHTML = html;
  }

  update(dt) {
    if (this.hudTimer > 0) {
      this.hudTimer -= dt;
      if (this.hudTimer <= 0) {
        this.hudEl.classList.remove('visible');
      }
    }
  }
}

// =========================================================================
// === MODULE: DIALOGUE (БЕЗРАМОЧНЫЕ СУБТИТРЫ И МЫСЛИ ГЕРОЯ) ===
// =========================================================================
export class DialogueManager {
  constructor() {
    this.boxEl = document.getElementById('dialogue-box');
    this.gradEl = document.getElementById('subtitle-gradient');
    this.speakerEl = document.getElementById('dialogue-speaker');
    this.textEl = document.getElementById('dialogue-text');
    this.choicesEl = document.getElementById('dialogue-choices');
    this.footerEl = document.getElementById('dialogue-footer');
    this.toastEl = document.getElementById('thought-toast');

    this.open = false;
    this.isThought = false;
    this.nodes = null;
    this.currentNode = null;
    this.speaker = '';
    this.anchorPos = null;
    this.onCloseCallback = null;

    this.fullText = '';
    this.visibleChars = 0;
    this.charTimer = 0;
    this.charsPerSec = 44;

    this.toastTimer = 0;
  }

  isOpen() {
    return this.open;
  }

  hasChoices() {
    return !!(
      this.open &&
      this.currentNode &&
      this.currentNode.choices &&
      this.currentNode.choices.length > 0 &&
      this.visibleChars >= this.fullText.length
    );
  }

  showThought(text, duration = 3.2) {
    this.toastEl.textContent = text;
    this.toastEl.classList.add('visible');
    this.toastTimer = duration;
    if (!this.open) {
      this.gradEl.classList.add('visible');
    }
  }

  showInspect(text) {
    this.open = true;
    this.isThought = true;
    this.nodes = null;
    this.currentNode = { text, choices: [] };
    this.speaker = '';
    this.anchorPos = null;
    this._displayNode(this.currentNode);
  }

  startDialogue(speakerLabel, nodes, anchorPos, onCloseCallback = null) {
    if (!nodes || !nodes.start) return;
    this.open = true;
    this.isThought = false;
    this.nodes = nodes;
    this.speaker = speakerLabel || '';
    this.anchorPos = anchorPos ? anchorPos.clone() : null;
    this.onCloseCallback = onCloseCallback || null;
    this._displayNode(nodes.start);
  }

  _displayNode(node) {
    this.currentNode = node;
    this.fullText = node.text || '';
    this.visibleChars = 0;
    this.charTimer = 0;

    this.boxEl.classList.add('visible');
    this.boxEl.classList.toggle('thought-mode', this.isThought);
    this.gradEl.classList.add('visible');
    this.toastEl.classList.remove('visible');
    this.toastTimer = 0;

    this.speakerEl.textContent = this.isThought ? '' : this.speaker;
    this.textEl.textContent = '';
    this.choicesEl.innerHTML = '';
    this.footerEl.textContent = '';
  }

  _renderChoices() {
    this.choicesEl.innerHTML = '';
    const choices = (this.currentNode && this.currentNode.choices) || [];
    if (choices.length > 0) {
      choices.forEach((ch, idx) => {
        const btn = document.createElement('button');
        btn.className = 'dialogue-choice';
        btn.innerHTML = `<span class="choice-dash">—</span><span class="choice-num">${idx + 1}</span><span>${ch.label}</span>`;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.selectChoice(idx + 1);
        });
        this.choicesEl.appendChild(btn);
      });
      this.footerEl.textContent = '1–3 ВЫБОР';
    } else {
      this.footerEl.textContent = 'E — ПРОДОЛЖИТЬ';
    }
  }

  selectChoice(num) {
    if (!this.open || !this.currentNode || !this.currentNode.choices) return;
    if (this.visibleChars < this.fullText.length) {
      this.visibleChars = this.fullText.length;
      this.textEl.textContent = this.fullText;
      this._renderChoices();
      return;
    }
    const ch = this.currentNode.choices[num - 1];
    if (!ch) return;
    if (ch.onSelect) ch.onSelect();
    if (ch.next && this.nodes && this.nodes[ch.next]) {
      this._displayNode(this.nodes[ch.next]);
    } else {
      this.close();
    }
  }

  advanceOrClose() {
    if (!this.open) return;
    if (this.visibleChars < this.fullText.length) {
      this.visibleChars = this.fullText.length;
      this.textEl.textContent = this.fullText;
      this._renderChoices();
      return;
    }
    if (this.currentNode && this.currentNode.choices && this.currentNode.choices.length > 0) {
      return;
    }
    this.close();
  }

  close() {
    const cb = this.onCloseCallback;
    this.onCloseCallback = null;
    this.open = false;
    this.nodes = null;
    this.currentNode = null;
    this.anchorPos = null;
    this.boxEl.classList.remove('visible');
    this.choicesEl.innerHTML = '';
    this.footerEl.textContent = '';
    if (this.toastTimer <= 0) {
      this.gradEl.classList.remove('visible');
    }
    if (cb) cb();
  }

  update(dt, playerPos) {
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) {
        this.toastEl.classList.remove('visible');
        if (!this.open) {
          this.gradEl.classList.remove('visible');
        }
      }
    }

    if (!this.open) return;

    // Если игрок отошел от NPC дальше 4 м — диалог обрывается сам
    if (this.anchorPos && playerPos) {
      const dist = playerPos.distanceTo(this.anchorPos);
      if (dist > CONFIG.dialogueBreakDistance) {
        this.close();
        return;
      }
    }

    if (this.visibleChars < this.fullText.length) {
      this.charTimer += dt * this.charsPerSec;
      const prevCount = this.visibleChars;
      const nextCount = Math.min(this.fullText.length, Math.floor(this.charTimer));
      if (nextCount > prevCount) {
        this.visibleChars = nextCount;
        this.textEl.textContent = this.fullText.slice(0, this.visibleChars);
        if (!this.isThought && this.visibleChars % 3 === 0) {
          SoundFX.voiceBlip();
        }
        if (this.visibleChars >= this.fullText.length) {
          this._renderChoices();
        }
      }
    }
  }
}

// =========================================================================
// === MODULE: INTERACTION (ЛУЧЕВОЙ ПОИСК, ПРЕДМЕТЫ, РЫЧАГИ И NPC) ===
// =========================================================================
export class InteractionSystem {
  constructor(camera, world, dialogue, inventory) {
    this.camera = camera;
    this.world = world;
    this.dialogue = dialogue;
    this.inventory = inventory;

    this.entries = [];
    this.physicsItems = [];
    this.heldItem = null;
    this.hovered = null;

    this.raycaster = new THREE.Raycaster();
    this.screenCenter = new THREE.Vector2(0, 0);
    this.tmpDir = new THREE.Vector3();
    this.tmpRight = new THREE.Vector3();
    this.tmpUp = new THREE.Vector3();
    this.tmpWorldPos = new THREE.Vector3();

    this.dotEl = document.getElementById('crosshair-dot');
    this.promptEl = document.getElementById('interact-prompt');
    this.heldHintEl = document.getElementById('held-hint');
    this.holdWrapEl = document.getElementById('hold-progress-wrap');
    this.holdLabelEl = document.getElementById('hold-progress-label');
    this.holdFillEl = document.getElementById('hold-progress-fill');

    this.activeHold = null;
  }

  register(entry) {
    const item = {
      id: entry.id || null,
      isCassette: !!entry.isCassette,
      type: entry.type || 'inspect',
      label: entry.label || 'ОБЪЕКТ',
      mesh: entry.mesh,
      hitMeshes: entry.hitMeshes && entry.hitMeshes.length ? entry.hitMeshes : [entry.mesh],
      mass: entry.mass ?? 1.0,
      radius: entry.radius ?? 0.22,
      canStore: entry.canStore !== undefined ? entry.canStore : (entry.mass ?? 1.0) < CONFIG.mantleHeavyLimit,
      dialogueNodes: entry.dialogueNodes || null,
      inspectText: entry.inspectText || '',
      onInspect: entry.onInspect || null,
      onTrigger: entry.onTrigger || null,
      onPickup: entry.onPickup || null,
      onDialogueClose: entry.onDialogueClose || null,
      getHoldConfig: entry.getHoldConfig || null,
      holdDuration: entry.holdDuration || 0,
      holdLabel: entry.holdLabel || null,
      holdTool: entry.holdTool || null,
      onHoldStart: entry.onHoldStart || null,
      onHoldTick: entry.onHoldTick || null,
      onHoldComplete: entry.onHoldComplete || null,
      onHoldCancel: entry.onHoldCancel || null,
      silentTrigger: !!entry.silentTrigger,
      disabled: !!entry.disabled,
      maxDistance: entry.maxDistance || null,
      velocity: new THREE.Vector3(),
      sleeping: false,
      inInventory: false,
      holdOffset: entry.holdOffset || new THREE.Vector3(0.24, -0.22, -0.58)
    };
    for (const m of item.hitMeshes) {
      m.userData._interactEntry = item;
    }
    this.entries.push(item);
    if (item.type === 'pickup') {
      this.physicsItems.push(item);
    }
    return item;
  }

  _resolveLabel(entry) {
    if (!entry) return '';
    return typeof entry.label === 'function' ? entry.label(entry) : entry.label;
  }

  _resolveHoldConfig(entry) {
    if (!entry) return null;
    if (typeof entry.getHoldConfig === 'function') {
      return entry.getHoldConfig(entry);
    }
    if (entry.holdDuration > 0) {
      return {
        duration: entry.holdDuration,
        label: entry.holdLabel || this._resolveLabel(entry),
        tool: entry.holdTool || null
      };
    }
    return null;
  }

  getActiveHoldTool() {
    return this.activeHold ? (this.activeHold.tool || null) : null;
  }

  consumeHeldItem() {
    if (!this.heldItem) return null;
    const item = this.heldItem;
    this.heldItem = null;
    item.inInventory = true;
    item.disabled = true;
    item.sleeping = true;
    item.mesh.visible = false;
    this._updateHeldHint();
    return item;
  }

  cancelHold() {
    if (this.activeHold) {
      const done = this.activeHold;
      this.activeHold = null;
      if (done.onCancel) done.onCancel(done.target);
      else if (done.target && done.target.onHoldCancel) done.target.onHoldCancel(done.target);
    }
    if (this.holdWrapEl) {
      this.holdWrapEl.classList.remove('visible');
    }
    if (this.holdFillEl) {
      this.holdFillEl.style.width = '0%';
    }
  }

  getHeldMass() {
    return this.heldItem ? (this.heldItem.mass || 1) : 0;
  }

  reset() {
    this.cancelHold();
    this.heldItem = null;
    this.hovered = null;
    this.entries.length = 0;
    this.physicsItems.length = 0;
    if (this.dialogue) {
      if (this.dialogue.isOpen()) this.dialogue.close();
      this.dialogue.toastTimer = 0;
      if (this.dialogue.toastEl) this.dialogue.toastEl.classList.remove('visible');
      if (this.dialogue.gradEl) this.dialogue.gradEl.classList.remove('visible');
    }
    if (this.dotEl) this.dotEl.classList.remove('active');
    if (this.promptEl) this.promptEl.classList.remove('visible');
    this._updateHeldHint();
  }

  _updateHeldHint() {
    if (this.heldItem) {
      const stowPart = this.heldItem.canStore ? ' &nbsp;·&nbsp; <span>R</span> В КАРМАН' : '';
      this.heldHintEl.innerHTML = `${this.heldItem.label} &nbsp;·&nbsp; <span>E</span> ПОСТАВИТЬ &nbsp;·&nbsp; <span>ЛКМ</span> БРОСИТЬ${stowPart}`;
      this.heldHintEl.classList.add('visible');
    } else {
      const slotItem = this.inventory.getActiveItem();
      if (slotItem && slotItem.type === 'flashlight') {
        this.heldHintEl.innerHTML = `ФОНАРИК &nbsp;·&nbsp; <span>F</span> / <span>ЛКМ</span> ${this.inventory.flashlightOn ? 'ВЫКЛ' : 'ВКЛ'}`;
        this.heldHintEl.classList.add('visible');
      } else if (slotItem && slotItem.type === 'pickup') {
        this.heldHintEl.innerHTML = `${slotItem.label} &nbsp;·&nbsp; <span>R</span> ДОСТАТЬ`;
        this.heldHintEl.classList.add('visible');
      } else if (slotItem && slotItem.type === 'tool') {
        this.heldHintEl.innerHTML = `${slotItem.label} &nbsp;·&nbsp; НА ПОЯСЕ`;
        this.heldHintEl.classList.add('visible');
      } else {
        this.heldHintEl.classList.remove('visible');
      }
    }
  }

  _pickupItem(item) {
    if (this.heldItem) {
      this._releaseHeldItem(0.4);
    }
    item.inInventory = false;
    item.sleeping = false;
    item.velocity.set(0, 0, 0);
    item.mesh.visible = true;
    this.heldItem = item;
    SoundFX.pickup(item.mass);
    if (item.onPickup) item.onPickup(item);
    this._updateHeldHint();
  }

  _releaseHeldItem(throwSpeed = 0.0) {
    if (!this.heldItem) return;
    const item = this.heldItem;
    this.heldItem = null;

    this.camera.getWorldDirection(this.tmpDir);
    const speedFactor = Math.max(0.35, 1.15 - item.mass * 0.08);
    item.velocity.copy(this.tmpDir).multiplyScalar(throwSpeed * speedFactor);
    if (throwSpeed > 1.0) {
      item.velocity.y += 1.2 * speedFactor;
    }
    item.sleeping = false;
    SoundFX.drop(item.mass);
    this._updateHeldHint();
  }

  handleInteract() {
    if (this.dialogue.isOpen()) {
      if (!this.dialogue.hasChoices()) {
        this.dialogue.advanceOrClose();
        return;
      }
      return;
    }

    if (this.hovered) {
      const target = this.hovered;
      const holdCfg = this._resolveHoldConfig(target);
      if (holdCfg && holdCfg.duration > 0) {
        this.activeHold = {
          target,
          duration: holdCfg.duration,
          elapsed: 0,
          label: holdCfg.label || this._resolveLabel(target),
          tool: holdCfg.tool || target.holdTool || null,
          onTick: holdCfg.onTick || target.onHoldTick || null,
          onComplete: holdCfg.onComplete || target.onHoldComplete || null,
          onCancel: holdCfg.onCancel || target.onHoldCancel || null
        };
        if (holdCfg.onStart) holdCfg.onStart(target);
        else if (target.onHoldStart) target.onHoldStart(target);
        if (this.holdLabelEl) this.holdLabelEl.textContent = this.activeHold.label;
        if (this.holdFillEl) this.holdFillEl.style.width = '0%';
        if (this.holdWrapEl) this.holdWrapEl.classList.add('visible');
        return;
      }

      if (target.type === 'npc') {
        target.mesh.getWorldPosition(this.tmpWorldPos);
        this.dialogue.startDialogue(this._resolveLabel(target), target.dialogueNodes, this.tmpWorldPos, target.onDialogueClose);
        return;
      }
      if (target.type === 'inspect') {
        if (target.onInspect) target.onInspect(target);
        this.dialogue.showInspect(target.inspectText);
        return;
      }
      if (target.type === 'trigger') {
        if (!target.silentTrigger) SoundFX.lever();
        if (target.onTrigger) target.onTrigger(target);
        return;
      }
      if (target.type === 'pickup') {
        this._pickupItem(target);
        return;
      }
    }

    if (this.heldItem) {
      this._releaseHeldItem(0.6);
    }
  }

  throwOrPrimaryAction() {
    if (this.dialogue.isOpen()) return;
    if (this.heldItem) {
      this._releaseHeldItem(8.5);
      return;
    }
    const active = this.inventory.getActiveItem();
    if (active && active.type === 'flashlight') {
      this.inventory.toggleFlashlight();
      this._updateHeldHint();
    }
  }

  stowOrPullActive() {
    if (this.dialogue.isOpen()) return;
    if (this.heldItem) {
      if (!this.heldItem.canStore || this.heldItem.mass >= CONFIG.mantleHeavyLimit) {
        this.dialogue.showThought('Слишком тяжело. В карман не поместится.');
        return;
      }
      const slotIdx = this.inventory.storeItem(this.heldItem);
      if (slotIdx === -1) {
        this.dialogue.showThought('На поясе нет свободного места.');
        return;
      }
      this.heldItem.inInventory = true;
      this.heldItem.mesh.visible = false;
      this.heldItem = null;
      SoundFX.rustle();
      this._updateHeldHint();
      return;
    }

    const active = this.inventory.getActiveItem();
    if (active && active.type === 'pickup') {
      const pulled = this.inventory.takeFromSlot(this.inventory.activeIndex);
      if (pulled) {
        this._pickupItem(pulled);
      }
    }
  }

  onSlotChanged() {
    this._updateHeldHint();
  }

  update(dt, player) {
    // 1. Raycast для поиска интерактивного объекта в центре экрана
    const hitCandidates = [];
    for (const e of this.entries) {
      if (e === this.heldItem || e.inInventory || e.disabled || !e.mesh.visible) continue;
      for (const m of e.hitMeshes) hitCandidates.push(m);
    }

    this.raycaster.setFromCamera(this.screenCenter, this.camera);
    this.raycaster.far = Math.max(CONFIG.interactDistance, 4.6);
    const hits = hitCandidates.length ? this.raycaster.intersectObjects(hitCandidates, false) : [];

    this.hovered = null;
    if (hits.length > 0 && !this.dialogue.isOpen()) {
      for (const h of hits) {
        const entry = h.object.userData._interactEntry;
        if (!entry) continue;
        const limit = entry.maxDistance || CONFIG.interactDistance;
        if (h.distance <= limit) {
          this.hovered = entry;
          break;
        }
      }
    }

    if (this.hovered) {
      const holdCfg = this._resolveHoldConfig(this.hovered);
      const keyTxt = holdCfg && holdCfg.duration > 0 ? 'УДЕРЖ. E' : 'E';
      this.dotEl.classList.add('active');
      this.promptEl.innerHTML = `<span class="prompt-key">${keyTxt}</span><span>${this._resolveLabel(this.hovered)}</span>`;
      this.promptEl.classList.add('visible');
    } else {
      this.dotEl.classList.remove('active');
      this.promptEl.classList.remove('visible');
    }

    // 1.5 Прогресс удержания клавиши E для длительных операций (замер, гель, засыпка, скрутка)
    if (this.activeHold) {
      const isHoldingE = !!(player && player.keys && player.keys['KeyE']);
      if (!isHoldingE || this.dialogue.isOpen() || this.hovered !== this.activeHold.target) {
        this.cancelHold();
      } else {
        this.activeHold.elapsed += dt;
        const pct = Math.min(1, this.activeHold.elapsed / Math.max(0.05, this.activeHold.duration));
        if (this.holdFillEl) this.holdFillEl.style.width = `${(pct * 100).toFixed(1)}%`;
        if (this.holdLabelEl) this.holdLabelEl.textContent = this.activeHold.label;
        if (this.activeHold.onTick) this.activeHold.onTick(dt, pct, this.activeHold.target);
        if (this.activeHold.elapsed >= this.activeHold.duration) {
          const done = this.activeHold;
          this.activeHold = null;
          if (this.holdWrapEl) this.holdWrapEl.classList.remove('visible');
          if (this.holdFillEl) this.holdFillEl.style.width = '0%';
          if (done.onComplete) done.onComplete(done.target);
        }
      }
    }

    // 2. Жесткое удержание предмета перед камерой без лага + защита от клиппинга в стены
    if (this.heldItem) {
      const item = this.heldItem;
      this.camera.getWorldDirection(this.tmpDir);
      this.tmpRight.set(1, 0, 0).applyQuaternion(this.camera.quaternion);
      this.tmpUp.set(0, 1, 0).applyQuaternion(this.camera.quaternion);

      const isHeavy = item.mass >= CONFIG.mantleHeavyLimit;
      let dist = isHeavy ? 0.66 : 0.56;
      const offX = isHeavy ? 0.0 : item.holdOffset.x;
      const offY = isHeavy ? -0.26 : item.holdOffset.y;

      // Прижимаем предмет ближе к телу, если перед камерой стена
      this.raycaster.set(this.camera.position, this.tmpDir);
      this.raycaster.far = dist + item.radius + 0.12;
      const wallHits = this.raycaster.intersectObjects(this.world.staticMeshes, false);
      if (wallHits.length > 0) {
        dist = Math.max(0.28, wallHits[0].distance - item.radius - 0.08);
      }

      const bobScale = isHeavy ? 1.55 : 0.85;
      const stepBobY = Math.sin(player.bobPhase) * 0.016 * player.bobAmount * bobScale;
      const stepBobX = Math.cos(player.bobPhase * 0.5) * 0.012 * player.bobAmount * bobScale;

      item.mesh.position
        .copy(this.camera.position)
        .addScaledVector(this.tmpDir, dist)
        .addScaledVector(this.tmpRight, offX + stepBobX)
        .addScaledVector(this.tmpUp, offY + stepBobY);

      item.mesh.quaternion.copy(this.camera.quaternion);
    }

    // 3. Физика брошенных предметов (гравитация и коллизии с рельефом и боксами)
    for (const item of this.physicsItems) {
      if (item === this.heldItem || item.inInventory || item.sleeping) continue;

      item.velocity.y -= CONFIG.gravity * dt;
      if (item.velocity.y < -28) item.velocity.y = -28;

      item.mesh.position.addScaledVector(item.velocity, dt);
      const hitFloor = this.world.resolveSphere(item.mesh.position, item.velocity, item.radius, 0.22);

      if (hitFloor) {
        const damp = Math.exp(-8.5 * dt);
        item.velocity.x *= damp;
        item.velocity.z *= damp;
        if (item.velocity.lengthSq() < 0.015) {
          item.velocity.set(0, 0, 0);
          item.sleeping = true;
        }
      }
    }

    this._updateHeldHint();
  }
}
