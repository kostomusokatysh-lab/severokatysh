import * as THREE from 'three';
import { AUDIO } from './audio.js';
import { applyPS1Shader } from './renderer.js';
import { TEXTURES } from './textures.js';

// =========================================================================
// === MODULE: LEVEL_CRUSHING (АКТ II — ГОРИЗОНТ 0 И ЦЕХ ДРОБЛЕНИЯ ЦД-1) ===
// =========================================================================
export function buildCrushingLevel(scene, world, interaction, callbacks = {}) {
  const levelUpdaters = [];
  const localTextures = [];
  const zoneAColliders = [];
  const zoneBColliders = [];
  const zoneAInteractives = [];
  const zoneBInteractives = [];

  const setObjective = (text, duration = 4.5) => {
    if (callbacks.setObjective) callbacks.setObjective(text, duration);
  };

  // Все полы Акта II задаются явными коллайдерами и рампами — нижняя страховка -140 м
  world.setTerrain(() => -140);

  // Корневые группы двух изолированных зон Акта II
  const zoneAGroup = new THREE.Group();
  const zoneBGroup = new THREE.Group();
  zoneBGroup.visible = false;
  scene.add(zoneAGroup, zoneBGroup);

  // === ПРОЦЕДУРНЫЕ 128x128 PS1-ТЕКСТУРЫ (NearestFilter, без однотонных кубов) ===
  function makeLocalTex(drawFn, size = 128, rx = 1, ry = 1) {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    drawFn(ctx, size);
    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    localTextures.push(tex);
    return tex;
  }

  function seededRng(seed) {
    let a = seed | 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const localTex = {
    // Обшарпанный советский зелёно-серый кафель столовой ЦД-1
    canteenTile: makeLocalTex((ctx, s) => {
      const rng = seededRng(2101);
      ctx.fillStyle = '#536861';
      ctx.fillRect(0, 0, s, s);
      const step = 16;
      for (let y = 0; y < s; y += step) {
        for (let x = 0; x < s; x += step) {
          const d = Math.floor((rng() - 0.5) * 18);
          ctx.fillStyle = `rgb(${80 + d},${102 + d},${94 + d})`;
          ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
          ctx.fillStyle = 'rgba(220,235,226,0.08)';
          ctx.fillRect(x + 1, y + 1, step - 2, 2);
          if (rng() > 0.84) {
            ctx.fillStyle = '#38413e';
            ctx.fillRect(x + 3, y + 4, step - 6, step - 7);
          }
        }
      }
      // Грязные потёки и сырость
      for (let i = 0; i < 42; i++) {
        ctx.fillStyle = `rgba(34,38,34,${0.12 + rng() * 0.22})`;
        ctx.fillRect(rng() * s, rng() * s, 3 + rng() * 10, 10 + rng() * 26);
      }
    }, 128),

    // Пыльное армированное заводское стекло кабины оператора ККД
    dustyGlass: makeLocalTex((ctx, s) => {
      const rng = seededRng(2202);
      ctx.fillStyle = '#5c6e72';
      ctx.fillRect(0, 0, s, s);
      // Армированная сетка
      ctx.strokeStyle = 'rgba(30,38,40,0.45)';
      ctx.lineWidth = 1;
      for (let i = 0; i < s; i += 16) {
        ctx.beginPath();
        ctx.moveTo(i, 0); ctx.lineTo(i, s);
        ctx.moveTo(0, i); ctx.lineTo(s, i);
        ctx.stroke();
      }
      for (let i = 0; i < 380; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(180,192,188,0.16)' : 'rgba(32,38,40,0.22)';
        ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 5, 2 + rng() * 5);
      }
    }, 128),

    // Ребристая чёрно-пыльная резиновая лента конвейера
    conveyorBelt: makeLocalTex((ctx, s) => {
      const rng = seededRng(2303);
      ctx.fillStyle = '#232628';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 16) {
        ctx.fillStyle = '#34393c';
        ctx.fillRect(0, y, s, 4);
        ctx.fillStyle = '#16181a';
        ctx.fillRect(0, y + 4, s, 3);
      }
      // Продольные потёртости от руды
      for (let i = 0; i < 360; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(115,108,98,0.22)' : 'rgba(14,16,18,0.35)';
        ctx.fillRect(rng() * s, rng() * s, 2, 6 + rng() * 14);
      }
      // Края ленты
      ctx.fillStyle = '#4c4943';
      ctx.fillRect(0, 0, 5, s);
      ctx.fillRect(s - 5, 0, 5, s);
    }, 128),

    // Тёмный закопчённый цеховой бетон
    sootConcrete: makeLocalTex((ctx, s) => {
      const rng = seededRng(2404);
      ctx.fillStyle = '#474c4f';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 2) {
        for (let x = 0; x < s; x += 2) {
          const d = (rng() - 0.5) * 30;
          const v = Math.max(30, Math.min(115, Math.floor(72 + d)));
          ctx.fillStyle = `rgb(${v},${v + 2},${v + 3})`;
          ctx.fillRect(x, y, 2, 2);
        }
      }
      ctx.fillStyle = 'rgba(18,21,23,0.52)';
      ctx.fillRect(0, 62, s, 3);
      ctx.fillRect(63, 0, 2, s);
      for (let i = 0; i < 24; i++) {
        ctx.fillStyle = `rgba(22,24,25,${0.18 + rng() * 0.25})`;
        ctx.fillRect(rng() * s, rng() * s, 8 + rng() * 24, 14 + rng() * 44);
      }
    }, 128),

    // Заклёпанная тяжёлая сталь гермодверей и запретной двери
    rivetSteel: makeLocalTex((ctx, s) => {
      const rng = seededRng(2505);
      ctx.fillStyle = '#3a3f42';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 380; i++) {
        ctx.fillStyle = rng() > 0.55 ? 'rgba(116,58,32,0.34)' : 'rgba(24,27,29,0.32)';
        ctx.fillRect(rng() * s, rng() * s, 3 + rng() * 7, 3 + rng() * 10);
      }
      ctx.strokeStyle = '#1f2325';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, s - 8, s - 8);
      ctx.beginPath();
      ctx.moveTo(4, s * 0.5); ctx.lineTo(s - 4, s * 0.5);
      ctx.stroke();
      for (let p = 12; p < s; p += 16) {
        for (const q of [10, s - 12, s * 0.5 - 6, s * 0.5 + 4]) {
          ctx.fillStyle = '#1b1d1e';
          ctx.fillRect(p, q, 4, 4);
          ctx.fillStyle = '#6c7377';
          ctx.fillRect(p, q, 2, 2);
        }
      }
    }, 128),

    // Угольная схема на стене столовой ЦД-1
    charcoalDiagram: makeLocalTex((ctx, s) => {
      const rng = seededRng(2606);
      ctx.fillStyle = '#7e867f';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 350; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(42,48,44,0.18)' : 'rgba(162,168,160,0.16)';
        ctx.fillRect(rng() * s, rng() * s, 3, 3);
      }
      // Трещины кафеля
      ctx.strokeStyle = 'rgba(45,52,48,0.35)';
      ctx.lineWidth = 1;
      for (let k = 32; k < s; k += 32) {
        ctx.beginPath(); ctx.moveTo(0, k); ctx.lineTo(s, k); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(k, 0); ctx.lineTo(k, s); ctx.stroke();
      }
      // Грубый угольный рисунок: воронка дробилки -> лента -> круг окатыша -> ряды фигурок
      ctx.strokeStyle = '#181918';
      ctx.fillStyle = '#181918';
      ctx.lineWidth = 2.5;
      // Чаша карьера слева
      ctx.beginPath();
      ctx.moveTo(8, 22); ctx.lineTo(18, 46); ctx.lineTo(34, 46); ctx.lineTo(44, 22);
      ctx.stroke();
      // Стрелка в воронку ККД
      ctx.beginPath();
      ctx.moveTo(46, 34); ctx.lineTo(58, 34);
      ctx.moveTo(54, 30); ctx.lineTo(58, 34); ctx.lineTo(54, 38);
      ctx.stroke();
      // Воронка ККД и конус
      ctx.beginPath();
      ctx.moveTo(62, 18); ctx.lineTo(86, 18); ctx.lineTo(79, 44); ctx.lineTo(69, 44); ctx.closePath();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(74, 24); ctx.lineTo(69, 42); ctx.lineTo(79, 42); ctx.closePath();
      ctx.fill();
      // Стрелка в правый круг (обжиг / окатыш)
      ctx.beginPath();
      ctx.moveTo(88, 34); ctx.lineTo(98, 34);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(110, 34, 10, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(110, 34, 4, 0, Math.PI * 2);
      ctx.fill();
      // Внизу — 5 одинаковых фигурок, идущих по кругу, и подпись «СМЕНА НЕ ВЫХОДИТ»
      for (let i = 0; i < 5; i++) {
        const fx = 18 + i * 23;
        ctx.beginPath(); ctx.arc(fx, 68, 4, 0, Math.PI * 2); ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(fx, 72); ctx.lineTo(fx, 86);
        ctx.moveTo(fx - 5, 78); ctx.lineTo(fx + 5, 78);
        ctx.moveTo(fx, 86); ctx.lineTo(fx - 4, 96);
        ctx.moveTo(fx, 86); ctx.lineTo(fx + 4, 96);
        ctx.stroke();
      }
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('ГОРИЗОНТ 0 → ПЕЧЬ', 64, 112);
      ctx.fillText('НЕ ПЕЙ ИЗ КРАНА', 64, 122);
    }, 128),

    // Циферблат старых настенных часов будки стрелочника
    clockFace: makeLocalTex((ctx, s) => {
      ctx.fillStyle = '#323638';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#d4ccb8';
      ctx.beginPath();
      ctx.arc(s * 0.5, s * 0.5, s * 0.44, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#242624';
      ctx.lineWidth = 4;
      ctx.stroke();
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(s * 0.5 + Math.cos(a) * s * 0.32, s * 0.5 + Math.sin(a) * s * 0.32);
        ctx.lineTo(s * 0.5 + Math.cos(a) * s * 0.40, s * 0.5 + Math.sin(a) * s * 0.40);
        ctx.lineWidth = i % 3 === 0 ? 3 : 1.5;
        ctx.stroke();
      }
    }, 128),

    // Выцветшая табличка «ПОСТОРОННИМ ВХОД ЗАПРЕЩЁН»
    forbiddenSign: makeLocalTex((ctx, s) => {
      const rng = seededRng(2707);
      ctx.fillStyle = '#6f2722';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 420; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(30,14,12,0.28)' : 'rgba(186,162,140,0.16)';
        ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 5, 2 + rng() * 5);
      }
      ctx.strokeStyle = '#d8d0c0';
      ctx.lineWidth = 4;
      ctx.strokeRect(5, 5, s - 10, s - 10);
      ctx.fillStyle = '#e5dfd2';
      ctx.textAlign = 'center';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('ПОСТОРОННИМ', s * 0.5, 42);
      ctx.fillText('ВХОД', s * 0.5, 68);
      ctx.fillText('ЗАПРЕЩЁН', s * 0.5, 94);
    }, 128),

    // Дерево для шпал и будки
    darkWood: makeLocalTex((ctx, s) => {
      const rng = seededRng(2808);
      ctx.fillStyle = '#47392c';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 8) {
        ctx.fillStyle = 'rgba(20,14,10,0.42)';
        ctx.fillRect(0, y, s, 2);
      }
      for (let i = 0; i < 300; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(98,78,56,0.28)' : 'rgba(24,18,12,0.34)';
        ctx.fillRect(rng() * s, rng() * s, 8 + rng() * 24, 2);
      }
    }, 128),

    // Пылевое облако для ударов гидромолота
    dustPuff: makeLocalTex((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 2, s * 0.5, s * 0.5, s * 0.48);
      g.addColorStop(0.0, 'rgba(136,130,122,0.88)');
      g.addColorStop(0.55, 'rgba(98,94,88,0.52)');
      g.addColorStop(1.0, 'rgba(72,70,68,0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, 64)
  };

  function makeMat(texture, rx = 1, ry = 1, color = 0xffffff, extra = {}) {
    let map = texture;
    if (texture && (rx !== 1 || ry !== 1)) {
      map = texture.clone();
      map.wrapS = THREE.RepeatWrapping;
      map.wrapT = THREE.RepeatWrapping;
      map.repeat.set(rx, ry);
      map.magFilter = THREE.NearestFilter;
      map.minFilter = THREE.NearestFilter;
      map.generateMipmaps = false;
      map.colorSpace = THREE.SRGBColorSpace;
      map.needsUpdate = true;
      localTextures.push(map);
    }
    return applyPS1Shader(new THREE.MeshLambertMaterial({ map, color, ...extra }));
  }

  function addBox(parent, colList, x, y, z, w, h, l, tex, rx = 1, ry = 1, matType = 'concrete', color = 0xffffff, collide = true) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, l),
      makeMat(tex, rx, ry, color)
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (collide) {
      const box = world.addBoxFromCenter(x, y, z, w, h, l, matType);
      colList.push(box);
      world.staticMeshes.push(mesh);
    }
    return mesh;
  }

  function addSign(parent, lines, x, y, z, rotY = 0, w = 1.6, h = 0.72, accent = '#c9864c', bg = '#23282b') {
    const tex = TEXTURES.makeSignTexture(lines, bg, accent);
    localTextures.push(tex);
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: tex }))
    );
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    parent.add(mesh);
    return mesh;
  }

  function registerZoneEntry(zoneList, cfg) {
    const entry = interaction.register(cfg);
    zoneList.push(entry);
    return entry;
  }

  // =========================================================================
  // === СОСТОЯНИЕ АКТА II ===
  // =========================================================================
  const crushingState = {
    phase: 'surface', // 'surface' | 'riding_train' | 'plant_shift' | 'airlock_unlocked' | 'completed'
    semaphorePulled: false,
    rideElapsed: 0,
    rideTrain: null,
    talkedToOperator: false,
    oversizeBroken: false,
    hammerBusy: false,
    chuteCleared: false,
    chuteProgress: 0,
    magnetCleared: false,
    feedBoosted: false,
    outputPercent: 0,
    airlockUnlocked: false,
    boothDoorOpen: false,
    actEnded: false
  };

  const levelState = {
    actNumber: 2,
    crushingState,
    enterZoneB: null,
    isWiringModeActive: () => false
  };

  // Атмосфера и свет (переключаются между открытой поверхностью Зоны А и цехом Зоны Б)
  const surfaceFogColor = new THREE.Color(0x6c7881);
  const plantFogColor = new THREE.Color(0x1f2428);
  scene.background = surfaceFogColor.clone();
  scene.fog = new THREE.FogExp2(surfaceFogColor.getHex(), 0.0115);

  const surfaceHemi = new THREE.HemisphereLight(0x9fb0bc, 0x262c30, 0.82);
  const surfaceSun = new THREE.DirectionalLight(0xc8d8e4, 0.85);
  surfaceSun.position.set(-45, 78, 52);
  zoneAGroup.add(surfaceHemi, surfaceSun);

  const plantHemi = new THREE.HemisphereLight(0x6e7b82, 0x16191c, 0.42);
  zoneBGroup.add(plantHemi);

  // =========================================================================
  // === ЗОНА А: ПОВЕРХНОСТЬ КАРЬЕРА, КОЛЬЦЕВОЙ ПУТЬ И ДУМПКАРЫ ===
  // =========================================================================
  const surfaceFloorY = 0.0;
  const railTopY = 0.36;

  // 1. Основная ветреная площадка на кромке карьера (X ∈ [-30, 30], Z ∈ [-12, 16])
  addBox(zoneAGroup, zoneAColliders, 0, -4.0, 2.0, 62, 8.0, 28, TEXTURES.floor, 14, 7, 'concrete', 0x868c90, true);
  // Платформа-отсыпка под пути вдоль кромки
  addBox(zoneAGroup, zoneAColliders, 0, -4.1, -6.5, 118, 8.2, 10, TEXTURES.quarryRock, 22, 2, 'concrete', 0x62676b, false);

  // Пропасть карьера позади игрока (Z > 16): спускающиеся в туман уступы
  for (let b = 0; b < 6; b++) {
    const bz = 24 + b * 22;
    const by = -9 - b * 16;
    const bench = new THREE.Mesh(
      new THREE.BoxGeometry(190 + b * 28, 14, 22),
      makeMat(TEXTURES.quarryRock, 16, 2, 0x565c60 - b * 0x050505)
    );
    bench.position.set(0, by, bz);
    zoneAGroup.add(bench);
  }
  // Тёмная бездна дна карьера в тумане
  const abyssPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(340, 260),
    applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x3b444b }))
  );
  abyssPlane.rotation.x = -Math.PI / 2;
  abyssPlane.position.set(0, -108, 110);
  zoneAGroup.add(abyssPlane);

  // Ограждение вдоль обрыва карьера (Z = 15.6) + боковые промышленные ограждения
  const railMat = makeMat(TEXTURES.rustMetal, 2, 1, 0x62686c);
  for (let rx = -28; rx <= 28; rx += 4) {
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 0.12), railMat);
    post.position.set(rx, 0.62, 15.6);
    zoneAGroup.add(post);
  }
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(57, 0.08, 0.09), railMat);
  topBar.position.set(0, 1.18, 15.6);
  const midBar = new THREE.Mesh(new THREE.BoxGeometry(57, 0.06, 0.07), railMat);
  midBar.position.set(0, 0.66, 15.6);
  zoneAGroup.add(topBar, midBar);
  // Невидимые коллайдеры периметра (чтобы не упасть в пропасть и не уйти за границы площадки)
  zoneAColliders.push(world.addBox(-30, 0, 15.4, 30, 2.6, 16.2, 'metal'));
  zoneAColliders.push(world.addBox(-30.5, 0, -10, -28.5, 4.0, 16.0, 'concrete'));
  zoneAColliders.push(world.addBox(20.0, 0, -1.6, 22.0, 4.5, 16.0, 'concrete'));
  // Низкое ограждение вдоль рельсов, кроме зоны посадки на платформе
  zoneAColliders.push(world.addBox(-30, 0, -2.6, 22, 3.0, -2.0, 'metal'));

  // Знак у края обрыва
  addSign(zoneAGroup, ['ОПАСНАЯ ЗОНА', 'ОБРЫВ КАРЬЕРА -280 М'], -3.5, 1.48, 15.45, Math.PI, 1.9, 0.78, '#d9883c');
  addSign(zoneAGroup, ['→ ЦЕХ ДРОБЛЕНИЯ №1', 'ПОСАДКА НА ПЛАТФОРМЕ'], 6.0, 2.1, 4.6, 0, 2.1, 0.82, '#d99a48');

  // 2. Высокая бетонная погрузочная платформа (X ∈ [-10, 12], Z ∈ [-1.6, 2.8], top = 1.25 м)
  addBox(zoneAGroup, zoneAColliders, 1.0, 0.625, 0.6, 22.0, 1.25, 4.4, TEXTURES.concrete, 6, 1, 'concrete', 0x8b9296, true);
  // Жёлто-чёрная полоса безопасности вдоль кромки платформы
  const platEdge = new THREE.Mesh(
    new THREE.BoxGeometry(22.02, 0.14, 0.24),
    makeMat(TEXTURES.hazard, 12, 1, 0xd8c698)
  );
  platEdge.position.set(1.0, 1.20, -1.52);
  zoneAGroup.add(platEdge);

  // Плавный бетонный пандус на платформу с западной стороны (X = -15.0 → -10.0, y = 0 → 1.25)
  const platRampGeo = new THREE.BoxGeometry(5.2, 0.28, 3.6);
  const platRampMesh = new THREE.Mesh(platRampGeo, makeMat(TEXTURES.concrete, 2, 1, 0x80878b));
  platRampMesh.position.set(-12.5, 0.56, 0.8);
  platRampMesh.rotation.z = Math.atan2(1.25, 5.0);
  zoneAGroup.add(platRampMesh);
  const platRampCol = world.addRamp(-15.1, -9.9, -1.0, 2.6, 0.0, 1.25, 'x', 0.35, 'concrete');
  zoneAColliders.push(platRampCol);

  // Козырёк-навес на столбах над посадочной платформой
  const canopyRoof = new THREE.Mesh(
    new THREE.BoxGeometry(16.0, 0.16, 3.2),
    makeMat(TEXTURES.rustMetal, 5, 1, 0x52585c)
  );
  canopyRoof.position.set(1.0, 4.35, 1.1);
  canopyRoof.rotation.x = 0.08;
  zoneAGroup.add(canopyRoof);
  for (const px of [-6.0, 1.0, 8.0]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.15, 0.18), railMat);
    col.position.set(px, 2.8, 2.35);
    zoneAGroup.add(col);
  }
  const platLampLight = new THREE.PointLight(0xe4b266, 8.5, 16, 1.5);
  platLampLight.position.set(1.0, 4.0, 0.5);
  zoneAGroup.add(platLampLight);

  // 3. Кольцевой железнодорожный путь (замкнутая центрипетальная кривая вокруг края)
  const railWaypoints = [
    new THREE.Vector3(-82, railTopY, -4.6),
    new THREE.Vector3(-42, railTopY, -4.6),
    new THREE.Vector3(0, railTopY, -4.6),
    new THREE.Vector3(44, railTopY, -4.6),
    new THREE.Vector3(88, railTopY, -4.6),
    new THREE.Vector3(114, railTopY, -22),
    new THREE.Vector3(112, railTopY, -58),
    new THREE.Vector3(64, railTopY, -88),
    new THREE.Vector3(0, railTopY, -96),
    new THREE.Vector3(-68, railTopY, -88),
    new THREE.Vector3(-112, railTopY, -56),
    new THREE.Vector3(-114, railTopY, -22)
  ];
  const railCurve = new THREE.CatmullRomCurve3(railWaypoints, true, 'centripetal', 0.5);
  const railLength = railCurve.getLength();

  // Рельсы, балласт, шпалы и контактные столбы вдоль всего кольца
  {
    const segs = 240;
    const gaugeHalf = 0.78;
    const railPosL = [];
    const railPosR = [];
    const bedPos = [];
    const tmpP = new THREE.Vector3();
    const tmpT = new THREE.Vector3();

    const sleeperGeo = new THREE.BoxGeometry(0.24, 0.14, 2.35);
    const sleeperMat = makeMat(localTex.darkWood, 1, 1, 0x5c4d3e);
    const sleeperCount = 280;
    const sleepersInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < sleeperCount; i++) {
      const u = i / sleeperCount;
      railCurve.getPointAt(u, tmpP);
      railCurve.getTangentAt(u, tmpT);
      dummy.position.set(tmpP.x, railTopY - 0.15, tmpP.z);
      dummy.rotation.set(0, Math.atan2(tmpT.x, tmpT.z) + Math.PI * 0.5, 0);
      dummy.updateMatrix();
      sleepersInst.setMatrixAt(i, dummy.matrix);
    }
    sleepersInst.instanceMatrix.needsUpdate = true;
    sleepersInst.frustumCulled = false;
    zoneAGroup.add(sleepersInst);

    // Две сплошные стальные рельсы и насыпь балласта
    const makeRailStrip = (offset, yTop, halfW) => {
      const verts = [];
      const uvs = [];
      const idx = [];
      for (let i = 0; i <= segs; i++) {
        const u = (i % segs) / segs;
        railCurve.getPointAt(u, tmpP);
        railCurve.getTangentAt(u, tmpT);
        const len = Math.hypot(tmpT.x, tmpT.z) || 1;
        const nx = -tmpT.z / len;
        const nz = tmpT.x / len;
        const cx = tmpP.x + nx * offset;
        const cz = tmpP.z + nz * offset;
        verts.push(cx - nx * halfW, yTop, cz - nz * halfW);
        verts.push(cx + nx * halfW, yTop, cz + nz * halfW);
        uvs.push(0, i * 0.5, 1, i * 0.5);
        if (i < segs) {
          const a = i * 2;
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      return geo;
    };

    const steelRailMat = makeMat(TEXTURES.rustMetal, 1, 20, 0x3b4044, { side: THREE.DoubleSide });
    const railL = new THREE.Mesh(makeRailStrip(-gaugeHalf, railTopY, 0.065), steelRailMat);
    const railR = new THREE.Mesh(makeRailStrip(gaugeHalf, railTopY, 0.065), steelRailMat);
    const ballast = new THREE.Mesh(
      makeRailStrip(0, railTopY - 0.22, 1.85),
      makeMat(TEXTURES.quarryRock, 2, 48, 0x4b4f52, { side: THREE.DoubleSide })
    );
    zoneAGroup.add(ballast, railL, railR);

    // Контактные столбы вдоль ж/д кольца
    const poleMat = makeMat(TEXTURES.rustMetal, 1, 3, 0x4b5154);
    for (let i = 0; i < 22; i++) {
      const u = i / 22;
      railCurve.getPointAt(u, tmpP);
      railCurve.getTangentAt(u, tmpT);
      // Пропускаем столбы внутри снегозащитной галереи (X ∈ [19, 98], Z > -18)
      if (tmpP.x > 18 && tmpP.x < 98 && tmpP.z > -18) continue;
      const len = Math.hypot(tmpT.x, tmpT.z) || 1;
      const nx = -tmpT.z / len;
      const nz = tmpT.x / len;
      const poleGrp = new THREE.Group();
      poleGrp.position.set(tmpP.x - nx * 2.55, 0, tmpP.z - nz * 2.55);
      poleGrp.rotation.y = Math.atan2(nx, nz);
      const mast = new THREE.Mesh(new THREE.BoxGeometry(0.24, 6.4, 0.24), poleMat);
      mast.position.y = 3.2;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 2.85), poleMat);
      arm.position.set(0, 5.75, 1.35);
      const brace = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.10, 1.85), poleMat);
      brace.position.set(0, 5.1, 0.82);
      brace.rotation.x = -0.62;
      poleGrp.add(mast, arm, brace);
      zoneAGroup.add(poleGrp);
    }
    void railPosL; void railPosR; void bedPos;
  }

  // 4. Длинная тёмная бетонная снегозащитная галерея-тоннель (X = 20 → 94, Z = -4.6) и фасад ЦД-1
  {
    const galXStart = 20;
    const galLen = 76;
    const galCenterX = galXStart + galLen * 0.5;
    const galZ = -4.6;
    const galW = 6.2;
    const galH = 5.8;

    // Крыша и боковые стены галереи (визуальные — поезд едет насквозь)
    const galMat = makeMat(localTex.sootConcrete, 10, 2, 0x62686c);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(galLen, 0.65, galW + 0.8), galMat);
    roof.position.set(galCenterX, galH, galZ);
    const northWall = new THREE.Mesh(new THREE.BoxGeometry(galLen, galH, 0.55), galMat);
    northWall.position.set(galCenterX, galH * 0.5, galZ - galW * 0.5);
    const southWall = new THREE.Mesh(new THREE.BoxGeometry(galLen, galH, 0.55), galMat);
    southWall.position.set(galCenterX, galH * 0.5, galZ + galW * 0.5);
    zoneAGroup.add(roof, northWall, southWall);

    // Массивный бетонный портал входа и корпус дробильной фабрики над ним
    const portalTop = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, galW + 2.6), makeMat(TEXTURES.concrete, 3, 1, 0x6c7276));
    portalTop.position.set(galXStart + 0.6, galH + 0.7, galZ);
    const factoryBulk = new THREE.Mesh(
      new THREE.BoxGeometry(46, 26, 34),
      makeMat(localTex.sootConcrete, 6, 4, 0x4f5559)
    );
    factoryBulk.position.set(galXStart + 36, 13.0, galZ - 4.0);
    // Трубы и пыльные окна на силуэте дробильной фабрики
    const stack1 = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.6, 18, 8), makeMat(TEXTURES.rustMetal, 2, 4, 0x464a4d));
    stack1.position.set(galXStart + 28, 34, galZ - 12);
    const stack2 = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.3, 14, 8), makeMat(TEXTURES.rustMetal, 2, 3, 0x424648));
    stack2.position.set(galXStart + 42, 31, galZ - 10);
    zoneAGroup.add(portalTop, factoryBulk, stack1, stack2);

    addSign(zoneAGroup, ['СНЕГОЗАЩИТНАЯ ГАЛЕРЕЯ', 'ЦЕХ ДРОБЛЕНИЯ ЦД-1'], galXStart - 0.75, galH + 0.85, galZ, -Math.PI / 2, 4.2, 1.25, '#d99648');

    // Рёбра жёсткости и тусклые жёлтые фонари внутри тоннеля
    for (let tx = galXStart + 6; tx < galXStart + galLen - 4; tx += 10) {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.55, galW), makeMat(TEXTURES.concrete, 2, 1, 0x3b4044));
      rib.position.set(tx, galH - 0.45, galZ);
      zoneAGroup.add(rib);
      const bulb = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 0.12, 0.32),
        applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe6a84c }))
      );
      bulb.position.set(tx, galH - 0.78, galZ + 1.8);
      zoneAGroup.add(bulb);
    }
    const tunnelGlow = new THREE.PointLight(0xe49c42, 7.0, 24, 1.5);
    tunnelGlow.position.set(galXStart + 26, 4.4, galZ);
    const tunnelGlow2 = new THREE.PointLight(0xe49c42, 7.0, 24, 1.5);
    tunnelGlow2.position.set(galXStart + 58, 4.4, galZ);
    zoneAGroup.add(tunnelGlow, tunnelGlow2);
  }

  // 5. Пост стрелочника (будка) и семафор у платформы
  const boothX = -17.5;
  const boothZ = 6.2;
  const clockHandSec = new THREE.Mesh(
    new THREE.BoxGeometry(0.015, 0.19, 0.01),
    applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xb8362a }))
  );
  const clockHandMin = new THREE.Mesh(
    new THREE.BoxGeometry(0.022, 0.16, 0.01),
    applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x1c1e1e }))
  );
  let semArmPivot = null;
  let semSignalMat = null;
  let semSignalLight = null;
  let semLeverPivot = null;

  {
    const bw = 3.8;
    const bl = 3.6;
    const bh = 2.75;
    const wt = 0.16;

    // Пол и наклонная крыша будки
    addBox(zoneAGroup, zoneAColliders, boothX, 0.08, boothZ, bw + 0.3, 0.16, bl + 0.3, localTex.darkWood, 2, 2, 'concrete', 0x6e6050, true);
    const bRoof = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.55, 0.18, bl + 0.55), makeMat(TEXTURES.rustMetal, 2, 2, 0x52575a));
    bRoof.position.set(boothX, bh + 0.16, boothZ);
    bRoof.rotation.z = 0.06;
    zoneAGroup.add(bRoof);

    // Стены (дверной проём на северной стене Z = boothZ - bl/2, ширина 1.25 м)
    addBox(zoneAGroup, zoneAColliders, boothX, bh * 0.5, boothZ + bl * 0.5, bw, bh, wt, localTex.darkWood, 2, 2, 'concrete', 0x6a5d4f, true);
    addBox(zoneAGroup, zoneAColliders, boothX - bw * 0.5, bh * 0.5, boothZ, wt, bh, bl, localTex.darkWood, 2, 2, 'concrete', 0x6a5d4f, true);
    addBox(zoneAGroup, zoneAColliders, boothX + bw * 0.5, bh * 0.5, boothZ, wt, bh, bl, localTex.darkWood, 2, 2, 'concrete', 0x6a5d4f, true);
    // Северная стена слева и справа от входа
    addBox(zoneAGroup, zoneAColliders, boothX - 1.28, bh * 0.5, boothZ - bl * 0.5, 1.25, bh, wt, localTex.darkWood, 1, 2, 'concrete', 0x6a5d4f, true);
    addBox(zoneAGroup, zoneAColliders, boothX + 1.28, bh * 0.5, boothZ - bl * 0.5, 1.25, bh, wt, localTex.darkWood, 1, 2, 'concrete', 0x6a5d4f, true);
    addBox(zoneAGroup, zoneAColliders, boothX, 2.45, boothZ - bl * 0.5, 1.35, 0.62, wt, localTex.darkWood, 1, 1, 'concrete', 0x6a5d4f, true);

    addSign(zoneAGroup, ['ПОСТ СТРЕЛОЧНИКА', 'СЕМАФОР №2'], boothX, 2.45, boothZ - bl * 0.5 - 0.11, Math.PI, 1.45, 0.55, '#d99848');

    // Тёплая лампа внутри будки
    const bBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 6, 5),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xffd280 }))
    );
    bBulb.position.set(boothX, bh - 0.25, boothZ);
    const bLight = new THREE.PointLight(0xffb85c, 9.5, 11.0, 1.5);
    bLight.position.set(boothX, bh - 0.38, boothZ);
    zoneAGroup.add(bBulb, bLight);

    // Тикающие настенные часы (восточная стена)
    const clockGrp = new THREE.Group();
    clockGrp.position.set(boothX + bw * 0.5 - 0.14, 1.88, boothZ + 0.2);
    clockGrp.rotation.y = -Math.PI / 2;
    const clockBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.08, 12),
      makeMat(localTex.clockFace, 1, 1, 0xffffff)
    );
    clockBody.rotation.x = Math.PI / 2;
    clockHandSec.position.set(0, 0, 0.048);
    clockHandMin.position.set(0, 0, 0.044);
    clockGrp.add(clockBody, clockHandSec, clockHandMin);
    zoneAGroup.add(clockGrp);

    // Пустой деревянный стул и стол с журналом дежурства
    const stoolTop = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), makeMat(localTex.darkWood, 1, 1, 0x7c6852));
    stoolTop.position.set(boothX - 0.85, 0.58, boothZ + 0.65);
    zoneAGroup.add(stoolTop);
    for (const [lx, lz] of [[-0.16, -0.16], [0.16, -0.16], [-0.16, 0.16], [0.16, 0.16]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.48, 0.05), makeMat(localTex.darkWood, 1, 1, 0x5c4a38));
      leg.position.set(boothX - 0.85 + lx, 0.34, boothZ + 0.65 + lz);
      zoneAGroup.add(leg);
    }

    // Станина и тяжёлый рычаг тормозного семафора
    const leverBase = addBox(zoneAGroup, zoneAColliders, boothX + 0.65, 0.52, boothZ + 0.85, 0.72, 0.72, 0.52, TEXTURES.rustMetal, 1, 1, 'metal', 0x52585c, true);
    semLeverPivot = new THREE.Group();
    semLeverPivot.position.set(boothX + 0.65, 0.86, boothZ + 0.85);
    semLeverPivot.rotation.x = -0.52;
    const leverRod = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.032, 0.92, 6), makeMat(TEXTURES.rustMetal, 1, 2, 0x8a9094));
    leverRod.position.y = 0.46;
    const leverKnob = new THREE.Mesh(new THREE.SphereGeometry(0.08, 7, 6), applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xc96236 })));
    leverKnob.position.y = 0.94;
    semLeverPivot.add(leverRod, leverKnob);
    zoneAGroup.add(semLeverPivot);

    registerZoneEntry(zoneAInteractives, {
      type: 'trigger',
      label: () => (crushingState.semaphorePulled ? 'СЕМАФОР: ЖЁЛТЫЙ (СНИЖЕН ХОД)' : 'РЫЧАГ ТОРМОЗНОГО СЕМАФОРА'),
      mesh: semLeverPivot,
      hitMeshes: [leverRod, leverKnob, leverBase],
      silentTrigger: true,
      onTrigger: () => {
        if (crushingState.semaphorePulled) {
          interaction.dialogue.showThought('Жёлтый сигнал уже горит. Иди на посадочную платформу и запрыгивай на заднюю площадку думпкара.', 4.5);
          return;
        }
        crushingState.semaphorePulled = true;
        AUDIO.semaphoreClank();
        AUDIO.trainHorn(38);
        interaction.dialogue.showThought('Тормозной семафор переведён на жёлтый. Ближайший состав сбавит ход у платформы — успевай запрыгнуть на последнюю площадку.', 5.4);
        setObjective('ЗАПРЫГНУТЬ НА ЗАМЕДЛЕННЫЙ СОСТАВ У ПЛАТФОРМЫ', 5.5);
      }
    });

    // Мачта семафора прямо у восточного края платформы (X = 11.4, Z = -2.1)
    const mastGrp = new THREE.Group();
    mastGrp.position.set(11.4, 0, -2.1);
    const mastPole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 6.2, 7), railMat);
    mastPole.position.y = 3.1;
    const lampBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.68, 0.42), makeMat(TEXTURES.rustMetal, 1, 1, 0x2c3032));
    lampBox.position.set(0, 5.4, 0);
    semSignalMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe03a2c }));
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.16, 7, 6), semSignalMat);
    lens.position.set(-0.18, 5.4, 0);
    semSignalLight = new THREE.PointLight(0xe03a2c, 9.0, 18, 1.5);
    semSignalLight.position.set(-0.6, 5.4, 0);

    semArmPivot = new THREE.Group();
    semArmPivot.position.set(0, 5.85, 0.12);
    const armBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.34, 1.85),
      makeMat(TEXTURES.hazard, 2, 1, 0xe0a242)
    );
    armBlade.position.z = 0.92;
    semArmPivot.add(armBlade);
    mastGrp.add(mastPole, lampBox, lens, semSignalLight, semArmPivot);
    zoneAGroup.add(mastGrp);
  }

  // 6. Два зацикленных тяжёлых состава (тепловоз + 4 думпкара + задняя открытая тормозная площадка)
  function createLocomotiveMesh() {
    const g = new THREE.Group();
    const hullMat = makeMat(TEXTURES.rustMetal, 2, 2, 0x455852);
    const darkMat = makeMat(TEXTURES.rustMetal, 2, 1, 0x2a2e30);
    const trimMat = makeMat(TEXTURES.hazard, 2, 1, 0xd4a448);

    // Рама и тележки с колёсными парами (касаются рельсов на y = 0)
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.55, 0.48, 8.6), darkMat);
    frame.position.y = 0.95;
    g.add(frame);
    const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.72, 10);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const wz of [-3.0, -1.6, 1.6, 3.0]) {
      const axle = new THREE.Mesh(wheelGeo, darkMat);
      axle.position.set(0, 0.42, wz);
      g.add(axle);
    }
    // Капот дизеля и выхлопная труба
    const hood = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.95, 5.3), hullMat);
    hood.position.set(0, 2.15, 1.1);
    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.85, 7), darkMat);
    stack.position.set(0, 3.45, 1.8);
    // Кабина машиниста с тусклым жёлтым светом окон
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.45, 2.35, 2.45), hullMat);
    cab.position.set(0, 2.38, -2.6);
    const winMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x8f7442 }));
    const cabWin = new THREE.Mesh(new THREE.BoxGeometry(2.50, 0.72, 1.65), winMat);
    cabWin.position.set(0, 2.75, -2.55);
    // Снегоотвал и яркий прожектор спереди (+Z)
    const plow = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.65, 0.55), trimMat);
    plow.position.set(0, 0.62, 4.35);
    const headLightMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.24, 0.14, 8),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xffe4a8 }))
    );
    headLightMesh.rotation.x = Math.PI / 2;
    headLightMesh.position.set(0, 2.75, 3.8);
    const headLight = new THREE.PointLight(0xffd890, 12.0, 26, 1.4);
    headLight.position.set(0, 2.75, 4.6);
    g.add(hood, stack, cab, cabWin, plow, headLightMesh, headLight);
    return g;
  }

  function createDumpcarMesh() {
    const g = new THREE.Group();
    const bodyMat = makeMat(TEXTURES.rustMetal, 2, 1, 0x5c524a);
    const darkMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x2b2f31);
    const oreMat = makeMat(TEXTURES.ore, 2, 1, 0x52565c);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.36, 7.2), darkMat);
    frame.position.y = 0.88;
    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 1.70, 9);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const wz of [-2.4, -1.3, 1.3, 2.4]) {
      const axle = new THREE.Mesh(wheelGeo, darkMat);
      axle.position.set(0, 0.38, wz);
      g.add(axle);
    }
    // Борта вагона-думпкара
    const tub = new THREE.Mesh(new THREE.BoxGeometry(2.55, 1.35, 6.7), bodyMat);
    tub.position.y = 1.72;
    // Куча руды с горкой
    const heap = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.95, 7), oreMat);
    heap.scale.set(0.85, 1.0, 2.15);
    heap.position.y = 2.68;
    g.add(frame, tub, heap);
    return g;
  }

  function createBrakePlatformMesh() {
    const g = new THREE.Group();
    const darkMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x2f3335);
    const deckMat = makeMat(localTex.darkWood, 2, 2, 0x625446);
    const railIron = makeMat(TEXTURES.rustMetal, 1, 1, 0x5a6064);

    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.34, 5.8), darkMat);
    frame.position.y = 0.88;
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.12, 5.7), deckMat);
    deck.position.y = 1.11;
    const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 1.70, 9);
    wheelGeo.rotateZ(Math.PI / 2);
    for (const wz of [-1.8, 1.8]) {
      const axle = new THREE.Mesh(wheelGeo, darkMat);
      axle.position.set(0, 0.38, wz);
      g.add(axle);
    }
    // Перила на заднем торце и штурвал ручного тормоза
    for (const px of [-1.1, 1.1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.05, 0.08), railIron);
      post.position.set(px, 1.68, -2.7);
      g.add(post);
    }
    const rearRail = new THREE.Mesh(new THREE.BoxGeometry(2.28, 0.08, 0.08), railIron);
    rearRail.position.set(0, 2.18, -2.7);
    const brakeWheel = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.035, 6, 10), railIron);
    brakeWheel.position.set(0.65, 1.78, -2.62);
    const tailLamp = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 6, 5),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe63b2e }))
    );
    tailLamp.position.set(-0.92, 1.95, -2.78);
    // Удобная невидимая зона-хитбокс для нажатия E с платформы
    const boardHit = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 1.9, 5.9),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
    );
    boardHit.position.set(0, 1.85, 0);
    g.add(frame, deck, rearRail, brakeWheel, tailLamp, boardHit);
    return { group: g, hitMesh: boardHit };
  }

  const trains = [];
  const carSpacings = [0, -8.8, -16.8, -24.8, -32.8, -40.0]; // локомотив + 4 думпкара + тормозная площадка
  const tmpCarPos = new THREE.Vector3();
  const tmpCarTan = new THREE.Vector3();
  const tmpSeatWorld = new THREE.Vector3();

  function boardTrain(train) {
    if (crushingState.phase !== 'surface') return;
    if (!crushingState.semaphorePulled || train.speed > 7.5) {
      interaction.dialogue.showThought('Слишком быстро идёт — сорвусь под колёса. Сначала переведи рычаг тормозного семафора в будке стрелочника.', 4.6);
      return;
    }
    crushingState.phase = 'riding_train';
    crushingState.rideElapsed = 0;
    crushingState.rideTrain = train;
    AUDIO.pickup(8);
    AUDIO.trainHorn(16);
    interaction.dialogue.showThought('Запрыгнул на тормозную площадку! Держусь за поручень — состав уходит в снегозащитную галерею.', 4.8);
    setObjective('ДОЕХАТЬ НА СОСТАВЕ ДО ЦЕХА ДРОБЛЕНИЯ', 5.0);

    if (callbacks.enterCabRide) {
      callbacks.enterCabRide((outPos) => {
        const rearCar = train.cars[train.cars.length - 1];
        rearCar.updateMatrixWorld(true);
        tmpSeatWorld.set(0, 2.55, 0.35).applyMatrix4(rearCar.matrixWorld);
        outPos.copy(tmpSeatWorld);
        return {
          baseYaw: rearCar.rotation.y + Math.PI,
          pitch: 0,
          roll: Math.sin(crushingState.rideElapsed * 4.5) * 0.015,
          moving: true
        };
      });
    }
  }

  for (let tIdx = 0; tIdx < 2; tIdx++) {
    const cars = [];
    let rearHitMesh = null;
    for (let c = 0; c < carSpacings.length; c++) {
      let mesh;
      if (c === 0) mesh = createLocomotiveMesh();
      else if (c < carSpacings.length - 1) mesh = createDumpcarMesh();
      else {
        const bp = createBrakePlatformMesh();
        mesh = bp.group;
        rearHitMesh = bp.hitMesh;
      }
      zoneAGroup.add(mesh);
      cars.push(mesh);
    }

    const train = {
      u: tIdx === 0 ? 0.02 : 0.52,
      speed: 16.5,
      cars,
      rearCar: cars[cars.length - 1],
      hornCooldown: 14 + tIdx * 11
    };
    trains.push(train);

    registerZoneEntry(zoneAInteractives, {
      type: 'trigger',
      label: () => (crushingState.semaphorePulled && train.speed <= 7.5 ? 'ЗАПРЫГНУТЬ НА СОСТАВ' : 'СОСТАВ ИДЁТ СЛИШКОМ БЫСТРО'),
      mesh: train.rearCar,
      hitMeshes: [rearHitMesh],
      maxDistance: 4.5,
      silentTrigger: true,
      onTrigger: () => boardTrain(train)
    });
  }

  // =========================================================================
  // === ЗОНА Б: ЦЕХ ДРОБЛЕНИЯ ККД-1500, ГАЛЕРЕЯ КСД, СТОЛОВАЯ И ДВЕРЬ ===
  // =========================================================================
  const X0 = 300;
  const px = (lx) => X0 + lx;

  // --- 1. КОРПУС КРУПНОГО ДРОБЛЕНИЯ (ККД-1500): lx ∈ [-16, 16], lz ∈ [-14, 14] ---
  // Пол зала вокруг центральной приёмной воронки (воронка lx ∈ [-4.4, 4.4], lz ∈ [-4.4, 4.4])
  addBox(zoneBGroup, zoneBColliders, px(-10.2), -0.5, 0, 11.6, 1.0, 28, TEXTURES.floor, 4, 8, 'concrete', 0x6f7578, true);
  addBox(zoneBGroup, zoneBColliders, px(10.2), -0.5, 0, 11.6, 1.0, 28, TEXTURES.floor, 4, 8, 'concrete', 0x6f7578, true);
  addBox(zoneBGroup, zoneBColliders, px(0), -0.5, -9.2, 8.8, 1.0, 9.6, TEXTURES.floor, 3, 3, 'concrete', 0x6f7578, true);
  addBox(zoneBGroup, zoneBColliders, px(0), -0.5, 9.2, 8.8, 1.0, 9.6, TEXTURES.floor, 3, 3, 'concrete', 0x6f7578, true);

  // Потолок и несущие стены высокого индустриального зала (высота 13.5 м)
  addBox(zoneBGroup, zoneBColliders, px(0), 13.8, 0, 33, 0.6, 29, localTex.sootConcrete, 8, 7, 'concrete', 0x454a4d, true);
  // Западная стена (с закрытыми стальными воротами тоннеля)
  addBox(zoneBGroup, zoneBColliders, px(-16.3), 6.75, 0, 0.6, 13.5, 29, localTex.sootConcrete, 7, 4, 'concrete', 0x5c6266, true);
  // Северная и южная стены зала ККД
  addBox(zoneBGroup, zoneBColliders, px(0), 6.75, -14.3, 33, 13.5, 0.6, localTex.sootConcrete, 8, 4, 'concrete', 0x5a6064, true);
  addBox(zoneBGroup, zoneBColliders, px(0), 6.75, 14.3, 33, 13.5, 0.6, localTex.sootConcrete, 8, 4, 'concrete', 0x5a6064, true);
  // Восточная стена с широким проёмом в Конвейерную галерею (lz ∈ [-4.5, 4.5], высота проёма 4.8 м)
  addBox(zoneBGroup, zoneBColliders, px(16.3), 6.75, -9.4, 0.6, 13.5, 9.8, localTex.sootConcrete, 3, 4, 'concrete', 0x5a6064, true);
  addBox(zoneBGroup, zoneBColliders, px(16.3), 6.75, 9.4, 0.6, 13.5, 9.8, localTex.sootConcrete, 3, 4, 'concrete', 0x5a6064, true);
  addBox(zoneBGroup, zoneBColliders, px(16.3), 9.15, 0, 0.6, 8.7, 9.2, localTex.sootConcrete, 3, 3, 'concrete', 0x5a6064, true);

  // Стальные стропильные фермы под потолком и верхние тусклые натриевые фонари
  const trussMat = makeMat(TEXTURES.rustMetal, 3, 1, 0x3b4043);
  for (const tx of [-10, -3.5, 3.5, 10]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.72, 28), trussMat);
    beam.position.set(px(tx), 12.6, 0);
    zoneBGroup.add(beam);
  }
  for (const [lx, lz, col, inten] of [
    [-8, -5, 0xe4a858, 18],
    [0, 0, 0xe8b468, 24],
    [8, 4, 0x9eb6be, 15],
    [-9, 6, 0x9eb6be, 14]
  ]) {
    const shade = new THREE.Mesh(new THREE.ConeGeometry(0.62, 0.38, 8, 1, true), trussMat);
    shade.position.set(px(lx), 11.4, lz);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 6, 5), applyPS1Shader(new THREE.MeshBasicMaterial({ color: col })));
    bulb.position.set(px(lx), 11.2, lz);
    const pt = new THREE.PointLight(col, inten, 24, 1.35);
    pt.position.set(px(lx), 10.6, lz);
    zoneBGroup.add(shade, bulb, pt);
  }

  // Закрытые массивные ворота приёмной галереи позади точки высадки (lx = -15.85)
  const intakeGate = new THREE.Mesh(
    new THREE.BoxGeometry(0.32, 4.8, 5.4),
    makeMat(localTex.rivetSteel, 2, 2, 0x545a5d)
  );
  intakeGate.position.set(px(-15.82), 2.4, 0);
  zoneBGroup.add(intakeGate);
  const intakeLockLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.11, 6, 5),
    applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe03a2c }))
  );
  intakeLockLight.position.set(px(-15.62), 4.2, 2.95);
  zoneBGroup.add(intakeLockLight);
  addSign(zoneBGroup, ['ВОРОТА ГАЛЕРЕИ', 'БЛОКИРОВКА ЗАКРЫТА'], px(-15.6), 5.2, 0, Math.PI / 2, 2.6, 0.85, '#c84a36');
  registerZoneEntry(zoneBInteractives, {
    type: 'inspect',
    label: 'ВОРОТА ПРИЁМНОЙ ГАЛЕРЕИ',
    mesh: intakeGate,
    hitMeshes: [intakeGate],
    inspectText: 'Тяжёлые стальные ворота тоннеля захлопнулись сразу за составом. Обратного пути на поверхность нет — остаётся идти через дробилку.'
  });

  addSign(zoneBGroup, ['КОРПУС ККД-1500', 'КРУПНОЕ ДРОБЛЕНИЕ'], px(0), 6.8, -13.92, 0, 3.8, 1.1, '#d99a48');
  addSign(zoneBGroup, ['→ КОНВЕЙЕРНАЯ ГАЛЕРЕЯ', 'КСД · ГРОХОТ'], px(15.9), 5.3, 0, -Math.PI / 2, 3.2, 0.95, '#d99a48');

  // --- ПРИЁМНАЯ ВОРОНКА, АНИМИРОВАННЫЙ КОНУС ККД-1500, НЕГАБАРИТ И ГИДРОМОЛОТ ---
  const crusherConePivot = new THREE.Group();
  crusherConePivot.position.set(px(0), -2.5, 0);
  zoneBGroup.add(crusherConePivot);

  const oversizeBoulder = new THREE.Group();
  oversizeBoulder.position.set(px(0.55), -0.55, -0.35);
  zoneBGroup.add(oversizeBoulder);

  const hammerTurret = new THREE.Group();
  const hammerUpperPivot = new THREE.Group();
  const hammerStickPivot = new THREE.Group();
  const hammerTipPos = new THREE.Vector3();

  {
    // Бетонный борт-окантовка воронки с жёлто-чёрной разметкой и перилами (не даёт провалиться в дробилку)
    const rimH = 1.12;
    const rimT = 0.55;
    addBox(zoneBGroup, zoneBColliders, px(0), rimH * 0.5, -4.4, 9.4, rimH, rimT, TEXTURES.concrete, 4, 1, 'concrete', 0x767c80, true);
    addBox(zoneBGroup, zoneBColliders, px(0), rimH * 0.5, 4.4, 9.4, rimH, rimT, TEXTURES.concrete, 4, 1, 'concrete', 0x767c80, true);
    addBox(zoneBGroup, zoneBColliders, px(-4.4), rimH * 0.5, 0, rimT, rimH, 8.3, TEXTURES.concrete, 4, 1, 'concrete', 0x767c80, true);
    addBox(zoneBGroup, zoneBColliders, px(4.4), rimH * 0.5, 0, rimT, rimH, 8.3, TEXTURES.concrete, 4, 1, 'concrete', 0x767c80, true);

    const hzMat = makeMat(TEXTURES.hazard, 6, 1, 0xd8c494);
    const hzN = new THREE.Mesh(new THREE.BoxGeometry(9.46, 0.24, 0.62), hzMat);
    hzN.position.set(px(0), rimH - 0.14, -4.4);
    const hzS = hzN.clone(); hzS.position.z = 4.4;
    const hzW = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 8.4), hzMat);
    hzW.position.set(px(-4.4), rimH - 0.14, 0);
    const hzE = hzW.clone(); hzE.position.x = px(4.4);
    zoneBGroup.add(hzN, hzS, hzW, hzE);

    // Глубокая стальная чаша воронки и конус ККД-1500
    const liner = new THREE.Mesh(
      new THREE.CylinderGeometry(4.25, 1.85, 4.6, 12, 1, true),
      makeMat(TEXTURES.rustMetal, 6, 2, 0x3b4044, { side: THREE.DoubleSide })
    );
    liner.position.set(px(0), -1.85, 0);
    const pitFloor = new THREE.Mesh(
      new THREE.CylinderGeometry(1.9, 1.9, 0.3, 10),
      makeMat(TEXTURES.ore, 2, 2, 0x26282a)
    );
    pitFloor.position.set(px(0), -4.15, 0);
    zoneBGroup.add(liner, pitFloor);

    // Траверса (верхняя балка над конусом дробилки)
    const spiderBeam = new THREE.Mesh(
      new THREE.BoxGeometry(8.8, 0.85, 1.15),
      makeMat(TEXTURES.rustMetal, 4, 1, 0x484e52)
    );
    spiderBeam.position.set(px(0), 0.15, 0);
    const spiderHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.82, 0.92, 1.15, 10),
      makeMat(TEXTURES.rustMetal, 2, 1, 0x565c60)
    );
    spiderHub.position.set(px(0), 0.15, 0);
    zoneBGroup.add(spiderBeam, spiderHub);

    // Массивный ребристый конус дробилки (составной)
    const coneMain = new THREE.Mesh(
      new THREE.ConeGeometry(2.05, 3.35, 12),
      makeMat(TEXTURES.rustMetal, 4, 2, 0x5c646a)
    );
    coneMain.position.y = 0.85;
    const coneShaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.56, 3.6, 8),
      makeMat(TEXTURES.rustMetal, 2, 2, 0x727a80)
    );
    coneShaft.position.y = 1.65;
    crusherConePivot.add(coneMain, coneShaft);
    // Ребра дробления на конусе
    for (let r = 0; r < 6; r++) {
      const a = (r / 6) * Math.PI * 2;
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.6, 0.32), makeMat(TEXTURES.rustMetal, 1, 2, 0x3b4044));
      rib.position.set(Math.cos(a) * 1.15, 0.55, Math.sin(a) * 1.15);
      rib.rotation.y = -a;
      rib.rotation.z = 0.42;
      crusherConePivot.add(rib);
    }

    // Негабаритный валун, заклинивший зёв воронки на старте смены
    const bMat = makeMat(TEXTURES.ore, 2, 2, 0x4e5258);
    const b1 = new THREE.Mesh(new THREE.DodecahedronGeometry(1.15, 0), bMat);
    b1.scale.set(1.25, 0.88, 1.05);
    const b2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.72, 0), bMat);
    b2.position.set(-0.7, -0.2, 0.4);
    oversizeBoulder.add(b1, b2);

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'НЕГАБАРИТ В ВОРОНКЕ ККД',
      mesh: oversizeBoulder,
      hitMeshes: [b1, b2],
      maxDistance: 4.5,
      inspectText: 'Огромная глыба кварцита намертво расклинила зёв дробилки ККД-1500. Руками не сдвинуть — надо разбить её гидромолотом с пульта оператора наверху.'
    });

    // Подвесная поворотная стрела гидромолота у северо-восточного угла воронки
    hammerTurret.position.set(px(4.7), 1.12, -4.1);
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.72, 1.35, 8), makeMat(TEXTURES.rustMetal, 1, 1, 0x464b4e));
    ped.position.y = 0.65;
    const turretHead = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.75, 1.1), makeMat(TEXTURES.rustMetal, 1, 1, 0xb86e34));
    turretHead.position.y = 1.55;
    hammerTurret.add(ped, turretHead);

    hammerUpperPivot.position.set(0, 1.85, 0);
    const boomUpper = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.48, 4.6), makeMat(TEXTURES.rustMetal, 2, 1, 0xc27232));
    boomUpper.position.set(0, 0.1, 2.2);
    const piston1 = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 2.6, 6), makeMat(TEXTURES.rustMetal, 1, 2, 0x9aa2a6));
    piston1.rotation.x = Math.PI * 0.42;
    piston1.position.set(0, -0.32, 1.5);
    hammerUpperPivot.add(boomUpper, piston1);

    hammerStickPivot.position.set(0, 0.05, 4.45);
    const stickArm = new THREE.Mesh(new THREE.BoxGeometry(0.34, 3.2, 0.36), makeMat(TEXTURES.rustMetal, 1, 2, 0xa8602c));
    stickArm.position.set(0, -1.5, 0);
    const breakerBody = new THREE.Mesh(new THREE.BoxGeometry(0.52, 1.35, 0.52), makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4043));
    breakerBody.position.set(0, -3.25, 0);
    const chisel = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.03, 1.05, 6), makeMat(TEXTURES.rustMetal, 1, 1, 0x9ca4aa));
    chisel.position.set(0, -4.35, 0);
    hammerStickPivot.add(stickArm, breakerBody, chisel);

    hammerUpperPivot.add(hammerStickPivot);
    hammerTurret.add(hammerUpperPivot);
    // Ориентируем башню прямо к центру воронки (px(0), -0.5, 0)
    hammerTurret.rotation.y = Math.atan2(-4.7, 4.1);
    hammerUpperPivot.rotation.x = -0.34;
    hammerStickPivot.rotation.x = 0.25;
    zoneBGroup.add(hammerTurret);
  }

  // --- СТАЛЬНАЯ ЛЕСТНИЦА И ЗАСТЕКЛЁННАЯ КАБИНА ОПЕРАТОРА ККД (ПУЛЬТ) ---
  // Мезонин на y = 3.2, lx ∈ [-4.5, 6.2], lz ∈ [8.0, 14.0]
  const mezY = 3.2;
  addBox(zoneBGroup, zoneBColliders, px(0.85), mezY - 0.16, 11.0, 10.7, 0.32, 6.0, TEXTURES.grating, 5, 3, 'metal', 0x868f94, true);
  // Опоры мезонина
  for (const sx of [-4.1, 0.8, 5.8]) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.28, mezY, 0.28), trussMat);
    col.position.set(px(sx), mezY * 0.5, 8.2);
    zoneBGroup.add(col);
  }

  // Стальная лестница-пандус с пола зала (lx = -11.5, y = 0) на мезонин (lx = -4.5, y = 3.2), lz ∈ [9.6, 12.6]
  {
    const stairLen = Math.hypot(7.0, mezY);
    const stairAngle = Math.atan2(mezY, 7.0);
    const stairMesh = new THREE.Mesh(
      new THREE.BoxGeometry(stairLen, 0.22, 2.8),
      makeMat(TEXTURES.grating, 5, 2, 0x7e878c)
    );
    stairMesh.position.set(px(-8.0), mezY * 0.5 - 0.10, 11.1);
    stairMesh.rotation.z = stairAngle;
    zoneBGroup.add(stairMesh);

    // Перила по бокам лестницы
    for (const rz of [9.75, 12.45]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(stairLen, 0.08, 0.08), railMat);
      rail.position.set(px(-8.0), mezY * 0.5 + 0.92, rz);
      rail.rotation.z = stairAngle;
      zoneBGroup.add(rail);
    }
    const stairRamp = world.addRamp(px(-11.6), px(-4.4), 9.6, 12.6, 0.0, mezY, 'x', 0.35, 'metal');
    zoneBColliders.push(stairRamp);
    // Ограждение северного края площадки перед дверью кабины
    zoneBColliders.push(world.addBox(px(-4.5), mezY, 7.9, px(-2.4), mezY + 1.3, 8.2, 'metal'));
    const mezRail = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.05, 0.08), railMat);
    mezRail.position.set(px(-3.45), mezY + 0.52, 8.05);
    zoneBGroup.add(mezRail);
  }

  // Застеклённая кабина оператора: lx ∈ [-2.4, 5.6], lz ∈ [8.1, 13.8], пол y = 3.2, потолок y = 6.1
  let boothDoorPivot = null;
  let boothDoorAngle = 0;
  let boothDoorCollider = null;
  let feedLeverPivot = null;
  let consoleScreenCanvas = null;
  let consoleScreenTex = null;

  function redrawConsoleScreen() {
    if (!consoleScreenCanvas || !consoleScreenTex) return;
    const ctx = consoleScreenCanvas.getContext('2d');
    const w = consoleScreenCanvas.width;
    const h = consoleScreenCanvas.height;
    ctx.fillStyle = '#151c1a';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = '#3f524a';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, w - 6, h - 6);

    ctx.fillStyle = '#8fa89a';
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('ПУЛЬТ ККД-1500', w * 0.5, 20);

    const pct = crushingState.outputPercent;
    ctx.fillStyle = pct >= 100 ? '#5ce082' : '#e6a044';
    ctx.font = 'bold 30px monospace';
    ctx.fillText(`${pct}%`, w * 0.5, 58);

    // Шкала выработки
    ctx.fillStyle = '#25312c';
    ctx.fillRect(14, 72, w - 28, 12);
    ctx.fillStyle = pct >= 100 ? '#4cd472' : '#d68c3a';
    ctx.fillRect(14, 72, Math.floor(((w - 28) * pct) / 100), 12);

    let statusTxt = 'ЗАТОР: НЕГАБАРИТ';
    if (pct >= 100) statusTxt = 'НОРМА · ПУТЬ ОТКРЫТ';
    else if (crushingState.oversizeBroken && crushingState.chuteCleared && crushingState.magnetCleared) statusTxt = 'ДАЙ ПОЛНУЮ ПОДАЧУ';
    else if (crushingState.oversizeBroken && !crushingState.chuteCleared) statusTxt = 'ПРОСЫПЬ НА ЛОТКЕ';
    else if (crushingState.oversizeBroken && !crushingState.magnetCleared) statusTxt = 'МЕТАЛЛ НА ЛЕНТЕ';

    ctx.fillStyle = '#d4dcd6';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(statusTxt, w * 0.5, 108);
    consoleScreenTex.needsUpdate = true;
  }

  function recomputeShiftOutput() {
    let pct = 0;
    if (crushingState.oversizeBroken) pct += 35;
    if (crushingState.chuteCleared) pct += 30;
    if (crushingState.magnetCleared) pct += 20;
    if (crushingState.feedBoosted) pct += 15;
    crushingState.outputPercent = Math.min(100, pct);
    redrawConsoleScreen();
  }

  {
    const bx1 = -2.4, bx2 = 5.6, bz1 = 8.1, bz2 = 13.8;
    const bh = 2.9;
    // Крыша и глухие стены кабины
    addBox(zoneBGroup, zoneBColliders, px((bx1 + bx2) * 0.5), mezY + bh, (bz1 + bz2) * 0.5, bx2 - bx1, 0.22, bz2 - bz1, TEXTURES.rustMetal, 3, 2, 'metal', 0x52585b, true);
    addBox(zoneBGroup, zoneBColliders, px(bx2), mezY + bh * 0.5, (bz1 + bz2) * 0.5, 0.18, bh, bz2 - bz1, TEXTURES.rustMetal, 2, 2, 'metal', 0x5a6265, true);
    // Северная стена кабины: нижний парапет + большое пыльное обзорное стекло на воронку
    addBox(zoneBGroup, zoneBColliders, px((bx1 + bx2) * 0.5), mezY + 0.55, bz1, bx2 - bx1, 1.1, 0.18, TEXTURES.rustMetal, 3, 1, 'metal', 0x5c6466, true);
    const glassMat = applyPS1Shader(new THREE.MeshLambertMaterial({
      map: localTex.dustyGlass,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide
    }));
    const obsGlass = new THREE.Mesh(new THREE.PlaneGeometry(bx2 - bx1 - 0.3, 1.68), glassMat);
    obsGlass.position.set(px((bx1 + bx2) * 0.5), mezY + 1.92, bz1 + 0.04);
    zoneBGroup.add(obsGlass);
    // Невидимый верхний барьер стекла
    zoneBColliders.push(world.addBox(px(bx1), mezY + 1.1, bz1 - 0.1, px(bx2), mezY + bh, bz1 + 0.1, 'metal'));

    // Западная стена кабины с дверным проёмом (lz ∈ [10.0, 11.2])
    addBox(zoneBGroup, zoneBColliders, px(bx1), mezY + bh * 0.5, 9.05, 0.18, bh, 1.9, TEXTURES.rustMetal, 1, 2, 'metal', 0x5a6265, true);
    addBox(zoneBGroup, zoneBColliders, px(bx1), mezY + bh * 0.5, 12.5, 0.18, bh, 2.6, TEXTURES.rustMetal, 1, 2, 'metal', 0x5a6265, true);
    addBox(zoneBGroup, zoneBColliders, px(bx1), mezY + 2.58, 10.6, 0.18, 0.65, 1.25, TEXTURES.rustMetal, 1, 1, 'metal', 0x5a6265, true);

    // Открывающаяся стальная дверь кабины оператора
    boothDoorPivot = new THREE.Group();
    boothDoorPivot.position.set(px(bx1) - 0.04, mezY + 0.02, 10.02);
    const dLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.18, 1.14), makeMat(TEXTURES.rustMetal, 1, 2, 0x626c70));
    dLeaf.position.set(0, 1.09, 0.57);
    boothDoorPivot.add(dLeaf);
    zoneBGroup.add(boothDoorPivot);
    boothDoorCollider = world.addBox(px(bx1) - 0.14, mezY, 10.0, px(bx1) + 0.14, mezY + 2.2, 11.2, 'metal');
    zoneBColliders.push(boothDoorCollider);

    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: 'ДВЕРЬ КАБИНЫ ОПЕРАТОРА',
      mesh: boothDoorPivot,
      hitMeshes: [dLeaf],
      silentTrigger: true,
      onTrigger: () => {
        crushingState.boothDoorOpen = !crushingState.boothDoorOpen;
        AUDIO.doorCreak(crushingState.boothDoorOpen);
      }
    });

    // Тёплый внутренний светильник кабины
    const boothLight = new THREE.PointLight(0xffcb82, 8.0, 9.5, 1.5);
    boothLight.position.set(px(1.5), mezY + 2.55, 11.0);
    zoneBGroup.add(boothLight);

    // Пульт управления ККД вдоль северного окна
    const desk = addBox(zoneBGroup, zoneBColliders, px(0.9), mezY + 0.52, 8.75, 4.4, 1.04, 0.92, TEXTURES.rustMetal, 2, 1, 'metal', 0x454c4e, true);
    void desk;

    // Индикатор выработки (динамическая Canvas-текстура 128x128)
    consoleScreenCanvas = document.createElement('canvas');
    consoleScreenCanvas.width = 128;
    consoleScreenCanvas.height = 128;
    consoleScreenTex = new THREE.CanvasTexture(consoleScreenCanvas);
    consoleScreenTex.magFilter = THREE.NearestFilter;
    consoleScreenTex.minFilter = THREE.NearestFilter;
    consoleScreenTex.generateMipmaps = false;
    consoleScreenTex.colorSpace = THREE.SRGBColorSpace;
    localTextures.push(consoleScreenTex);
    redrawConsoleScreen();

    const screenMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.62),
      applyPS1Shader(new THREE.MeshBasicMaterial({ map: consoleScreenTex }))
    );
    screenMesh.position.set(px(0.9), mezY + 1.24, 8.78);
    screenMesh.rotation.x = -0.35;
    zoneBGroup.add(screenMesh);

    // Кнопка гидромолота (левая часть пульта)
    const btnBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.10, 0.32), makeMat(TEXTURES.hazard, 1, 1, 0xd8c084));
    btnBase.position.set(px(-0.45), mezY + 1.08, 8.82);
    const btnCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.12, 0.10, 8),
      applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xd64232 }))
    );
    btnCap.position.set(px(-0.45), mezY + 1.16, 8.82);
    zoneBGroup.add(btnBase, btnCap);

    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: () => (crushingState.oversizeBroken ? 'ГИДРОМОЛОТ (ЗЁВ ЧИСТ)' : 'КНОПКА ГИДРОМОЛОТА'),
      mesh: btnCap,
      hitMeshes: [btnCap, btnBase],
      silentTrigger: true,
      onTrigger: () => {
        if (crushingState.oversizeBroken) {
          interaction.dialogue.showThought('Негабарит уже разбит, воронка ККД-1500 принимает руду ровно.');
          return;
        }
        if (crushingState.hammerBusy) return;
        crushingState.hammerBusy = true;
        crushingState.hammerTimer = 0;
        crushingState.hammerStrikesDone = 0;
        AUDIO.switchClick();
        interaction.dialogue.showThought('Пуск гидромолота! Смотри в окно на воронку.', 3.4);
      }
    });

    // Рычаг подачи (правая часть пульта)
    feedLeverPivot = new THREE.Group();
    feedLeverPivot.position.set(px(2.15), mezY + 1.04, 8.82);
    feedLeverPivot.rotation.x = 0.45;
    const fStem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.028, 0.38, 6), makeMat(TEXTURES.rustMetal, 1, 1, 0x9aa2a6));
    fStem.position.y = 0.19;
    const fBall = new THREE.Mesh(new THREE.SphereGeometry(0.065, 6, 5), applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xe09638 })));
    fBall.position.y = 0.40;
    feedLeverPivot.add(fStem, fBall);
    zoneBGroup.add(feedLeverPivot);

    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: () => (crushingState.feedBoosted ? 'РЫЧАГ ПОДАЧИ (100%)' : 'РЫЧАГ ПОДАЧИ ККД'),
      mesh: feedLeverPivot,
      hitMeshes: [fStem, fBall],
      silentTrigger: true,
      onTrigger: () => {
        if (crushingState.feedBoosted) {
          interaction.dialogue.showThought('Подача уже на полной норме (100%). Иди к гермодвери в конце конвейерной галереи.');
          return;
        }
        if (!crushingState.oversizeBroken) {
          AUDIO.breakerTrip();
          interaction.dialogue.showThought('Подачу выбивает — в воронке сидит негабарит. Сначала разбей глыбу кнопкой гидромолота.', 4.8);
          return;
        }
        if (!crushingState.chuteCleared || !crushingState.magnetCleared) {
          AUDIO.breakerTrip();
          const missing = !crushingState.chuteCleared
            ? 'на перегрузочном лотке конвейерной галереи завал просыпи (нужна лопата)'
            : 'над лентой горит авария электромагнита — надо снять металлический лом';
          interaction.dialogue.showThought(`Нельзя дать полную подачу: ${missing}.`, 5.0);
          return;
        }
        crushingState.feedBoosted = true;
        crushingState.airlockUnlocked = true;
        crushingState.phase = 'airlock_unlocked';
        recomputeShiftOutput();
        AUDIO.semaphoreClank();
        AUDIO.airlockUnlock();
        if (callbacks.onCameraShake) callbacks.onCameraShake(0.025, 1.1);
        interaction.dialogue.showThought('Выработка 100%! Линия пошла в полную силу — красный замок гермодвери в конце галереи снят.', 5.8);
        setObjective('ПРОЙТИ ЧЕРЕЗ ГЕРМОДВЕРЬ «КОНВЕЙЕР №4 · КОРПУС ОБОГАЩЕНИЯ»', 6.0);
      }
    });

    // Органичный многочастный PS1-силуэт: ОПЕРАТОР ККД · ТАБ. №314
    const npcGrp = new THREE.Group();
    npcGrp.position.set(px(3.65), mezY, 10.65);
    npcGrp.rotation.y = -2.2;
    const parkaMat = makeMat(TEXTURES.parkaCloth, 1, 1, 0x86949c);
    const pantsMat = makeMat(TEXTURES.parkaCloth, 1, 1, 0x5c646a);
    const bootMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x26282a);
    const hatMat = makeMat(TEXTURES.hardHat, 1, 1, 0xd8963e);
    const skinMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xbda28e }));

    for (const sx of [-0.12, 0.12]) {
      const boot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.24), bootMat);
      boot.position.set(sx, 0.08, 0.03);
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.075, 0.72, 7), pantsMat);
      leg.position.set(sx, 0.50, 0);
      npcGrp.add(boot, leg);
    }
    const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.68, 8), parkaMat);
    torso.scale.set(1.15, 1.0, 0.72);
    torso.position.y = 1.15;
    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.24, 8, 6), parkaMat);
    shoulders.scale.set(1.25, 0.52, 0.78);
    shoulders.position.y = 1.46;
    for (const sx of [-0.28, 0.28]) {
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.058, 0.58, 7), parkaMat);
      arm.position.set(sx, 1.18, 0.04);
      arm.rotation.z = sx > 0 ? 0.12 : -0.12;
      npcGrp.add(arm);
    }
    const headGrp = new THREE.Group();
    headGrp.position.set(0, 1.62, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 8, 7), skinMat);
    head.scale.set(0.92, 1.08, 0.96);
    const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.155, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.58), hatMat);
    helmet.position.y = 0.04;
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.18, 0.025, 8), hatMat);
    brim.position.set(0, 0.03, 0.02);
    headGrp.add(head, helmet, brim);
    npcGrp.add(torso, shoulders, headGrp);
    zoneBGroup.add(npcGrp);
    zoneBColliders.push(world.addCylinder(px(3.65), 10.65, mezY, mezY + 1.8, 0.34, 'concrete'));

    const operatorDialogue = {
      start: {
        text: 'О, с карьера приехал? А я думал, думпкары опять пустую смену притащили. Смотри сам — ККД-1500 стоит на нуле. Глыба кварцита расклинила конус, а в галерее КСД лента забита просыпью и железом.',
        choices: [
          { label: 'Что нужно сделать, чтобы пустить линию и открыть гермодверь?', next: 'task' },
          { label: 'Кто-нибудь ещё остался в цехе? Что внизу в столовой?', next: 'canteen' },
          { label: 'Понял, займусь дробилкой.', next: 'bye' }
        ]
      },
      task: {
        text: 'Три вещи, табельный. Первое — нажми здесь на пульте кнопку гидромолота, расколи негабарит в воронке. Второе — спустись в конвейерную галерею, расчисти лопатой просыпь на перегрузочном лотке и щёлкни электромагнит над лентой. Как вычистишь — вернись и дерни рычаг подачи на 100%, тогда снимется блокировка с гермодвери в корпус обогащения.',
        choices: [
          { label: 'А что за глухой стук в коридоре за столовой?', next: 'canteen' },
          { label: 'Ясно. Начинаю с гидромолота.', next: 'bye' }
        ]
      },
      canteen: {
        text: 'В столовой никого с пересменки нет, одна лампа трещит. Воду там из-под крана даже не нюхай. А к той заклёпанной двери в конце коридора не лезь — её ещё прошлой зимой заварили. Что там стучит под фундаментом — знать не положено.',
        choices: [
          { label: 'Напомни, как вывести ККД на 100%?', next: 'task' },
          { label: 'Ладно, пойду работать.', next: 'bye' }
        ]
      },
      bye: {
        text: 'Не тяни. Думпкары наверху всё равно не остановятся.',
        choices: []
      }
    };

    registerZoneEntry(zoneBInteractives, {
      type: 'npc',
      label: 'ОПЕРАТОР ККД · ТАБ. №314',
      mesh: npcGrp,
      hitMeshes: [torso, head, helmet],
      dialogueNodes: operatorDialogue,
      onDialogueClose: () => {
        if (!crushingState.talkedToOperator) {
          crushingState.talkedToOperator = true;
          if (!crushingState.oversizeBroken) {
            setObjective('РАЗБИТЬ НЕГАБАРИТ ГИДРОМОЛОТОМ С ПУЛЬТА ККД', 5.0);
          }
        }
      }
    });

    // Анимация дыхания и поворота головы оператора №314
    let opPhase = 0;
    levelUpdaters.push((dt) => {
      if (!zoneBGroup.visible) return;
      opPhase += dt;
      torso.scale.y = 1.0 + Math.sin(opPhase * 1.9) * 0.018;
      headGrp.rotation.y = Math.sin(opPhase * 0.65) * 0.22;
      headGrp.rotation.x = 0.08 + Math.sin(opPhase * 0.42) * 0.04;
    });
  }

  // --- 2. КОНВЕЙЕРНАЯ ГАЛЕРЕЯ (КСД / ГРОХОТ / ЛОТОК / ЭЛЕКТРОМАГНИТ / ГЕРМОДВЕРЬ) ---
  // Протягивается на Восток от lx = 16 до lx = 62 (подъём y: 0 → 2.4 на участке 16..56, затем площадка 56..62 на y = 2.4)
  const galleryYAt = (lx) => {
    if (lx <= 16) return 0;
    if (lx >= 56) return 2.4;
    return ((lx - 16) / 40) * 2.4;
  };

  let beltMat = null;
  const beltOreChunks = [];
  let screenMeshGroup = null;
  let chuteSpillGroup = null;
  const scrapPieces = [];
  let magnetBeaconMat = null;
  let magnetBeaconLight = null;
  let airlockLedMat = null;
  let airlockLedLight = null;

  {
    const slopeLen = Math.hypot(40, 2.4);
    const slopeAng = Math.atan2(2.4, 40);

    // Наклонный пол галереи (16..56) + ровная площадка перед гермодверью (56..62)
    const galFloorMesh = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.36, 9.2),
      makeMat(TEXTURES.grating, 16, 4, 0x727a7e)
    );
    galFloorMesh.position.set(px(36), 1.02, 0);
    galFloorMesh.rotation.z = slopeAng;
    zoneBGroup.add(galFloorMesh);
    zoneBColliders.push(world.addRamp(px(16), px(56), -4.5, 4.5, 0.0, 2.4, 'x', 0.4, 'metal'));

    addBox(zoneBGroup, zoneBColliders, px(59), 2.22, 0, 6.2, 0.36, 9.2, TEXTURES.floor, 2, 3, 'concrete', 0x6f7578, true);

    // Потолок галереи (параллельно уклону)
    const galCeil = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen + 6.5, 0.42, 9.4),
      makeMat(localTex.sootConcrete, 14, 3, 0x454a4d)
    );
    galCeil.position.set(px(39), 5.85, 0);
    galCeil.rotation.z = slopeAng;
    zoneBGroup.add(galCeil);

    // Северная глухая стена галереи
    addBox(zoneBGroup, zoneBColliders, px(39), 3.6, -4.65, 46.5, 7.2, 0.4, localTex.sootConcrete, 12, 2, 'concrete', 0x565c60, true);
    // Южная стена галереи с проёмом в Служебный коридор (lx ∈ [23.4, 26.6])
    addBox(zoneBGroup, zoneBColliders, px(19.7), 3.2, 4.65, 7.4, 6.4, 0.4, localTex.sootConcrete, 2, 2, 'concrete', 0x565c60, true);
    addBox(zoneBGroup, zoneBColliders, px(44.4), 4.0, 4.65, 35.6, 8.0, 0.4, localTex.sootConcrete, 9, 2, 'concrete', 0x565c60, true);
    addBox(zoneBGroup, zoneBColliders, px(25.0), 4.85, 4.65, 3.4, 3.3, 0.4, localTex.sootConcrete, 1, 1, 'concrete', 0x565c60, true);

    // Стальные арки-рёбра и тусклые потолочные фонари вдоль конвейера
    for (let gx = 20; gx <= 56; gx += 7.2) {
      const gy = galleryYAt(gx);
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 8.9), trussMat);
      rib.position.set(px(gx), gy + 4.25, 0);
      zoneBGroup.add(rib);
      const lamp = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.12, 0.25),
        applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xd8c89c }))
      );
      lamp.position.set(px(gx), gy + 4.02, 1.8);
      zoneBGroup.add(lamp);
      if (gx === 20 || gx === 34.4 || gx === 48.8) {
        const pt = new THREE.PointLight(0xd2bc8c, 11.0, 17, 1.5);
        pt.position.set(px(gx), gy + 3.65, 1.8);
        zoneBGroup.add(pt);
      }
    }

    // Станина конвейера и анимированная резиновая лента (lz = -2.1)
    const convFrame = new THREE.Mesh(
      new THREE.BoxGeometry(slopeLen, 0.72, 2.35),
      makeMat(TEXTURES.rustMetal, 14, 1, 0x3b4144)
    );
    convFrame.position.set(px(36), 1.65, -2.1);
    convFrame.rotation.z = slopeAng;
    zoneBGroup.add(convFrame);
    // Барьер вдоль конвейера (игрок идёт по южной дорожке lz ∈ [0.2, 4.2])
    zoneBColliders.push(world.addBox(px(16), 0, -4.4, px(58), 4.5, -0.55, 'metal'));

    const beltTex = localTex.conveyorBelt.clone();
    beltTex.wrapS = THREE.RepeatWrapping;
    beltTex.wrapT = THREE.RepeatWrapping;
    beltTex.repeat.set(1, 22);
    beltTex.magFilter = THREE.NearestFilter;
    beltTex.minFilter = THREE.NearestFilter;
    beltTex.generateMipmaps = false;
    beltTex.colorSpace = THREE.SRGBColorSpace;
    beltTex.needsUpdate = true;
    localTextures.push(beltTex);

    beltMat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: beltTex, color: 0xd0d4d6 }));
    const beltMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.75, slopeLen), beltMat);
    beltMesh.rotation.order = 'YXZ';
    beltMesh.rotation.x = -Math.PI / 2;
    beltMesh.rotation.z = -Math.PI / 2;
    beltMesh.rotation.y = 0;
    const beltPivot = new THREE.Group();
    beltPivot.position.set(px(36), 2.04, -2.1);
    beltPivot.rotation.z = slopeAng;
    beltPivot.add(beltMesh);
    zoneBGroup.add(beltPivot);

    // Движущиеся куски руды по конвейерной ленте (24 куска)
    const oreGeo = new THREE.DodecahedronGeometry(0.24, 0);
    const oreMat = makeMat(TEXTURES.ore, 1, 1, 0x5c6066);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(oreGeo, oreMat);
      m.scale.set(0.8 + (i % 3) * 0.25, 0.55 + (i % 2) * 0.22, 0.75 + (i % 4) * 0.16);
      zoneBGroup.add(m);
      beltOreChunks.push({
        mesh: m,
        t: i / 24,
        zOff: ((i * 37) % 10 - 5) * 0.11
      });
    }

    // Вибрирующий грохот КСД (сито) на lx = 26.5
    screenMeshGroup = new THREE.Group();
    const scrY = galleryYAt(26.5) + 1.15;
    screenMeshGroup.position.set(px(26.5), scrY, -2.1);
    const scrBox = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.68, 2.75), makeMat(TEXTURES.rustMetal, 2, 1, 0x5c6266));
    const scrGrid = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.12, 2.3), makeMat(TEXTURES.grating, 4, 3, 0x8a9296));
    scrGrid.position.y = 0.28;
    screenMeshGroup.add(scrBox, scrGrid);
    zoneBGroup.add(screenMeshGroup);

    // Перегрузочный лоток и куча просыпи руды на lx = 34.2 (расчищается лопатой с удержанием E)
    const chuteY = galleryYAt(34.2);
    const chuteHood = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.9, 2.8), makeMat(TEXTURES.rustMetal, 2, 2, 0x4b5154));
    chuteHood.position.set(px(34.2), chuteY + 2.25, -2.1);
    zoneBGroup.add(chuteHood);

    chuteSpillGroup = new THREE.Group();
    chuteSpillGroup.position.set(px(34.2), chuteY + 0.04, 0.22);
    const spillMat = makeMat(TEXTURES.ore, 2, 2, 0x4c4e52);
    const spillMain = new THREE.Mesh(new THREE.ConeGeometry(1.35, 0.92, 8), spillMat);
    spillMain.scale.set(1.25, 1.0, 0.85);
    spillMain.position.y = 0.44;
    const spillSide1 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.45, 0), spillMat);
    spillSide1.position.set(-0.75, 0.26, 0.35);
    const spillSide2 = new THREE.Mesh(new THREE.DodecahedronGeometry(0.38, 0), spillMat);
    spillSide2.position.set(0.68, 0.22, 0.25);
    chuteSpillGroup.add(spillMain, spillSide1, spillSide2);
    zoneBGroup.add(chuteSpillGroup);

    let shovelTickAcc = 0;
    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: () => (crushingState.chuteCleared ? 'ПЕРЕГРУЗОЧНЫЙ ЛОТОК ЧИСТ' : 'РАСЧИСТИТЬ ПРОСЫПЬ РУДЫ ЛОПАТОЙ'),
      mesh: chuteSpillGroup,
      hitMeshes: [spillMain, spillSide1, spillSide2],
      getHoldConfig: () => {
        if (crushingState.chuteCleared) return null;
        if (!interaction.inventory.hasItem('shovel')) return null;
        return {
          duration: 3.0,
          label: 'РАСЧИСТКА ПРОСЫПИ ЛОПАТОЙ...',
          tool: 'shovel',
          onTick: (dt, pct) => {
            shovelTickAcc += dt;
            if (shovelTickAcc >= 0.55) {
              shovelTickAcc = 0;
              AUDIO.shovelDig();
            }
            const s = Math.max(0.15, 1.0 - pct * 0.85);
            chuteSpillGroup.scale.set(1.0, s, 1.0);
          },
          onCancel: () => {
            if (!crushingState.chuteCleared) chuteSpillGroup.scale.set(1, 1, 1);
          },
          onComplete: () => {
            crushingState.chuteCleared = true;
            chuteSpillGroup.visible = false;
            AUDIO.shovelDig();
            recomputeShiftOutput();
            interaction.dialogue.showThought('Просыпь убрана — перегрузочный лоток и грохот пошли ровнее. Проверь подвесной электромагнит дальше по ленте.', 5.0);
            if (!crushingState.magnetCleared) {
              setObjective('ВКЛЮЧИТЬ ЭЛЕКТРОМАГНИТ НАД КОНВЕЙЕРОМ', 4.5);
            } else {
              setObjective('ВЕРНУТЬСЯ НА ПУЛЬТ ККД И ДАТЬ ПОЛНУЮ ПОДАЧУ', 5.0);
            }
          }
        };
      },
      onTrigger: () => {
        if (crushingState.chuteCleared) return;
        interaction.dialogue.showThought('Без лопаты эту слежавшуюся руду не разгрести.');
      }
    });

    // Подвесной электромагнит (металлоуловитель) над лентой на lx = 46.0
    const magY = galleryYAt(46.0);
    const magGrp = new THREE.Group();
    magGrp.position.set(px(46.0), magY + 2.35, -2.1);
    const magCore = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.72, 2.2), makeMat(TEXTURES.rustMetal, 2, 1, 0x5b3c32));
    const magPlate = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.14, 2.05), makeMat(TEXTURES.rustMetal, 2, 1, 0x2c3032));
    magPlate.position.y = -0.40;
    const magStripe = new THREE.Mesh(new THREE.BoxGeometry(2.64, 0.18, 2.24), makeMat(TEXTURES.hazard, 3, 1, 0xd4b678));
    magStripe.position.y = 0.22;
    magGrp.add(magCore, magPlate, magStripe);
    for (const [cx, cz] of [[-1.0, -0.85], [1.0, -0.85], [-1.0, 0.85], [1.0, 0.85]]) {
      const chain = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1.85, 5), railMat);
      chain.position.set(cx, 1.18, cz);
      magGrp.add(chain);
    }
    magnetBeaconMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe68432 }));
    const magBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.14, 6, 5), magnetBeaconMat);
    magBeacon.position.set(0, 0.45, 1.05);
    magnetBeaconLight = new THREE.PointLight(0xe68432, 8.0, 12, 1.5);
    magnetBeaconLight.position.set(0, 0.45, 1.35);
    magGrp.add(magBeacon, magnetBeaconLight);
    zoneBGroup.add(magGrp);

    // Застрявшие на ленте обломки арматуры и стальной ключ под магнитом
    const scrapMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x7a8286);
    for (let s = 0; s < 4; s++) {
      const piece = new THREE.Mesh(new THREE.BoxGeometry(0.55 + s * 0.08, 0.09, 0.16), scrapMat);
      const startY = magY + 1.04;
      piece.position.set(px(45.2 + s * 0.55), startY, -2.1 + (s % 2 === 0 ? -0.32 : 0.34));
      piece.rotation.y = 0.4 + s * 0.7;
      zoneBGroup.add(piece);
      scrapPieces.push({ mesh: piece, baseY: startY, targetY: magY + 1.88 });
    }

    // Настенный пульт электромагнита напротив на южной стене (lx = 46.0, lz = 4.35)
    const magBox = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.82, 0.24), makeMat(TEXTURES.rustMetal, 1, 1, 0x454c4f));
    magBox.position.set(px(46.0), magY + 1.48, 4.35);
    const magSw = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 0.14), applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xd98434 })));
    magSw.position.set(px(46.0), magY + 1.48, 4.18);
    zoneBGroup.add(magBox, magSw);
    addSign(zoneBGroup, ['МЕТАЛЛОУЛОВИТЕЛЬ', 'ПУЛЬТ МАГНИТА'], px(46.0), magY + 2.25, 4.42, Math.PI, 1.65, 0.62, '#d99648');

    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: () => (crushingState.magnetCleared ? 'ЭЛЕКТРОМАГНИТ: ЛОМ ИЗВЛЕЧЁН' : 'ВКЛЮЧИТЬ ЭЛЕКТРОМАГНИТ (СНЯТЬ ЛОМ)'),
      mesh: magSw,
      hitMeshes: [magBox, magSw],
      silentTrigger: true,
      onTrigger: () => {
        if (crushingState.magnetCleared) {
          interaction.dialogue.showThought('Металлический лом уже притянут к плите магнита — лента идёт чисто.');
          return;
        }
        crushingState.magnetCleared = true;
        AUDIO.electromagnetPulse();
        recomputeShiftOutput();
        magnetBeaconMat.color.setHex(0x4ed678);
        magnetBeaconLight.color.setHex(0x4ed678);
        interaction.dialogue.showThought('Электромагнит сработал — арматура и ржавый ключ выдернуты с ленты. Возвращайся к пульту ККД и дай полную подачу.', 5.4);
        if (crushingState.oversizeBroken && crushingState.chuteCleared) {
          setObjective('ВЕРНУТЬСЯ НА ПУЛЬТ ККД И ПОДНЯТЬ ПОДАЧУ ДО 100%', 5.5);
        }
      }
    });

    // Тяжёлая гермодверь в дальнем конце галереи (lx = 61.9, y = 2.4)
    const airlockWall = addBox(zoneBGroup, zoneBColliders, px(62.2), 4.6, 0, 0.5, 6.2, 9.4, localTex.sootConcrete, 3, 2, 'concrete', 0x4c5256, true);
    void airlockWall;
    const airlockDoor = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 3.25, 2.65),
      makeMat(localTex.rivetSteel, 2, 2, 0x525a5e)
    );
    airlockDoor.position.set(px(61.82), 2.4 + 1.62, 1.65);
    const wheelLock = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.045, 6, 10), makeMat(TEXTURES.rustMetal, 1, 1, 0x848c90));
    wheelLock.rotation.y = Math.PI / 2;
    wheelLock.position.set(px(61.64), 2.4 + 1.55, 1.65);
    airlockLedMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe03a2c }));
    const airlockLed = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5), airlockLedMat);
    airlockLed.position.set(px(61.68), 2.4 + 2.82, 2.75);
    airlockLedLight = new THREE.PointLight(0xe03a2c, 6.5, 9.0, 1.5);
    airlockLedLight.position.set(px(61.2), 2.4 + 2.82, 2.75);
    zoneBGroup.add(airlockDoor, wheelLock, airlockLed, airlockLedLight);

    addSign(zoneBGroup, ['КОНВЕЙЕР №4', 'КОРПУС ОБОГАЩЕНИЯ'], px(61.86), 2.4 + 3.65, 1.65, -Math.PI / 2, 2.9, 0.92, '#d99648');

    registerZoneEntry(zoneBInteractives, {
      type: 'trigger',
      label: () => (crushingState.airlockUnlocked ? 'ОТКРЫТЬ ГЕРМОДВЕРЬ (КОРПУС ОБОГАЩЕНИЯ)' : 'ГЕРМОДВЕРЬ ЗАБЛОКИРОВАНА (ВЫРАБОТКА < 100%)'),
      mesh: airlockDoor,
      hitMeshes: [airlockDoor, wheelLock],
      silentTrigger: true,
      onTrigger: () => {
        if (!crushingState.airlockUnlocked) {
          AUDIO.breakerTrip();
          interaction.dialogue.showThought(`Замок не поддаётся — на линии выработка ${crushingState.outputPercent}%. Нужно довести смену ККД/КСД до 100%.`, 4.8);
          return;
        }
        if (crushingState.actEnded) return;
        crushingState.actEnded = true;
        crushingState.phase = 'completed';
        AUDIO.doorCreak(true);
        if (callbacks.onActEnd) callbacks.onActEnd();
      }
    });
  }

  // --- 3. ТЁМНЫЙ СЛУЖЕБНЫЙ КОРИДОР, СТОЛОВАЯ ЦД-1 И ЗАКЛЁПАННАЯ ДВЕРЬ ---
  // Вход с южной стены галереи: lx ∈ [23.4, 26.6], lz = 4.65 → 24.5, уровень пола y = 0.54 (вровень с галереей на lx = 25)
  const corrY = galleryYAt(25.0);
  let canteenFlMat = null;
  let canteenFlLight = null;
  let dripMesh = null;
  let dripY = corrY + 1.15;
  let dripTimer = 1.6;
  const forbiddenDoorPos = new THREE.Vector3(px(25.0), corrY + 1.4, 24.2);

  {
    addSign(zoneBGroup, ['СЛУЖЕБНЫЙ КОРИДОР', 'СТОЛОВАЯ ЦД-1'], px(25.0), corrY + 2.85, 4.42, Math.PI, 2.2, 0.72, '#c89452');

    // Пол и потолок тёмного коридора (lz ∈ [4.5, 24.5], ширина 3.2 м)
    addBox(zoneBGroup, zoneBColliders, px(25.0), corrY - 0.18, 14.5, 3.6, 0.36, 20.2, TEXTURES.floor, 2, 10, 'concrete', 0x4f5457, true);
    addBox(zoneBGroup, zoneBColliders, px(25.0), corrY + 3.05, 14.5, 3.6, 0.32, 20.2, localTex.sootConcrete, 2, 10, 'concrete', 0x35393c, true);
    // Западная стена коридора (сплошная)
    addBox(zoneBGroup, zoneBColliders, px(23.2), corrY + 1.45, 14.5, 0.36, 3.1, 20.2, localTex.sootConcrete, 8, 2, 'concrete', 0x464c50, true);
    // Восточная стена коридора с дверным проёмом в Столовую ЦД-1 (lz ∈ [11.0, 13.0])
    addBox(zoneBGroup, zoneBColliders, px(26.8), corrY + 1.45, 7.75, 0.36, 3.1, 6.5, localTex.sootConcrete, 3, 2, 'concrete', 0x464c50, true);
    addBox(zoneBGroup, zoneBColliders, px(26.8), corrY + 1.45, 18.75, 0.36, 3.1, 11.5, localTex.sootConcrete, 5, 2, 'concrete', 0x464c50, true);
    addBox(zoneBGroup, zoneBColliders, px(26.8), corrY + 2.68, 12.0, 0.36, 0.65, 2.2, localTex.sootConcrete, 1, 1, 'concrete', 0x464c50, true);

    // Трубы вдоль потолка коридора
    for (const tz of [23.6, 23.95]) {
      const pipe = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 19.4, 6), railMat);
      pipe.rotation.x = Math.PI / 2;
      pipe.position.set(px(tz), corrY + 2.68, 14.5);
      zoneBGroup.add(pipe);
    }

    // СТОЛОВАЯ ЦД-1 (lx ∈ [26.8, 36.2], lz ∈ [8.5, 17.5], y = corrY)
    const cX = 31.5;
    const cZ = 13.0;
    addBox(zoneBGroup, zoneBColliders, px(cX), corrY - 0.18, cZ, 9.6, 0.36, 9.2, TEXTURES.floor, 4, 4, 'concrete', 0x626b68, true);
    addBox(zoneBGroup, zoneBColliders, px(cX), corrY + 3.15, cZ, 9.6, 0.32, 9.2, localTex.sootConcrete, 4, 4, 'concrete', 0x4a5250, true);
    // Кафельные стены столовой
    addBox(zoneBGroup, zoneBColliders, px(cX), corrY + 1.5, 8.4, 9.6, 3.2, 0.32, localTex.canteenTile, 5, 2, 'concrete', 0x9ab0a8, true);
    addBox(zoneBGroup, zoneBColliders, px(cX), corrY + 1.5, 17.6, 9.6, 3.2, 0.32, localTex.canteenTile, 5, 2, 'concrete', 0x9ab0a8, true);
    addBox(zoneBGroup, zoneBColliders, px(36.3), corrY + 1.5, cZ, 0.32, 3.2, 9.2, localTex.canteenTile, 5, 2, 'concrete', 0x9ab0a8, true);

    addSign(zoneBGroup, ['СТОЛОВАЯ ЦД-1', 'ПРИЁМ ПИЩИ ПО СМЕНАМ'], px(26.6), corrY + 2.48, 12.0, -Math.PI / 2, 1.85, 0.65, '#8ab4a2');

    // Мигающая гудящая лампа дневного света на потолке столовой
    const flHousing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.12, 0.34), makeMat(TEXTURES.rustMetal, 1, 1, 0x5c6466));
    flHousing.position.set(px(cX), corrY + 2.94, cZ);
    canteenFlMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xcbe8dc }));
    const flTube = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.07, 0.16), canteenFlMat);
    flTube.position.set(px(cX), corrY + 2.86, cZ);
    canteenFlLight = new THREE.PointLight(0xb8decb, 10.5, 13.5, 1.5);
    canteenFlLight.position.set(px(cX), corrY + 2.55, cZ);
    zoneBGroup.add(flHousing, flTube, canteenFlLight);

    // 2 столовых стола с алюминиевыми подносами и стаканами мутной воды
    const trayMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x9aa4a8);
    const glassWaterMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xa2b098, transparent: true, opacity: 0.72 }));
    const tableHitMeshes = [];
    for (const [tx, tz] of [[30.2, 11.2], [30.2, 14.8]]) {
      const top = addBox(zoneBGroup, zoneBColliders, px(tx), corrY + 0.76, tz, 1.85, 0.08, 0.92, localTex.darkWood, 2, 1, 'concrete', 0x7c7464, true);
      for (const [lx, lz] of [[-0.82, -0.38], [0.82, -0.38], [-0.82, 0.38], [0.82, 0.38]]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.74, 6), railMat);
        leg.position.set(px(tx + lx), corrY + 0.37, tz + lz);
        zoneBGroup.add(leg);
      }
      const tray = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.025, 0.32), trayMat);
      tray.position.set(px(tx - 0.32), corrY + 0.815, tz + 0.08);
      const glass = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.038, 0.13, 8), glassWaterMat);
      glass.position.set(px(tx - 0.18), corrY + 0.885, tz + 0.12);
      const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.11, 8), trayMat);
      mug.position.set(px(tx + 0.45), corrY + 0.855, tz - 0.14);
      zoneBGroup.add(tray, glass, mug);
      tableHitMeshes.push(top, tray, glass);
    }

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'АЛЮМИНИЕВЫЕ ПОДНОСЫ И СТАКАНЫ',
      mesh: tableHitMeshes[1],
      hitMeshes: tableHitMeshes,
      inspectText: 'Алюминиевые подносы и гранёные стаканы с мутной сероватой водой.',
      onInspect: (entry) => {
        const progress = callbacks.getProgress ? callbacks.getProgress() : null;
        if (progress && progress.clues && progress.clues.settlingPondNote) {
          entry.inspectText = 'Гранёные стаканы с мутной водой и тонким серым осадком. Вспоминается мокрая записка из судка на серпантине: «Не пейте в столовой второго цеха. Там вода с отстойника».';
        } else {
          entry.inspectText = 'Брошенные алюминиевые подносы и гранёные стаканы. Вода в них мутная, с металлическим осадком на дне и резким запахом хлорки.';
        }
      }
    });

    // Раковина с капающим краном (южная стена столовой)
    const sinkBox = addBox(zoneBGroup, zoneBColliders, px(33.4), corrY + 0.78, 17.05, 0.92, 0.38, 0.56, TEXTURES.concrete, 1, 1, 'concrete', 0xb8c0bc, true);
    const tapPipe = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.28, 6), trayMat);
    tapPipe.position.set(px(33.4), corrY + 1.15, 17.24);
    const tapSpout = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.22, 6), trayMat);
    tapSpout.rotation.x = Math.PI / 2;
    tapSpout.position.set(px(33.4), corrY + 1.24, 17.14);
    dripMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.022, 5, 5),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xa4c2c4 }))
    );
    dripMesh.position.set(px(33.4), corrY + 1.18, 17.04);
    zoneBGroup.add(tapPipe, tapSpout, dripMesh);

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'РАКОВИНА С КАПАЮЩИМ КРАНОМ',
      mesh: sinkBox,
      hitMeshes: [sinkBox, tapPipe, tapSpout],
      inspectText: 'Старая фаянсовая раковина с ржавым разводом под краном. Из носика мерно капает тяжёлая мутная вода — пахнет отстойником и мокрым железом.'
    });

    // Раздаточное окно (восточная стена столовой)
    const hatchShelf = addBox(zoneBGroup, zoneBColliders, px(35.85), corrY + 0.96, 13.0, 0.65, 0.14, 2.8, TEXTURES.rustMetal, 1, 2, 'metal', 0x869094, true);
    const hatchShutter = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.15, 2.2), makeMat(TEXTURES.rustMetal, 2, 1, 0x484e50));
    hatchShutter.position.set(px(36.12), corrY + 1.62, 13.0);
    zoneBGroup.add(hatchShutter);
    addSign(zoneBGroup, ['РАЗДАЧА', 'СМЕНА ЗАКРЫТА'], px(36.08), corrY + 2.52, 13.0, -Math.PI / 2, 1.55, 0.56, '#9cb4a6');

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'РАЗДАТОЧНОЕ ОКНО',
      mesh: hatchShutter,
      hitMeshes: [hatchShutter, hatchShelf],
      inspectText: 'Металлическая шторка раздачи опущена наглухо. За стеклом на кухне темно, только чуть слышно гудит старый холодильник.'
    });

    // Угольная схема на северной стене столовой ЦД-1
    const charcoalMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.95, 1.45),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.charcoalDiagram }))
    );
    charcoalMesh.position.set(px(32.8), corrY + 1.62, 8.59);
    zoneBGroup.add(charcoalMesh);

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'УГОЛЬНАЯ СХЕМА НА СТЕНЕ',
      mesh: charcoalMesh,
      hitMeshes: [charcoalMesh],
      inspectText: 'Прямо по грязному кафелю углём выведена схема цикла: чаша карьера → воронка ККД → круглый окатыш, а ниже — шеренга одинаковых фигурок и подпись: «ГОРИЗОНТ 0 → ПЕЧЬ. НЕ ПЕЙ ИЗ КРАНА».',
      onInspect: () => {
        if (callbacks.onClueFound) {
          callbacks.onClueFound('canteenCharcoalDiagram', 'Угольная схема в столовой ЦД-1: Горизонт 0 → Печь. Не пей из крана');
        }
      }
    });

    // Тяжёлая заклёпанная стальная дверь в самом конце тёмного коридора (lz = 24.4)
    addBox(zoneBGroup, zoneBColliders, px(25.0), corrY + 1.5, 24.65, 3.6, 3.2, 0.4, localTex.sootConcrete, 2, 2, 'concrete', 0x42474a, true);
    const forbDoor = new THREE.Mesh(
      new THREE.BoxGeometry(1.92, 2.55, 0.22),
      makeMat(localTex.rivetSteel, 2, 2, 0x4a4e50)
    );
    forbDoor.position.set(px(25.0), corrY + 1.28, 24.38);
    const forbPlaque = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 0.72),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.forbiddenSign }))
    );
    forbPlaque.position.set(px(25.0), corrY + 1.68, 24.25);
    forbPlaque.rotation.y = Math.PI;
    const forbRedBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.08, 6, 5),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xc93228 }))
    );
    forbRedBulb.position.set(px(25.0), corrY + 2.74, 24.22);
    const forbRedLight = new THREE.PointLight(0xb82c22, 4.8, 7.5, 1.6);
    forbRedLight.position.set(px(25.0), corrY + 2.62, 23.95);
    zoneBGroup.add(forbDoor, forbPlaque, forbRedBulb, forbRedLight);

    registerZoneEntry(zoneBInteractives, {
      type: 'inspect',
      label: 'ПОСТОРОННИМ ВХОД ЗАПРЕЩЁН',
      mesh: forbDoor,
      hitMeshes: [forbDoor, forbPlaque],
      inspectText: 'Тяжёлая заклёпанная стальная дверь прихвачена сваркой по швам. Из-за толстого металла в такт дрожанию пола бьётся глухой ритмичный пульс — слишком ровный для машины и слишком тяжёлый для человека.',
      onInspect: () => {
        if (callbacks.onClueFound) {
          callbacks.onClueFound('forbiddenDoorPulse', 'Глухой ритмичный пульс за заваренной дверью в конце коридора ЦД-1');
        }
      }
    });
  }

  // =========================================================================
  // === ПЕРЕКЛЮЧЕНИЕ КОЛЛАЙДЕРОВ И ПЕРЕХОД ИЗ ЗОНЫ А В ЗОНУ Б ===
  // =========================================================================
  function setZoneActive(zone, active) {
    const cols = zone === 'A' ? zoneAColliders : zoneBColliders;
    const ints = zone === 'A' ? zoneAInteractives : zoneBInteractives;
    for (const c of cols) c.enabled = active;
    for (const e of ints) e.disabled = !active;
  }

  // На старте Акта II активна Зона А (поверхность), Зона Б выключена
  setZoneActive('A', true);
  setZoneActive('B', false);

  let fadeRevealTimer = 0;

  function enterZoneB() {
    if (crushingState.phase === 'plant_shift' || crushingState.phase === 'airlock_unlocked') return;
    crushingState.phase = 'plant_shift';

    zoneAGroup.visible = false;
    zoneBGroup.visible = true;
    setZoneActive('A', false);
    setZoneActive('B', true);

    // Переключаем туман и небо на пыльную полумглу закрытого Цеха дробления
    scene.background.copy(plantFogColor);
    if (scene.fog) {
      scene.fog.color.copy(plantFogColor);
      scene.fog.density = 0.022;
    }

    // Высадка игрока на приёмную платформу внутри корпуса ККД-1500 лицом к воронке
    if (callbacks.exitCabRide) {
      callbacks.exitCabRide(new THREE.Vector3(px(-12.6), 0.04, 0.0), -Math.PI * 0.5);
    }

    AUDIO.tunnelGateSlam();
    fadeRevealTimer = 1.25;

    interaction.dialogue.showThought(
      'Ворота галереи захлопнулись за спиной. Я внутри корпуса крупного дробления — надо подняться по лестнице к оператору ККД.',
      5.8
    );
    setObjective('ПОГОВОРИТЬ С ОПЕРАТОРОМ ККД · ТАБ. №314 В КАБИНЕ', 5.5);
  }
  levelState.enterZoneB = enterZoneB;

  // =========================================================================
  // === ГЛАВНЫЙ АПДЕЙТЕР АКТА II (ПОЕЗДА, ГИДРОМОЛОТ, КОНВЕЙЕР, АКУСТИКА) ===
  // =========================================================================
  let clockAcc = 0;
  let clockTickAcc = 0;
  let crusherPhase = 0;
  let screenVibPhase = 0;
  let flTimer = 0;
  let flState = 1.0;
  let activeHammerDusts = [];
  const tmpUp = new THREE.Vector3(0, 1, 0);
  const tmpLookMat = new THREE.Matrix4();
  const tmpQuat = new THREE.Quaternion();

  function spawnHammerBurst() {
    const burstPos = new THREE.Vector3(px(0.55), 0.1, -0.35);
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.SpriteMaterial({
        map: localTex.dustPuff,
        color: i < 2 ? 0xffb858 : 0x9c968e,
        transparent: true,
        opacity: 0.85,
        depthWrite: false
      });
      const spr = new THREE.Sprite(mat);
      spr.position.set(
        burstPos.x + (Math.random() - 0.5) * 1.4,
        burstPos.y + Math.random() * 0.6,
        burstPos.z + (Math.random() - 0.5) * 1.4
      );
      spr.scale.set(1.6, 1.6, 1);
      zoneBGroup.add(spr);
      activeHammerDusts.push({
        spr,
        mat,
        life: 0,
        maxLife: i < 2 ? 0.35 : 1.45,
        vx: (Math.random() - 0.5) * 2.4,
        vy: 1.8 + Math.random() * 2.2,
        vz: (Math.random() - 0.5) * 2.4
      });
    }
  }

  levelUpdaters.push((dt, playerPos) => {
    // 0. Плавное проявление экрана после высадки в цехе
    if (fadeRevealTimer > 0) {
      fadeRevealTimer = Math.max(0, fadeRevealTimer - dt);
      if (callbacks.setFadeAlpha) {
        callbacks.setFadeAlpha(Math.min(1, fadeRevealTimer / 1.25));
      }
    }

    // === АПДЕЙТ ЗОНЫ А: ПОЕЗДА, СЕМАФОР, ЧАСЫ, ПОЕЗДКА В ТОННЕЛЬ ===
    if (zoneAGroup.visible) {
      // Анимация рычага и крыла семафора
      if (semLeverPivot) {
        const tgt = crushingState.semaphorePulled ? 0.52 : -0.52;
        semLeverPivot.rotation.x = THREE.MathUtils.lerp(semLeverPivot.rotation.x, tgt, Math.min(1, dt * 7));
      }
      if (semArmPivot) {
        const tgtArm = crushingState.semaphorePulled ? -0.68 : 0.0;
        semArmPivot.rotation.x = THREE.MathUtils.lerp(semArmPivot.rotation.x, tgtArm, Math.min(1, dt * 4.5));
      }
      if (semSignalMat && semSignalLight) {
        const hex = crushingState.semaphorePulled ? 0xf2b838 : 0xe03a2c;
        semSignalMat.color.setHex(hex);
        semSignalLight.color.setHex(hex);
      }

      // Тикающие настенные часы в будке стрелочника
      clockAcc += dt;
      clockHandSec.rotation.z = -Math.floor(clockAcc) * (Math.PI / 30);
      clockHandMin.rotation.z = -(clockAcc / 60) * (Math.PI / 30) - 1.1;
      if (playerPos && crushingState.phase === 'surface') {
        const dBooth = Math.hypot(playerPos.x - boothX, playerPos.z - boothZ);
        if (dBooth < 5.5) {
          clockTickAcc += dt;
          if (clockTickAcc >= 1.0) {
            clockTickAcc -= 1.0;
            AUDIO.clockTick(Math.max(0.01, (1 - dBooth / 5.5) * 0.045));
          }
        }
      }

      // Обновление двух составов по кольцевому пути
      let nearestDist = Infinity;
      let nearestSpeed = 16.5;

      for (const tr of trains) {
        const headPt = railCurve.getPointAt(tr.u);
        const onFrontPass = headPt.z > -10 && headPt.x > -42 && headPt.x < 34;

        let targetSpeed = 16.5;
        if (crushingState.phase === 'riding_train' && crushingState.rideTrain === tr) {
          // После посадки поезд уверенно разгоняется в тёмную галерею
          targetSpeed = Math.min(12.2, 4.4 + crushingState.rideElapsed * 0.72);
        } else if (crushingState.semaphorePulled && onFrontPass) {
          targetSpeed = 4.2;
        }

        tr.speed = THREE.MathUtils.lerp(tr.speed, targetSpeed, Math.min(1, dt * 2.2));
        tr.u = (tr.u + (tr.speed * dt) / railLength) % 1.0;

        for (let c = 0; c < tr.cars.length; c++) {
          let cu = (tr.u + carSpacings[c] / railLength) % 1.0;
          if (cu < 0) cu += 1.0;
          railCurve.getPointAt(cu, tmpCarPos);
          railCurve.getTangentAt(cu, tmpCarTan);
          const car = tr.cars[c];
          car.position.set(tmpCarPos.x, railTopY, tmpCarPos.z);
          car.rotation.y = Math.atan2(tmpCarTan.x, tmpCarTan.z);
          car.updateMatrixWorld(true);
        }

        if (playerPos) {
          const dHead = playerPos.distanceTo(tr.cars[0].position);
          const dRear = playerPos.distanceTo(tr.rearCar.position);
          const dMin = Math.min(dHead, dRear);
          if (dMin < nearestDist) {
            nearestDist = dMin;
            nearestSpeed = tr.speed;
          }

          // Авто-посадка, если игрок физически запрыгнул на замедленную заднюю площадку
          if (
            crushingState.phase === 'surface' &&
            crushingState.semaphorePulled &&
            tr.speed <= 7.5 &&
            dRear < 2.25 &&
            playerPos.y >= 0.8
          ) {
            boardTrain(tr);
          }
        }

        // Редкий далёкий гудок тепловоза
        tr.hornCooldown -= dt;
        if (tr.hornCooldown <= 0 && crushingState.phase === 'surface') {
          tr.hornCooldown = 24 + Math.random() * 14;
          if (playerPos) {
            AUDIO.trainHorn(playerPos.distanceTo(tr.cars[0].position));
          }
        }
      }

      // Прогресс ~18-секундной поездки в тёмную снегозащитную галерею + затемнение
      let ridingInTunnel = false;
      if (crushingState.phase === 'riding_train') {
        crushingState.rideElapsed += dt;
        const rearX = crushingState.rideTrain ? crushingState.rideTrain.rearCar.position.x : 0;
        ridingInTunnel = rearX > 18.5;

        if (crushingState.rideElapsed > 14.8 && callbacks.setFadeAlpha) {
          const k = Math.min(1, (crushingState.rideElapsed - 14.8) / 2.6);
          callbacks.setFadeAlpha(k);
        }
        if (crushingState.rideElapsed >= 17.8) {
          enterZoneB();
          return;
        }
      }

      // Аудиосреда Зоны А
      const trainProx = crushingState.phase === 'riding_train'
        ? 1.0
        : Math.max(0, 1.0 - nearestDist / 85.0);
      AUDIO.updateAct2Environment(dt, {
        surfaceWind: ridingInTunnel ? 0.15 : 1.0,
        trainProximity: trainProx,
        trainSpeedRatio: nearestSpeed / 16.5,
        inTunnel: ridingInTunnel,
        crusherLevel: 0,
        conveyorLevel: 0,
        screenLevel: 0,
        fluorescentLevel: 0,
        forbiddenDoorProx: 0
      });
      return;
    }

    // === АПДЕЙТ ЗОНЫ Б: ЦЕХ ДРОБЛЕНИЯ ККД-1500, ГАЛЕРЕЯ КСД, СТОЛОВАЯ ===
    // 1. Дверь кабины оператора
    if (boothDoorPivot && boothDoorCollider) {
      const tgtAng = crushingState.boothDoorOpen ? Math.PI * 0.52 : 0;
      boothDoorAngle = THREE.MathUtils.lerp(boothDoorAngle, tgtAng, Math.min(1, dt * 6.5));
      boothDoorPivot.rotation.y = boothDoorAngle;
      boothDoorCollider.enabled = Math.abs(boothDoorAngle) < 0.35;
    }

    // 2. Рычаг подачи
    if (feedLeverPivot) {
      const tgtL = crushingState.feedBoosted ? -0.45 : 0.45;
      feedLeverPivot.rotation.x = THREE.MathUtils.lerp(feedLeverPivot.rotation.x, tgtL, Math.min(1, dt * 8));
    }

    // 3. Вращение и гирация конуса ККД-1500
    const crusherLoad = crushingState.oversizeBroken ? (0.45 + (crushingState.outputPercent / 100) * 0.55) : 0.14;
    crusherPhase += dt * (crushingState.oversizeBroken ? 3.8 + crusherLoad * 2.4 : 1.1);
    crusherConePivot.rotation.y = crusherPhase * 0.65;
    crusherConePivot.rotation.x = Math.sin(crusherPhase) * (crushingState.oversizeBroken ? 0.085 : 0.025);
    crusherConePivot.rotation.z = Math.cos(crusherPhase) * (crushingState.oversizeBroken ? 0.085 : 0.025);

    // 4. Анимация 3-ударной работы стрелы гидромолота
    if (crushingState.hammerBusy) {
      crushingState.hammerTimer += dt;
      const t = crushingState.hammerTimer;
      // 3 цикла удара по 1.15 сек
      const strikeIdx = Math.floor(t / 1.15);
      const localT = (t % 1.15) / 1.15;
      const slam = localT < 0.55 ? (localT / 0.55) : Math.max(0, 1.0 - (localT - 0.55) / 0.45);
      hammerUpperPivot.rotation.x = -0.34 + slam * 0.42;
      hammerStickPivot.rotation.x = 0.25 - slam * 0.28;

      if (localT >= 0.52 && crushingState.hammerStrikesDone <= strikeIdx && strikeIdx < 3) {
        crushingState.hammerStrikesDone = strikeIdx + 1;
        const isFinal = strikeIdx === 2;
        AUDIO.hydroHammerStrike(isFinal);
        spawnHammerBurst();
        if (callbacks.onCameraShake) {
          callbacks.onCameraShake(isFinal ? 0.055 : 0.032, isFinal ? 0.9 : 0.42);
        }
        if (isFinal) {
          oversizeBoulder.visible = false;
          crushingState.oversizeBroken = true;
          recomputeShiftOutput();
          interaction.dialogue.showThought('Негабарит расколот и ушёл в конус! Теперь спускайся в конвейерную галерею КСД — расчисти просыпь лопатой и включи электромагнит.', 5.8);
          setObjective('РАСЧИСТИТЬ ПРОСЫПЬ ЛОПАТОЙ В КОНВЕЙЕРНОЙ ГАЛЕРЕЕ', 5.5);
        } else {
          oversizeBoulder.scale.setScalar(1.0 - crushingState.hammerStrikesDone * 0.14);
        }
      }
      if (t >= 3.65) {
        crushingState.hammerBusy = false;
      }
    } else {
      hammerUpperPivot.rotation.x = THREE.MathUtils.lerp(hammerUpperPivot.rotation.x, -0.34, Math.min(1, dt * 3));
      hammerStickPivot.rotation.x = THREE.MathUtils.lerp(hammerStickPivot.rotation.x, 0.25, Math.min(1, dt * 3));
    }

    // Обновление частиц пыли/искр от ударов гидромолота
    for (let i = activeHammerDusts.length - 1; i >= 0; i--) {
      const p = activeHammerDusts[i];
      p.life += dt;
      p.spr.position.x += p.vx * dt;
      p.spr.position.y += p.vy * dt;
      p.spr.position.z += p.vz * dt;
      p.vy -= 1.8 * dt;
      const k = p.life / p.maxLife;
      p.spr.scale.setScalar(1.6 + k * 2.8);
      p.mat.opacity = Math.max(0, (1 - k) * 0.85);
      if (p.life >= p.maxLife) {
        zoneBGroup.remove(p.spr);
        p.mat.dispose();
        activeHammerDusts.splice(i, 1);
      }
    }

    // 5. Анимация конвейерной ленты, кусков руды, грохота и поднятия лома электромагнитом
    const beltSpeed = crushingState.oversizeBroken
      ? (crushingState.chuteCleared ? 1.0 : 0.45) * (crushingState.feedBoosted ? 1.45 : 1.0)
      : 0.18;
    if (beltMat && beltMat.map) {
      beltMat.map.offset.y = (beltMat.map.offset.y - dt * beltSpeed * 1.15) % 1.0;
    }
    for (const chunk of beltOreChunks) {
      chunk.t = (chunk.t + dt * beltSpeed * 0.042) % 1.0;
      const cx = 16.5 + chunk.t * 39.2;
      const cy = galleryYAt(cx) + 1.06;
      chunk.mesh.position.set(px(cx), cy, -2.1 + chunk.zOff);
    }

    if (screenMeshGroup) {
      screenVibPhase += dt * (crushingState.chuteCleared ? 34.0 : 18.0);
      screenMeshGroup.position.y = galleryYAt(26.5) + 1.15 + Math.sin(screenVibPhase) * 0.028;
      screenMeshGroup.position.x = px(26.5) + Math.cos(screenVibPhase * 0.8) * 0.015;
    }

    if (crushingState.magnetCleared) {
      for (const sp of scrapPieces) {
        sp.mesh.position.y = THREE.MathUtils.lerp(sp.mesh.position.y, sp.targetY, Math.min(1, dt * 7.5));
      }
    } else if (magnetBeaconMat) {
      const blink = Math.sin(crusherPhase * 2.2) > 0;
      magnetBeaconMat.color.setHex(blink ? 0xf28630 : 0x5c2c12);
      if (magnetBeaconLight) magnetBeaconLight.intensity = blink ? 8.5 : 1.2;
    }

    // 6. Индикатор гермодвери в конце галереи
    if (airlockLedMat && airlockLedLight) {
      const hex = crushingState.airlockUnlocked ? 0x4ad872 : 0xe03a2c;
      airlockLedMat.color.setHex(hex);
      airlockLedLight.color.setHex(hex);
    }

    // 7. Мигание люминесцентной лампы и капающий кран в столовой ЦД-1
    flTimer -= dt;
    let isFlickering = false;
    if (flTimer <= 0) {
      if (Math.random() < 0.28) {
        flState = 0.22 + Math.random() * 0.45;
        flTimer = 0.06 + Math.random() * 0.14;
        isFlickering = true;
      } else {
        flState = 1.0;
        flTimer = 0.45 + Math.random() * 1.4;
      }
    } else if (flState < 0.85) {
      isFlickering = true;
    }
    if (canteenFlLight && canteenFlMat) {
      canteenFlLight.intensity = 10.5 * flState;
      canteenFlMat.color.setRGB(0.79 * flState, 0.91 * flState, 0.86 * flState);
    }

    // Капля воды из крана в столовой
    dripTimer -= dt;
    if (dripMesh) {
      if (dripTimer <= 0) {
        dripY -= dt * 3.2;
        dripMesh.visible = true;
        dripMesh.position.y = dripY;
        if (dripY <= corrY + 0.82) {
          dripY = corrY + 1.18;
          dripTimer = 1.7 + Math.random() * 1.2;
          dripMesh.visible = false;
          if (playerPos) {
            const dSink = Math.hypot(playerPos.x - px(33.4), playerPos.z - 17.05);
            if (dSink < 9.0) {
              AUDIO.waterDrip(Math.max(0.01, (1 - dSink / 9.0) * 0.045));
            }
          }
        }
      } else {
        dripMesh.visible = false;
      }
    }

    // 8. Пространственная акустика Цеха дробления (с приглушением в кабине оператора и столовой!)
    if (playerPos) {
      const plx = playerPos.x - X0;
      const plz = playerPos.z;
      const inBooth = plx >= -2.4 && plx <= 5.6 && plz >= 8.1 && plz <= 13.8 && playerPos.y >= 2.8;
      const inServiceWing = plz > 5.0 && plx >= 22.8;

      const dCrusher = Math.hypot(plx, plz);
      const crusherLevel = Math.max(0.06, 1.0 - dCrusher / 58.0);
      const crusherMuffle = inServiceWing ? 0.88 : (inBooth ? (crushingState.boothDoorOpen ? 0.35 : 0.78) : 0.0);

      const dConv = plx >= 14 && plx <= 62 && plz < 5.2 ? Math.abs(plz + 1.0) : Math.hypot(plx - 36, plz);
      const conveyorLevel = Math.max(0, 1.0 - dConv / 22.0) * (0.45 + 0.55 * beltSpeed);

      const dScreen = Math.hypot(plx - 26.5, plz + 2.1);
      const screenLevel = Math.max(0, 1.0 - dScreen / 18.0) * (inServiceWing ? 0.3 : 1.0);

      const dCanteen = Math.hypot(plx - 31.5, plz - 13.0);
      const fluorescentLevel = Math.max(0, 1.0 - dCanteen / 11.5);

      const dForb = playerPos.distanceTo(forbiddenDoorPos);
      const forbiddenDoorProx = Math.max(0, 1.0 - dForb / 13.5);

      AUDIO.updateAct2Environment(dt, {
        surfaceWind: 0,
        trainProximity: 0,
        crusherLevel,
        crusherMuffle,
        crusherLoad,
        conveyorLevel: inServiceWing ? conveyorLevel * 0.25 : conveyorLevel,
        screenLevel,
        fluorescentLevel,
        fluorescentFlickering: isFlickering,
        forbiddenDoorProx
      });
    }
    void tmpUp; void tmpLookMat; void tmpQuat; void hammerTipPos;
  });

  // Точка появления игрока в Зоне А (на кромке карьера лицом к платформе, путям и будке стрелочника)
  const spawnPos = new THREE.Vector3(-4.5, surfaceFloorY + 0.02, 10.2);

  return {
    spawnPos,
    spawnYaw: 0.18,
    spawnPitch: -0.02,
    state: levelState,
    update(dt, playerPos) {
      for (const fn of levelUpdaters) fn(dt, playerPos);
    },
    dispose() {
      for (const tex of localTextures) {
        try { tex.dispose(); } catch {}
      }
      localTextures.length = 0;
    }
  };
}
