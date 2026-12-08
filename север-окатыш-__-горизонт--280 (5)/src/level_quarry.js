import * as THREE from 'three';
import { AUDIO } from './audio.js';
import { applyPS1Shader } from './renderer.js';
import { TEXTURES } from './textures.js';
import {
  SUMP_WATER_MIN_Y,
  SUMP_WATER_MAX_Y,
  SUMP_CRITICAL_Y,
  WIRING_ORDER,
  isSumpCriticallyFlooded,
  evaluateBunkerCheck
} from './act1_rules.js';

// =========================================================================
// === MODULE: TEST_LEVEL (ЕДИНЫЙ HEIGHTMAP КАРЬЕРА СО ВРЕЗАННОЙ ДОРОГОЙ) ===
// =========================================================================
export function buildTestLevel(scene, world, interaction, callbacks = {}) {
  const levelUpdaters = [];
  const levelState = {
    haulRoadCurve: null,
    getQuarryHeight: null,
    sumpWater: null,
    roadUnlocked: false,
    shiftState: {
      stage: 0, // 0: наряд у мастера, 1: осушить зумпф, 2: забрать барабан, 3: 6 скважин
      briefed: false,
      valveOpen: false,
      pumpDraining: false,
      sumpDrained: false,
      drumPickedUp: false
    }
  };
  const setObjective = (text, duration = 4.0) => {
    if (callbacks.setObjective) callbacks.setObjective(text, duration);
  };

  // Густой серо-сизый туман полярного дня: верхние ярусы и край серпантина тонут в небе
  const fogColor = 0x737e86;
  scene.background = new THREE.Color(fogColor);
  scene.fog = new THREE.FogExp2(fogColor, 0.00205);

  const hemiLight = new THREE.HemisphereLight(0x9aaab4, 0x222629, 0.74);
  scene.add(hemiLight);

  // Косой холодный свет для рельефных граней heightmap-чаши
  const sunLight = new THREE.DirectionalLight(0xc4d4de, 0.88);
  sunLight.position.set(170, 215, -120);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(512, 512);
  sunLight.shadow.camera.near = 20;
  sunLight.shadow.camera.far = 480;
  const d = 52;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.002;
  scene.add(sunLight);

  function makeMat(texture, rx = 1, ry = 1, color = 0xffffff, extra = {}) {
    const map = (rx === 1 && ry === 1) ? texture : TEXTURES.cloneWithRepeat(texture, rx, ry);
    return applyPS1Shader(new THREE.MeshLambertMaterial({ map, color, ...extra }));
  }

  function addSolidBox(x, y, z, w, h, l, tex, rx = 1, ry = 1, matType = 'concrete', color = 0xffffff) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, l),
      makeMat(tex, rx, ry, color)
    );
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.materialType = matType;
    scene.add(mesh);
    world.addBoxFromCenter(x, y, z, w, h, l, matType);
    world.staticMeshes.push(mesh);
    return mesh;
  }

  function addSign(lines, x, y, z, rotY = 0, w = 1.2, h = 0.6, accent = '#c9864c') {
    const tex = TEXTURES.makeSignTexture(lines, '#24292b', accent);
    const mat = applyPS1Shader(new THREE.MeshLambertMaterial({ map: tex }));
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotY;
    scene.add(mesh);
    return mesh;
  }

  function deformGeometry(geo, fn) {
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const v = new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
      fn(v, i);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  function smoothstep(edge0, edge1, x) {
    const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  }

  // === 1. ЕДИНАЯ МАТЕМАТИЧЕСКАЯ ФУНКЦИЯ РЕЛЬЕФА КАРЬЕРА + ВРЕЗАННАЯ СПИРАЛЬНАЯ ДОРОГА ===
  const cabX = -49.5;
  const cabZ = 4.0;
  const sumpX = 6.0;
  const sumpZ = 6.0;
  const sumpRx = 12.2;
  const sumpRz = 8.0;

  const spiralStartAngle = 2.18;        // ЮЗ край дна
  const spiralTotalAngle = 3.0 * Math.PI; // ровно 1.5 витка вверх до y = 220 м
  const TWO_PI = Math.PI * 2;

  function contourMod(angle) {
    return (
      1.0 +
      Math.sin(angle * 2.0 + 0.55) * 0.13 +
      Math.cos(angle * 3.0 - 0.85) * 0.11 +
      Math.sin(angle * 5.0 + 1.25) * 0.065 +
      Math.cos(angle * 7.0 - 0.40) * 0.035
    );
  }

  function ellipsePolarRadius(angle, rx, rz) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return (rx * rz) / Math.sqrt((rz * c) * (rz * c) + (rx * s) * (rx * s));
  }

  function getFloorEdgeRadius(angle) {
    return ellipsePolarRadius(angle, 72.0, 48.0) * contourMod(angle);
  }

  // Профиль спирали дороги: t in [0..1] -> смещение от края дна и высота (0 -> 220 м)
  function getSpiralProfile(t) {
    const tc = Math.max(0, Math.min(1, t));
    const s = 0.35 * tc + 0.65 * tc * tc;
    return {
      dRoad: -9.5 + 225.5 * s,
      yRoad: 220.0 * s
    };
  }

  // Проверка принадлежности к спиральной дороге (полоса ±8 м выравнивается в едином heightmap)
  function evalSpiralRoadAt(angle, dFromFloor) {
    const dtheta = ((spiralStartAngle - angle) % TWO_PI + TWO_PI) % TWO_PI;
    let bestBlend = 0;
    let bestY = 0;
    let bestAbsDist = 999;

    // Проверяем до 3 кандидатов по углу (два витка 1.5-оборотной спирали + плавный заход при t≈0)
    for (let idx = 0; idx < 3; idx++) {
      const t = idx === 0
        ? dtheta / spiralTotalAngle
        : idx === 1
          ? (dtheta + TWO_PI) / spiralTotalAngle
          : (dtheta - TWO_PI) / spiralTotalAngle;

      if (t < -0.045 || t > 1.03) continue;

      const prof = getSpiralProfile(t);
      const absDist = Math.abs(dFromFloor - prof.dRoad);
      if (absDist > 18.0) continue;

      // В полосе ±8 м — ровное полотно дороги; от 8 до 17.5 м — плавный откос в склон
      const lateral = 1.0 - smoothstep(7.8, 17.5, absDist);
      const endFade = smoothstep(-0.04, 0.0, t) * (1.0 - smoothstep(0.96, 1.025, t));
      const blend = lateral * endFade;

      if (blend > bestBlend) {
        bestBlend = blend;
        bestY = prof.yRoad;
        bestAbsDist = absDist;
      }
    }

    return { blend: bestBlend, yRoad: bestY, absDist: bestAbsDist };
  }

  // Рельеф дна: рабочая площадка (~0), зумпф (-3.5 м), терраса (+4.5 м) с заездом, обзорная (+9 м)
  function getFloorDetailHeight(x, z, dFromFloor) {
    const edgeFade = 1.0 - smoothstep(-9.5, 0.5, dFromFloor);
    if (edgeFade <= 0.0001) return 0;

    let h =
      Math.sin(x * 0.13 + z * 0.09) * 0.24 +
      Math.cos(x * 0.25 - z * 0.20) * 0.14 +
      Math.sin(x * 0.52 + z * 0.44) * 0.06;

    // Ровная площадка вокруг бытовки и Сменщика №404
    const cabDist = Math.hypot((x - (cabX + 2.5)) * 0.72, z - cabZ);
    const cabFlat = 1.0 - smoothstep(7.2, 13.5, cabDist);
    h *= (1.0 - cabFlat);

    // 1) Затопленная яма-зумпф сбоку (до -3.5 м)
    const sumpR = Math.hypot((x - sumpX) / sumpRx, (z - sumpZ) / sumpRz);
    const sumpMask = 1.0 - smoothstep(0.24, 1.0, sumpR);
    h *= (1.0 - sumpMask * 0.90);
    h -= sumpMask * 3.55;

    // 2) Приподнятая терраса +4.5 м (СЗ сектор) + пологий грунтовый заезд (~19°)
    const dTerrEdge = Math.max(Math.abs(x - (-20.0)) - 12.5, Math.abs(z - (-17.5)) - 6.2);
    const terrNoise = Math.sin(x * 0.30) * 0.45 + Math.cos(z * 0.32) * 0.40;
    const terrMask = 1.0 - smoothstep(0.0, 2.8, dTerrEdge + terrNoise);
    const terrH = terrMask * (4.5 + Math.sin(x * 0.22 + z * 0.20) * 0.10);

    let terrRampH = 0;
    if (z <= 3.0 && z >= -13.5) {
      const lat = Math.abs(x - (-11.0)) - 4.0;
      const tR = smoothstep(2.0, -12.0, z);
      const latMask = 1.0 - smoothstep(0.0, 2.4, lat);
      terrRampH = tR * latMask * 4.5;
    }

    // 3) Боковая обзорная площадка +9.0 м (восточный сектор) + пологий заезд с запада (~22°)
    const dHighEdge = Math.max(Math.abs(x - 37.5) - 10.5, Math.abs(z - (-8.0)) - 6.5);
    const highNoise = Math.cos(x * 0.24 - z * 0.26) * 0.65;
    const highMask = 1.0 - smoothstep(0.0, 3.4, dHighEdge + highNoise);
    const highH = highMask * (9.0 + Math.sin(x * 0.18 - z * 0.22) * 0.20);

    let highRampH = 0;
    if (x >= 4.0 && x <= 30.0) {
      const lat = Math.abs(z - (-8.0)) - 3.8;
      const tR = smoothstep(6.0, 27.5, x);
      const latMask = 1.0 - smoothstep(0.0, 2.6, lat);
      highRampH = tR * latMask * 9.0;
    }

    return (h + Math.max(terrH, terrRampH, highH, highRampH)) * edgeFade;
  }

  // Ступенчатые скальные стены вокруг дна, уходящие вверх до 230 м
  function getWallOnlyHeight(x, z, dFromFloor) {
    if (dFromFloor <= 0) return 0;

    const pitWallWidth = 225.0;
    const pitWallMaxH = 230.0;

    if (dFromFloor < pitWallWidth) {
      const benchWidth = 22.5; // 10 ярусов по 23 м = 230 м
      const bFloat = dFromFloor / benchWidth;
      const bIdx = Math.floor(bFloat);
      const u = bFloat - bIdx;
      // Крутой скальный откос (~61°) + плоская полка-берма
      const stepFrac = smoothstep(0.02, 0.54, u) * 0.90 + u * 0.10;
      const crag =
        (Math.sin(x * 0.085 + z * 0.065) * 1.45 + Math.cos(x * 0.18 - z * 0.15) * 0.85) *
        smoothstep(0.0, 10.0, dFromFloor);
      return (bIdx + stepFrac) * 23.0 + crag;
    }

    // Верхняя кромка и северная тундра до краев сетки (±420 м)
    const extra = dFromFloor - pitWallWidth;
    return (
      pitWallMaxH +
      Math.sin(x * 0.024) * 4.5 +
      Math.cos(z * 0.026) * 4.2 +
      Math.sin(x * 0.075 + z * 0.06) * 1.6 +
      Math.min(16.0, extra * 0.045)
    );
  }

  // Главная единая функция высоты карьера (и для 3D-меша, и для физики игрока/предметов)
  function getQuarryHeight(x, z) {
    const angle = Math.atan2(z, x);
    const r = Math.hypot(x, z);
    const dFromFloor = r - getFloorEdgeRadius(angle);

    const baseY =
      getFloorDetailHeight(x, z, dFromFloor) +
      getWallOnlyHeight(x, z, dFromFloor);

    const road = evalSpiralRoadAt(angle, dFromFloor);
    if (road.blend > 0.0001) {
      return baseY * (1.0 - road.blend) + road.yRoad * road.blend;
    }
    return baseY;
  }

  levelState.getQuarryHeight = getQuarryHeight;
  world.setTerrain(getQuarryHeight);

  // === 2. ОДИН-ЕДИНСТВЕННЫЙ СПЛОШНОЙ МЕШ РЕЛЬЕФА (PlaneGeometry 180x180, 840x840 М) ===
  {
    const terrainGeo = new THREE.PlaneGeometry(2, 2, 180, 180);
    terrainGeo.rotateX(-Math.PI / 2); // горизонтально, нормали вверх (+Y), side: THREE.FrontSide

    const pos = terrainGeo.attributes.position;
    const uv = terrainGeo.attributes.uv;
    const colors = new Float32Array(pos.count * 3);

    // Нелинейное растяжение [-1..1] -> [-420..420] (840x840 м): максимум детализации на дне и дороге
    function stretchCoord(u) {
      const a = Math.abs(u);
      return Math.sign(u) * 420.0 * (0.48 * a + 0.52 * a * a);
    }

    for (let i = 0; i < pos.count; i++) {
      const x = stretchCoord(pos.getX(i));
      const z = stretchCoord(pos.getZ(i));
      const y = getQuarryHeight(x, z);

      pos.setXYZ(i, x, y, z);
      uv.setXY(i, x / 10.5, z / 10.5);

      // Градиент и маска дороги для цветовой разметки (vertexColors)
      const angle = Math.atan2(z, x);
      const dFromFloor = Math.hypot(x, z) - getFloorEdgeRadius(angle);
      const road = evalSpiralRoadAt(angle, dFromFloor);

      const eps = 1.2;
      const gx = (getQuarryHeight(x + eps, z) - getQuarryHeight(x - eps, z)) / (2 * eps);
      const gz = (getQuarryHeight(x, z + eps) - getQuarryHeight(x, z - eps)) / (2 * eps);
      const slope = Math.hypot(gx, gz);

      let cr = 0.72, cg = 0.74, cb = 0.76;

      if (road.blend > 0.48 && road.absDist <= 8.6) {
        // Полотно спиральной дороги + темные колеи самосвалов
        const rut = Math.exp(-Math.pow((Math.abs(road.absDist) - 3.2) / 1.4, 2));
        const k = 1.0 - rut * 0.22;
        cr = 0.68 * k;
        cg = 0.67 * k;
        cb = 0.63 * k;
      } else if (y < -1.25 && dFromFloor < -10) {
        // Темный мокрый зумпф
        const wet = smoothstep(-1.25, -3.1, y);
        cr = 0.64 - wet * 0.34;
        cg = 0.67 - wet * 0.30;
        cb = 0.70 - wet * 0.25;
      } else if (dFromFloor <= 1.0 && y < 11.5) {
        // Дно, терраса +4.5 м и обзорная +9 м
        if (y > 6.5) {
          cr = 0.74; cg = 0.71; cb = 0.67;
        } else if (y > 2.4) {
          cr = 0.80; cg = 0.77; cb = 0.71;
        } else {
          cr = 0.68; cg = 0.70; cb = 0.72;
        }
      } else if (y > 224.0) {
        // Холодная пасмурная кромка наверху
        cr = 0.78; cg = 0.83; cb = 0.87;
      } else if (slope > 0.72) {
        // Крутые скальные уступы с ржавыми железистыми пластами
        const strata = Math.sin(y * 0.145);
        if (strata > 0.45) {
          cr = 0.56; cg = 0.45; cb = 0.38;
        } else {
          cr = 0.45; cg = 0.50; cb = 0.54;
        }
      } else {
        // Горизонтальные полки-бермы со светлым щебнем
        cr = 0.82; cg = 0.85; cb = 0.88;
      }

      const microVar = 0.93 + 0.07 * Math.sin(x * 0.37 + z * 0.29);
      colors[i * 3] = cr * microVar;
      colors[i * 3 + 1] = cg * microVar;
      colors[i * 3 + 2] = cb * microVar;
    }

    terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    terrainGeo.computeVertexNormals();
    terrainGeo.computeBoundingBox();
    terrainGeo.computeBoundingSphere();

    const terrainMat = applyPS1Shader(new THREE.MeshLambertMaterial({
      map: TEXTURES.quarryRock,
      vertexColors: true,
      flatShading: true,
      side: THREE.FrontSide
    }));

    const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
    terrainMesh.receiveShadow = true;
    terrainMesh.userData.materialType = 'concrete';
    scene.add(terrainMesh);
    world.staticMeshes.push(terrainMesh);
  }

  // === 3. КРИВАЯ СПИРАЛЬНОЙ ДОРОГИ (CatmullRomCurve3 ПО 80 ТОЧКАМ С y = getQuarryHeight) ===
  const roadCurvePoints = [];
  for (let i = 0; i < 80; i++) {
    const t = i / 79;
    const angle = spiralStartAngle - t * spiralTotalAngle;
    const prof = getSpiralProfile(t);
    const r = getFloorEdgeRadius(angle) + prof.dRoad;
    const rx = Math.cos(angle) * r;
    const rz = Math.sin(angle) * r;
    const ry = getQuarryHeight(rx, rz);
    roadCurvePoints.push(new THREE.Vector3(rx, ry, rz));
  }
  const haulRoadCurve = new THREE.CatmullRomCurve3(roadCurvePoints, false, 'centripetal', 0.45);
  levelState.haulRoadCurve = haulRoadCurve;

  // === 4. КОМПАКТНЫЙ ДИСК ВОДЫ В ЯМЕ-ЗУМПФЕ (ДО МАКС. УРОВНЯ y = -1.55 М) ===
  {
    const waterMaxRef = SUMP_WATER_MAX_Y;
    const wSegs = 28;
    const waterVerts = [0, 0, 0];
    const waterUvs = [0.5, 0.5];
    const waterIndices = [];

    for (let i = 0; i < wSegs; i++) {
      const a = (i / wSegs) * TWO_PI;
      let lo = 0.0;
      let hi = 0.94;
      for (let iter = 0; iter < 12; iter++) {
        const mid = (lo + hi) * 0.5;
        const tx = sumpX + Math.cos(a) * sumpRx * mid;
        const tz = sumpZ + Math.sin(a) * sumpRz * mid;
        if (getQuarryHeight(tx, tz) < waterMaxRef + 0.08) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      waterVerts.push(Math.cos(a) * sumpRx * lo, 0, Math.sin(a) * sumpRz * lo);
      waterUvs.push(0.5 + Math.cos(a) * 0.5 * lo, 0.5 + Math.sin(a) * 0.5 * lo);
    }

    for (let i = 0; i < wSegs; i++) {
      const next = (i + 1) % wSegs;
      waterIndices.push(0, 1 + next, 1 + i);
    }

    const waterGeo = new THREE.BufferGeometry();
    waterGeo.setAttribute('position', new THREE.Float32BufferAttribute(waterVerts, 3));
    waterGeo.setAttribute('uv', new THREE.Float32BufferAttribute(waterUvs, 2));
    waterGeo.setIndex(waterIndices);
    waterGeo.computeVertexNormals();

    const waterMat = applyPS1Shader(new THREE.MeshLambertMaterial({
      map: TEXTURES.quarryGravel,
      color: 0x24343b,
      transparent: true,
      opacity: 0.90,
      side: THREE.FrontSide
    }));
    const waterMesh = new THREE.Mesh(waterGeo, waterMat);
    waterMesh.position.set(sumpX, -1.75, sumpZ);
    scene.add(waterMesh);
    levelState.sumpWater = waterMesh;
  }

  // === 5. ШЛАГБАУМ НА ДОРОГЕ НА ВЫСОТЕ ~40 М (ТОЧНЫЙ OBB ПО ЛИНИИ БАЛКИ + roadUnlocked) ===
  {
    let gateU = 0.32;
    for (let u = 0.02; u <= 0.85; u += 0.002) {
      if (haulRoadCurve.getPointAt(u).y >= 40.0) {
        gateU = u;
        break;
      }
    }
    const gatePt = haulRoadCurve.getPointAt(gateU);
    const gateY = getQuarryHeight(gatePt.x, gatePt.z);
    const gateTan = haulRoadCurve.getTangentAt(gateU);
    gateTan.y = 0;
    gateTan.normalize();
    const up = new THREE.Vector3(0, 1, 0);
    const gateRight = new THREE.Vector3().crossVectors(gateTan, up).normalize();
    const gateYaw = Math.atan2(gateTan.x, gateTan.z);

    const gateGroup = new THREE.Group();
    gateGroup.position.set(gatePt.x, gateY, gatePt.z);
    gateGroup.rotation.y = gateYaw;
    scene.add(gateGroup);

    // Тумбы утоплены на 1.2 м вглубь грунта (высота 2.65 м, центр y = +0.125 -> низ на -1.20 м)
    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.65, 0.95), makeMat(TEXTURES.concrete, 1, 2));
    postL.position.set(-6.0, 0.125, 0);
    postL.castShadow = true;
    const postR = new THREE.Mesh(new THREE.BoxGeometry(0.95, 2.65, 0.95), makeMat(TEXTURES.concrete, 1, 2));
    postR.position.set(6.0, 0.125, 0);
    postR.castShadow = true;

    // Шарнирный узел балки шлагбаума на левой тумбе (плавно поднимается при roadUnlocked = true)
    const boomPivot = new THREE.Group();
    boomPivot.position.set(-5.75, 1.18, 0);
    const boom = new THREE.Mesh(new THREE.BoxGeometry(12.2, 0.24, 0.16), makeMat(TEXTURES.hazard, 6, 1));
    boom.position.set(5.75, 0, 0);
    boom.castShadow = true;
    const counterweight = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 0.34), makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4043));
    counterweight.position.set(-0.68, 0, 0);
    boomPivot.add(boom, counterweight);

    const signPole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 4.0, 6), makeMat(TEXTURES.rustMetal, 1, 2));
    signPole.position.set(-4.1, 0.80, -0.35);
    const signBack = new THREE.Mesh(new THREE.BoxGeometry(2.36, 1.06, 0.06), makeMat(TEXTURES.rustMetal, 1, 1, 0x3b3f42));
    signBack.position.set(-4.1, 2.40, -0.41);
    const gateSignTex = TEXTURES.makeSignTexture(['ТОЛЬКО ТЕХНОЛОГИЧЕСКИЙ', 'ТРАНСПОРТ'], '#26292a', '#d28b42');
    const gateSign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.30, 1.00),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: gateSignTex }))
    );
    gateSign.position.set(-4.1, 2.40, -0.45);
    gateSign.rotation.y = Math.PI;

    const gateBeaconStem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.22, 6), makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4043));
    gateBeaconStem.position.set(-6.0, 1.54, 0);
    const gateBeaconMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x4b3b18 }));
    const gateBeaconBulb = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 0.22, 8), gateBeaconMat);
    gateBeaconBulb.position.set(-6.0, 1.72, 0);
    const gateBeaconLight = new THREE.PointLight(0xffb02e, 0.0, 9.5, 1.7);
    gateBeaconLight.position.set(-6.0, 1.88, 0);

    gateGroup.add(postL, postR, boomPivot, signPole, signBack, gateSign, gateBeaconStem, gateBeaconBulb, gateBeaconLight);

    // Твёрдые OBB-коллайдеры: две тумбы + пешеходный барьер (активен до roadUnlocked = true)
    const cosG = Math.cos(gateYaw);
    const sinG = Math.sin(gateYaw);
    for (const sideX of [-6.0, 6.0]) {
      const px = gatePt.x + sideX * cosG;
      const pz = gatePt.z - sideX * sinG;
      world.addOBB(px, gateY + 0.75, pz, 0.56, 1.55, 0.56, gateYaw, 'concrete');
    }
    const gateBoomObb = world.addOBB(gatePt.x, gateY + 1.45, gatePt.z, 6.8, 1.75, 0.42, gateYaw, 'metal');
    gateBoomObb.enabled = !levelState.roadUnlocked;

    let gateTruckNearby = false;
    let gateWarnCooldown = 0;
    let gateBeaconPhase = 0;

    gateBoomObb.onHitPlayer = () => {
      if (levelState.roadUnlocked || gateWarnCooldown > 0) return;
      gateWarnCooldown = 3.8;
      interaction.dialogue.showThought(
        gateTruckNearby
          ? 'Шлагбаум поднимается только для самосвалов. Пешком наверх без сдачи смены не выйти'
          : 'Шлагбаум закрыт. Без сдачи смены пешком наверх не выйти',
        4.2
      );
    };

    levelState.barrierGate = {
      group: gateGroup,
      boomPivot,
      obb: gateBoomObb,
      position: new THREE.Vector3(gatePt.x, gateY, gatePt.z),
      yaw: gateYaw,
      right: gateRight.clone(),
      isTruckNearby: () => gateTruckNearby
    };

    levelUpdaters.push((dt) => {
      gateWarnCooldown = Math.max(0, gateWarnCooldown - dt);
      const unlocked = !!levelState.roadUnlocked;
      gateBoomObb.enabled = !unlocked;

      // Проверяем приближение любого БелАЗа ближе 20 м к шлагбауму
      gateTruckNearby = false;
      if (levelState.haulTrucks) {
        for (const tr of levelState.haulTrucks) {
          if (tr.group.position.distanceTo(levelState.barrierGate.position) < 20.0) {
            gateTruckNearby = true;
            break;
          }
        }
      }

      const shouldRaise = unlocked || gateTruckNearby;
      const targetAngle = shouldRaise ? 1.32 : 0.0;
      boomPivot.rotation.z = THREE.MathUtils.lerp(boomPivot.rotation.z, targetAngle, Math.min(1, dt * 3.6));

      if (gateTruckNearby && !unlocked) {
        gateBeaconPhase += dt * 9.5;
        const on = Math.sin(gateBeaconPhase) > 0;
        gateBeaconMat.color.setHex(on ? 0xffb830 : 0x5c3e12);
        gateBeaconLight.intensity = on ? 4.8 : 0.4;
      } else if (unlocked) {
        gateBeaconMat.color.setHex(0x4ca862);
        gateBeaconLight.color.setHex(0x4ca862);
        gateBeaconLight.intensity = 1.6;
      } else {
        gateBeaconMat.color.setHex(0x4b3b18);
        gateBeaconLight.intensity = 0.0;
      }
    });
  }

  // === 6. НЕСКОЛЬКО УГЛОВАТЫХ ВАЛУНОВ НА ДНЕ (УТОПЛЕНЫ НА 1.2 М В ГРУНТ, С КОЛЛАЙДЕРАМИ) ===
  {
    const boulderMat = makeMat(TEXTURES.quarryRock, 1, 1, 0x868c90, { flatShading: true });
    const boulderSpecs = [
      [-54, 29, 2.2, 1.8, 1.9, 1.1],
      [-45, -18, 2.6, 2.1, 2.2, 2.4],
      [-6, -34, 2.4, 2.0, 2.1, 3.7],
      [18, -32, 2.8, 2.3, 2.3, 4.9],
      [52, -24, 2.5, 2.2, 2.0, 6.2],
      [56, 12, 2.7, 2.0, 2.4, 7.5],
      [32, 22, 2.1, 1.7, 1.8, 8.8],
      [-26, -3, 1.6, 1.3, 1.5, 9.6],
      [19, 14, 1.8, 1.4, 1.6, 11.2],
      [-56, 18, 2.9, 2.4, 2.5, 12.7]
    ];

    for (const [bx, bz, rx, ry, rz, seed] of boulderSpecs) {
      const baseY = getQuarryHeight(bx, bz);
      const geo = deformGeometry(new THREE.DodecahedronGeometry(1.0, 0), (v) => {
        const n = 0.82 + 0.28 * Math.abs(Math.sin(v.x * 3.7 + v.y * 5.1 + seed) * Math.cos(v.z * 4.3 - seed));
        v.x *= rx * n;
        v.z *= rz * n;
        // Вытягиваем нижнюю часть на 1.2 м вглубь земли, чтобы ни один край не висел на склоне
        v.y = v.y < 0 ? v.y * (1.2 + ry * 0.4) : v.y * ry * n;
      });
      const mesh = new THREE.Mesh(geo, boulderMat);
      mesh.position.set(bx, baseY + ry * 0.15, bz);
      mesh.rotation.y = seed * 1.7;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      world.staticMeshes.push(mesh);
      world.addCylinder(bx, bz, baseY - 1.2, baseY + ry * 0.95, Math.max(rx, rz) * 0.88, 'concrete');
    }
  }

  // Вспомогательный генератор локальных процедурных PS1-текстур для новой техники и интерьеров
  function makeLocalTexture(drawFn, size = 128, rx = 1, ry = 1) {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    drawFn(ctx, size);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(rx, ry);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  const localTex = {
    // Грязное дощатое дерево (стол, ящики)
    wood: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#584431';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 16) {
        ctx.fillStyle = 'rgba(20,14,9,0.52)';
        ctx.fillRect(0, y, s, 2);
        for (let x = 0; x < s; x += 4) {
          const v = ((Math.sin(x * 0.3 + y * 1.1) + 1) * 12) | 0;
          ctx.fillStyle = `rgb(${78 + v},${58 + v},${40 + (v >> 1)})`;
          ctx.fillRect(x, y + 2, 4, 14);
        }
      }
      for (let i = 0; i < 240; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(24,18,12,0.28)' : 'rgba(128,104,76,0.16)';
        ctx.fillRect((i * 37) % s, (i * 53) % s, 6, 2);
      }
    }),
    // Облупленная желтая промышленная краска (ЭКГ, БелАЗ)
    machineryYellow: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#a97d2c';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 2) {
        for (let x = 0; x < s; x += 2) {
          const n = Math.sin(x * 0.43 + y * 0.27) * 14 + Math.cos(x * 0.19 - y * 0.51) * 10;
          ctx.fillStyle = `rgb(${Math.max(55, (166 + n) | 0)},${Math.max(45, (124 + n * 0.8) | 0)},${Math.max(20, (44 + n * 0.4) | 0)})`;
          ctx.fillRect(x, y, 2, 2);
        }
      }
      for (let i = 0; i < 95; i++) {
        const x = (i * 29) % s;
        const y = (i * 47) % s;
        ctx.fillStyle = i % 3 === 0 ? 'rgba(42,36,30,0.55)' : 'rgba(104,52,26,0.48)';
        ctx.fillRect(x, y, 3 + (i % 6), 5 + (i % 14));
      }
      ctx.fillStyle = 'rgba(20,22,24,0.45)';
      ctx.fillRect(0, 62, s, 2);
    }),
    // Выцветшая сине-серая краска (СБШ, цистерна, насос)
    machineryBlue: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#3c5261';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 2) {
        for (let x = 0; x < s; x += 2) {
          const n = Math.sin(x * 0.37 - y * 0.31) * 12;
          ctx.fillStyle = `rgb(${(58 + n) | 0},${(80 + n) | 0},${(96 + n) | 0})`;
          ctx.fillRect(x, y, 2, 2);
        }
      }
      for (let i = 0; i < 110; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(98,52,28,0.42)' : 'rgba(22,26,30,0.38)';
        ctx.fillRect((i * 41) % s, (i * 23) % s, 4, 8 + (i % 10));
      }
    }),
    // Резина протектора карьерных шин
    tireRubber: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#1e2022';
      ctx.fillRect(0, 0, s, s);
      for (let y = 0; y < s; y += 12) {
        ctx.fillStyle = '#313538';
        ctx.fillRect(0, y, s, 6);
        ctx.fillStyle = '#141618';
        for (let x = 0; x < s; x += 16) {
          ctx.fillRect(x + ((y / 12) % 2) * 8, y, 8, 6);
        }
      }
    }),
    // Дверца ржавого шкафчика с нацарапанными черточками дней (до 412)
    lockerScratches: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#4c5454';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 220; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(110,56,28,0.36)' : 'rgba(24,28,30,0.32)';
        ctx.fillRect((i * 31) % s, (i * 19) % s, 4, 7);
      }
      // Вентиляционные прорези сверху
      ctx.fillStyle = '#181b1c';
      for (let y = 12; y < 30; y += 5) ctx.fillRect(22, y, 84, 2);
      // Нацарапанные гвоздем черточки (пятерками)
      ctx.strokeStyle = 'rgba(218, 224, 218, 0.78)';
      ctx.lineWidth = 1.4;
      for (let row = 0; row < 4; row++) {
        for (let grp = 0; grp < 4; grp++) {
          const bx = 16 + grp * 24;
          const by = 46 + row * 16;
          for (let k = 0; k < 4; k++) {
            ctx.beginPath();
            ctx.moveTo(bx + k * 4, by);
            ctx.lineTo(bx + k * 4 - 1, by + 10);
            ctx.stroke();
          }
          ctx.beginPath();
          ctx.moveTo(bx - 2, by + 9);
          ctx.lineTo(bx + 15, by + 1);
          ctx.stroke();
        }
      }
      ctx.fillStyle = 'rgba(225, 228, 220, 0.85)';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText('412...', 76, 118);
    }),
    // Разворот журнала смен
    logbookPage: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#c5beaa';
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = '#4c463c';
      ctx.fillRect(62, 0, 4, s);
      ctx.fillStyle = 'rgba(40,46,56,0.75)';
      for (let y = 14; y < 114; y += 10) {
        ctx.fillRect(8, y, 48, 2);
        if (y < 52) ctx.fillRect(72, y, 44, 2);
      }
      ctx.fillStyle = '#7c2e28';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('2012', 12, 26);
    }),
    // Нацарапанная на бетонной стене бункера надпись
    bunkerGraffiti: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#5c6264';
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 360; i++) {
        ctx.fillStyle = i % 2 ? 'rgba(28,32,34,0.28)' : 'rgba(130,136,138,0.18)';
        ctx.fillRect((i * 23) % s, (i * 41) % s, 3, 3);
      }
      ctx.fillStyle = 'rgba(226, 228, 220, 0.86)';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('КОГДА ЗАГРЕМИТ —', 64, 42);
      ctx.fillText('НЕ ЗАКРЫВАЙ ГЛАЗА,', 64, 64);
      ctx.fillText('ТАК КРАСИВЕЕ', 64, 86);
    }),
    // Панель пульта в бетонном посту
    consoleFace: makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#2b3133';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#5c6466';
      ctx.lineWidth = 3;
      ctx.strokeRect(4, 4, s - 8, s - 8);
      // Аналоговый прибор
      ctx.fillStyle = '#bfc4b4';
      ctx.beginPath();
      ctx.arc(36, 38, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#222424';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(36, 38);
      ctx.lineTo(46, 27);
      ctx.stroke();
      // Схема 6 скважин
      ctx.fillStyle = '#1b1f20';
      ctx.fillRect(68, 18, 48, 38);
      ctx.fillStyle = '#c9864c';
      for (let r = 0; r < 2; r++) {
        for (let cIdx = 0; cIdx < 3; cIdx++) {
          ctx.fillRect(76 + cIdx * 14, 26 + r * 14, 6, 6);
        }
      }
      // Подписи под тумблерами
      ctx.fillStyle = '#cfd4ce';
      ctx.font = 'bold 9px sans-serif';
      ctx.fillText('СЕТЬ', 16, 108);
      ctx.fillText('СИГН', 52, 108);
      ctx.fillText('ПОСТ', 90, 108);
    })
  };

  // Вспомогательная фабрика для открывающейся металлической двери на петлях
  function createHingedDoor(opts) {
    const {
      hingeX, hingeY, hingeZ,
      width, height, thickness,
      axis, // 'z' (полотно тянется по +Z от петли) | 'x' (по +X)
      openSign, // +1 или -1 для угла 95°
      label,
      doorColor,
      closedColliderBounds
    } = opts;

    const pivot = new THREE.Group();
    pivot.position.set(hingeX, hingeY, hingeZ);
    scene.add(pivot);

    const leafW = axis === 'z' ? thickness : width;
    const leafL = axis === 'z' ? width : thickness;
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(leafW, height, leafL),
      makeMat(TEXTURES.rustMetal, 1, 2, doorColor || 0x6f7a7c)
    );
    leaf.position.set(
      axis === 'z' ? 0 : width * 0.5,
      height * 0.5,
      axis === 'z' ? width * 0.5 : 0
    );
    leaf.castShadow = true;
    leaf.receiveShadow = true;
    pivot.add(leaf);

    // Ребра жесткости и дверная ручка с обеих сторон
    const handleMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x26292b);
    const h1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.16, 0.045), handleMat);
    if (axis === 'z') {
      h1.position.set(0, height * 0.48, width - 0.16);
    } else {
      h1.position.set(width - 0.16, height * 0.48, 0);
      h1.rotation.y = Math.PI / 2;
    }
    pivot.add(h1);

    // Коллайдер двери, который отключается при повороте > 20°
    const collider = { ...closedColliderBounds, materialType: 'metal' };
    world.boxes.push(collider);

    const state = {
      open: false,
      get isOpen() { return this.open; },
      locked: false,
      lockMessage: 'Дверь заблокирована.',
      angle: 0,
      targetAngle: 0,
      pivot,
      collider,
      setClosed() {
        this.open = false;
        this.targetAngle = 0;
        AUDIO.doorCreak(false);
      },
      toggle() {
        if (this.locked) {
          interaction.dialogue.showThought(this.lockMessage);
          return;
        }
        this.open = !this.open;
        this.targetAngle = this.open ? openSign * THREE.MathUtils.degToRad(95) : 0;
        AUDIO.doorCreak(this.open);
      }
    };

    const entry = interaction.register({
      type: 'trigger',
      label,
      mesh: pivot,
      hitMeshes: [leaf, h1],
      silentTrigger: true,
      onTrigger: () => state.toggle()
    });
    state.entry = entry;

    levelUpdaters.push((dt) => {
      state.angle = THREE.MathUtils.lerp(state.angle, state.targetAngle, Math.min(1, dt * 6.5));
      pivot.rotation.y = state.angle;
      if (Math.abs(state.angle) > 0.32) {
        collider.minY = -9999;
        collider.maxY = -9998;
      } else {
        collider.minY = closedColliderBounds.minY;
        collider.maxY = closedColliderBounds.maxY;
      }
    });

    return state;
  }

  // === 7. ОТКРЫВАЮЩАЯСЯ БЫТОВКА С ИНТЕРЬЕРОМ, ПРОЖЕКТОР, БОЧКИ И БЛОКИ ===
  const cabGroundY = getQuarryHeight(cabX, cabZ);
  const slabTopY = cabGroundY + 0.20;
  const slabH = 1.40; // утоплена на 1.2 м в грунт
  const cabW = 3.2;
  const cabH = 2.65;
  const cabL = 6.2;
  const wallT = 0.14;

  // Бетонная плита-основание под бытовкой
  addSolidBox(
    cabX + 0.55,
    slabTopY - slabH * 0.5,
    cabZ,
    5.4,
    slabH,
    8.2,
    TEXTURES.concrete,
    2,
    3,
    'concrete',
    0x9aa0a2
  );

  const cabBaseY = slabTopY;
  const cabFloorTopY = cabBaseY + 0.24; // +0.24 м над плитой (легко перешагивается)
  const cabCeilBotY = cabFloorTopY + 2.46;
  const doorX = cabX + cabW * 0.5 - wallT * 0.5;
  const doorZ = cabZ + 1.15;
  const doorW = 1.12;
  const doorH = 2.18;

  // Полозья под днищем бытовки
  addSolidBox(cabX - 1.1, cabBaseY + 0.10, cabZ, 0.28, 0.20, cabL + 0.45, TEXTURES.rustMetal, 1, 3, 'metal', 0x626668);
  addSolidBox(cabX + 1.1, cabBaseY + 0.10, cabZ, 0.28, 0.20, cabL + 0.45, TEXTURES.rustMetal, 1, 3, 'metal', 0x626668);

  // Пол бытовки (отдельный проходимый коллайдер)
  addSolidBox(cabX, cabFloorTopY - 0.08, cabZ, cabW, 0.16, cabL, TEXTURES.floor, 2, 4, 'metal', 0x7c8284);

  // Потолок бытовки
  addSolidBox(cabX, cabCeilBotY + 0.09, cabZ, cabW, 0.18, cabL, TEXTURES.rustMetal, 2, 4, 'metal', 0x7a8286);

  // 3 глухие стены с индивидуальными коллайдерами: задняя (западная), северная, южная
  addSolidBox(cabX - cabW * 0.5 + wallT * 0.5, cabFloorTopY + 1.23, cabZ, wallT, 2.46, cabL, TEXTURES.rustMetal, 3, 1.5, 'metal', 0x8a9498);
  addSolidBox(cabX, cabFloorTopY + 1.23, cabZ - cabL * 0.5 + wallT * 0.5, cabW - wallT * 2, 2.46, wallT, TEXTURES.rustMetal, 2, 1.5, 'metal', 0x869094);
  addSolidBox(cabX, cabFloorTopY + 1.23, cabZ + cabL * 0.5 - wallT * 0.5, cabW - wallT * 2, 2.46, wallT, TEXTURES.rustMetal, 2, 1.5, 'metal', 0x869094);

  // Передняя (восточная) стена разбита вокруг дверного проема (z: [doorZ - 0.56 .. doorZ + 0.56])
  const frontNorthMinZ = cabZ - cabL * 0.5 + wallT;
  const frontNorthMaxZ = doorZ - doorW * 0.5;
  const frontNorthLen = frontNorthMaxZ - frontNorthMinZ;
  addSolidBox(
    doorX,
    cabFloorTopY + 1.23,
    (frontNorthMinZ + frontNorthMaxZ) * 0.5,
    wallT,
    2.46,
    frontNorthLen,
    TEXTURES.rustMetal,
    2,
    1.5,
    'metal',
    0x8e989c
  );

  const frontSouthMinZ = doorZ + doorW * 0.5;
  const frontSouthMaxZ = cabZ + cabL * 0.5 - wallT;
  const frontSouthLen = frontSouthMaxZ - frontSouthMinZ;
  addSolidBox(
    doorX,
    cabFloorTopY + 1.23,
    (frontSouthMinZ + frontSouthMaxZ) * 0.5,
    wallT,
    2.46,
    frontSouthLen,
    TEXTURES.rustMetal,
    1,
    1.5,
    'metal',
    0x8e989c
  );

  // Перемычка над дверью
  const lintelH = cabCeilBotY - (cabFloorTopY + doorH);
  addSolidBox(
    doorX,
    cabFloorTopY + doorH + lintelH * 0.5,
    doorZ,
    wallT,
    lintelH,
    doorW,
    TEXTURES.rustMetal,
    1,
    0.5,
    'metal',
    0x8e989c
  );

  // Открывающаяся на петлях металлическая дверь бытовки (поворот на 95° наружу)
  levelState.cabinDoor = createHingedDoor({
    hingeX: cabX + cabW * 0.5 + 0.01,
    hingeY: cabFloorTopY + 0.02,
    hingeZ: doorZ - doorW * 0.5,
    width: doorW - 0.04,
    height: doorH - 0.04,
    thickness: 0.06,
    axis: 'z',
    openSign: 1,
    label: 'ДВЕРЬ БЫТОВКИ',
    doorColor: 0x6f7a7c,
    closedColliderBounds: {
      minX: doorX - 0.14,
      maxX: doorX + 0.18,
      minY: cabFloorTopY,
      maxY: cabFloorTopY + doorH,
      minZ: doorZ - doorW * 0.5,
      maxZ: doorZ + doorW * 0.5
    }
  });

  // Внешняя обшивка крыши, козырек, труба буржуйки и полоса разметки по глухим бортам
  const cabRoof = new THREE.Mesh(
    new THREE.BoxGeometry(cabW + 0.34, 0.16, cabL + 0.34),
    makeMat(TEXTURES.rustMetal, 3, 4, 0x767b7d)
  );
  cabRoof.position.set(cabX, cabCeilBotY + 0.22, cabZ);
  cabRoof.rotation.z = 0.03;
  cabRoof.castShadow = true;
  scene.add(cabRoof);

  const backStripe = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.22, cabL + 0.04),
    makeMat(TEXTURES.hazard, 4, 1)
  );
  backStripe.position.set(cabX - cabW * 0.5 - 0.02, cabBaseY + 0.58, cabZ);
  scene.add(backStripe);

  const chimney = new THREE.Mesh(
    new THREE.CylinderGeometry(0.085, 0.095, 1.45, 7),
    makeMat(TEXTURES.rustMetal, 1, 2, 0x525558)
  );
  chimney.position.set(cabX - 0.75, cabCeilBotY + 0.96, cabZ - 1.65);
  chimney.castShadow = true;
  scene.add(chimney);

  const chimneyCap = new THREE.Mesh(
    new THREE.ConeGeometry(0.18, 0.16, 7),
    makeMat(TEXTURES.rustMetal, 1, 1, 0x45484a)
  );
  chimneyCap.position.set(cabX - 0.75, cabCeilBotY + 1.74, cabZ - 1.65);
  scene.add(chimneyCap);

  // Крыльцо у двери (вровень с полом бытовки, основание утоплено на 1.2 м)
  addSolidBox(
    cabX + cabW * 0.5 + 0.48,
    cabGroundY - 0.38,
    doorZ,
    0.96,
    1.64,
    1.55,
    TEXTURES.grating,
    1,
    1,
    'metal',
    0xffffff
  );

  // Дверная рама (косяки по краям проема), окно и табличка снаружи
  const frameMat = makeMat(TEXTURES.rustMetal, 1, 2, 0x45494b);
  const jambN = new THREE.Mesh(new THREE.BoxGeometry(0.18, doorH, 0.06), frameMat);
  jambN.position.set(doorX, cabFloorTopY + doorH * 0.5, doorZ - doorW * 0.5);
  const jambS = new THREE.Mesh(new THREE.BoxGeometry(0.18, doorH, 0.06), frameMat);
  jambS.position.set(doorX, cabFloorTopY + doorH * 0.5, doorZ + doorW * 0.5);
  scene.add(jambN, jambS);

  const winGlassMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x6e5c3a }));
  const winGlassOut = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 0.72), winGlassMat);
  winGlassOut.position.set(cabX + cabW * 0.5 + 0.04, cabBaseY + 1.68, cabZ - 1.25);
  winGlassOut.rotation.y = Math.PI / 2;
  scene.add(winGlassOut);

  const winFrame = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.82, 1.22),
    makeMat(TEXTURES.rustMetal, 1, 1, 0x3b3e40)
  );
  winFrame.position.set(cabX + cabW * 0.5 + 0.01, cabBaseY + 1.68, cabZ - 1.25);
  scene.add(winFrame);

  addSign(['БЫТОВКА №1', 'ГОРИЗОНТ -230 М'], cabX + cabW * 0.5 + 0.04, cabBaseY + 1.78, cabZ - 0.05, Math.PI / 2, 1.05, 0.50);

  const awning = new THREE.Mesh(
    new THREE.BoxGeometry(0.72, 0.06, 1.45),
    makeMat(TEXTURES.rustMetal, 1, 1, 0x56595b)
  );
  awning.position.set(cabX + cabW * 0.5 + 0.36, cabBaseY + 2.52, doorZ);
  awning.rotation.z = -0.18;
  scene.add(awning);

  const lampFixtureMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xf0be66 }));
  const lampFixture = new THREE.Mesh(
    new THREE.CylinderGeometry(0.10, 0.14, 0.16, 7),
    lampFixtureMat
  );
  lampFixture.position.set(cabX + cabW * 0.5 + 0.26, cabBaseY + 2.40, doorZ);
  scene.add(lampFixture);

  const lampLight = new THREE.PointLight(0xe6a84c, 10.5, 16, 1.45);
  lampLight.position.set(cabX + cabW * 0.5 + 0.40, cabBaseY + 2.34, doorZ);
  scene.add(lampLight);

  // Реестр объектов для последствий взрывной волны Блока №4
  const blastDamageRefs = {
    porchDamaged: false,
    barrels: [],
    floodPole: null,
    floodSpot: null,
    floodBulbMat: null,
    cabinMessGroup: null,
    sbsGroup: null,
    sbsBlueMat: null,
    ekgCabLight: null,
    ekgCabGlassMat: null
  };

  // --- ИНТЕРЬЕР БЫТОВКИ ---
  {
    // Тусклая теплая лампа под потолком внутри
    const inBulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.09, 6, 5),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xffd28a }))
    );
    inBulb.position.set(cabX, cabCeilBotY - 0.12, cabZ - 0.35);
    const inShade = new THREE.Mesh(
      new THREE.ConeGeometry(0.24, 0.12, 8, 1, true),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4042, { side: THREE.DoubleSide })
    );
    inShade.position.set(cabX, cabCeilBotY - 0.07, cabZ - 0.35);
    scene.add(inBulb, inShade);

    const cabInteriorLight = new THREE.PointLight(0xffba68, 7.5, 9.0, 1.5);
    cabInteriorLight.position.set(cabX, cabCeilBotY - 0.26, cabZ - 0.35);
    scene.add(cabInteriorLight);

    // Деревянный стол у западной стены
    const tblX = cabX - 0.88;
    const tblZ = cabZ - 1.45;
    const tblH = 0.78;
    const woodMat = makeMat(localTex.wood, 1, 1);
    const tableTop = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.06, 1.85), woodMat);
    tableTop.position.set(tblX, cabFloorTopY + tblH, tblZ);
    tableTop.castShadow = true;
    tableTop.receiveShadow = true;
    scene.add(tableTop);
    world.staticMeshes.push(tableTop);

    for (const [lx, lz] of [[-0.4, -0.82], [0.4, -0.82], [-0.4, 0.82], [0.4, 0.82]]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.07, tblH, 0.07), woodMat);
      leg.position.set(tblX + lx, cabFloorTopY + tblH * 0.5, tblZ + lz);
      scene.add(leg);
    }
    world.addBoxFromCenter(tblX, cabFloorTopY + tblH * 0.5 + 0.02, tblZ, 0.96, tblH + 0.04, 1.86, 'concrete');

    // Дымящаяся эмалированная кружка (появляется на столе бытовки после отбойки, когда все исчезают)
    const mugGroup = new THREE.Group();
    mugGroup.position.set(tblX - 0.14, cabFloorTopY + tblH + 0.03, tblZ + 0.36);
    mugGroup.visible = false;
    scene.add(mugGroup);

    const mugBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.050, 0.11, 8),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x74857c)
    );
    mugBody.position.y = 0.055;
    const mugTea = new THREE.Mesh(
      new THREE.CircleGeometry(0.046, 8),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x221610 }))
    );
    mugTea.rotation.x = -Math.PI / 2;
    mugTea.position.y = 0.102;
    const mugHandle = new THREE.Mesh(
      new THREE.TorusGeometry(0.032, 0.009, 4, 7, Math.PI),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x627068)
    );
    mugHandle.rotation.z = -Math.PI / 2;
    mugHandle.position.set(0.054, 0.058, 0);
    mugGroup.add(mugBody, mugTea, mugHandle);

    const mugSteamTex = makeLocalTexture((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 2, s * 0.5, s * 0.5, s * 0.45);
      g.addColorStop(0.0, 'rgba(220, 226, 224, 0.52)');
      g.addColorStop(0.6, 'rgba(195, 204, 206, 0.22)');
      g.addColorStop(1.0, 'rgba(180, 190, 195, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, 32);
    const mugSteamWisps = [];
    for (let i = 0; i < 3; i++) {
      const sMat = new THREE.SpriteMaterial({
        map: mugSteamTex,
        transparent: true,
        opacity: 0.35,
        depthWrite: false
      });
      const spr = new THREE.Sprite(sMat);
      spr.position.set(0, 0.14 + i * 0.08, 0);
      spr.scale.set(0.10, 0.12, 1);
      mugGroup.add(spr);
      mugSteamWisps.push({ spr, mat: sMat, phase: i * 0.33 });
    }
    const mugEntry = interaction.register({
      type: 'inspect',
      label: 'ЕЩЁ ТЁПЛАЯ КРУЖКА',
      mesh: mugGroup,
      hitMeshes: [mugBody],
      disabled: true,
      inspectText: 'Эмалированная кружка с недопитым чаем. Над ней ещё тянется тонкий пар — мастер был здесь пару минут назад, но на столе даже куртки нет.'
    });
    levelState.showSteamingMug = () => {
      mugGroup.visible = true;
      mugEntry.disabled = false;
    };
    levelUpdaters.push((dt) => {
      if (!mugGroup.visible) return;
      for (const w of mugSteamWisps) {
        w.phase = (w.phase + dt * 0.42) % 1.0;
        w.spr.position.y = 0.12 + w.phase * 0.34;
        w.spr.position.x = Math.sin(w.phase * Math.PI * 2) * 0.025;
        const sc = 0.07 + w.phase * 0.12;
        w.spr.scale.set(sc, sc * 1.25, 1);
        w.mat.opacity = Math.sin(w.phase * Math.PI) * 0.42;
      }
    });

    // Журнал смен на столе (интерактив осмотра E)
    const bookGroup = new THREE.Group();
    bookGroup.position.set(tblX + 0.10, cabFloorTopY + tblH + 0.045, tblZ - 0.25);
    bookGroup.rotation.y = 0.28;
    const bookCover = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.028, 0.44),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x4b3c34)
    );
    const bookPages = new THREE.Mesh(
      new THREE.PlaneGeometry(0.31, 0.40),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.logbookPage }))
    );
    bookPages.rotation.x = -Math.PI / 2;
    bookPages.position.y = 0.016;
    bookGroup.add(bookCover, bookPages);
    scene.add(bookGroup);

    interaction.register({
      type: 'inspect',
      label: 'ЖУРНАЛ СМЕН',
      mesh: bookGroup,
      hitMeshes: [bookCover, bookPages],
      inspectText: 'Последняя запись датирована четырнадцатью годами ранее: «Смена №2 сдана. Горизонт -230. Забой готов». Остальные страницы пусты, но угол обложки стёрт свежими пальцами.'
    });

    // Потертый термос на столе (можно взять E, бросить ЛКМ или убрать в карман R)
    const thermosGroup = new THREE.Group();
    thermosGroup.position.set(tblX + 0.14, cabFloorTopY + tblH + 0.16, tblZ + 0.42);
    const thBody = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.058, 0.25, 8),
      makeMat(TEXTURES.thermos, 1, 1)
    );
    const thCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.052, 0.055, 0.065, 8),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x9aa2a0)
    );
    thCap.position.y = 0.155;
    thermosGroup.add(thBody, thCap);
    scene.add(thermosGroup);

    interaction.register({
      id: 'thermos',
      type: 'pickup',
      label: 'ТЕРМОС (1 КГ)',
      mesh: thermosGroup,
      hitMeshes: [thBody, thCap],
      mass: 1.0,
      radius: 0.13,
      canStore: true,
      holdOffset: new THREE.Vector3(0.24, -0.22, -0.54),
      onPickup: () => {
        if (callbacks.onProgressChanged) callbacks.onProgressChanged();
      }
    });

    // Ржавый шкафчик с нацарапанными черточками дней (юго-западный угол)
    const lockX = cabX - 1.05;
    const lockZ = cabZ + 2.35;
    const lockerBody = new THREE.Mesh(
      new THREE.BoxGeometry(0.68, 1.92, 0.78),
      makeMat(TEXTURES.rustMetal, 1, 2, 0x626a6b)
    );
    lockerBody.position.set(lockX, cabFloorTopY + 0.96, lockZ);
    lockerBody.castShadow = true;
    scene.add(lockerBody);

    const lockerFront = new THREE.Mesh(
      new THREE.PlaneGeometry(0.72, 1.82),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.lockerScratches }))
    );
    lockerFront.position.set(lockX + 0.346, cabFloorTopY + 0.96, lockZ);
    lockerFront.rotation.y = Math.PI / 2;
    scene.add(lockerFront);

    world.addBoxFromCenter(lockX, cabFloorTopY + 0.96, lockZ, 0.70, 1.92, 0.80, 'metal');

    interaction.register({
      type: 'inspect',
      label: 'РЖАВЫЙ ШКАФЧИК',
      mesh: lockerBody,
      hitMeshes: [lockerBody, lockerFront],
      inspectText: 'На дверце гвоздём выцарапаны сотни черточек — счёт смен. На числе 412 царапины обрываются. Дверца намертво заварена изнутри.'
    });

    // Выцветший плакат на внутренней западной стене бытовки
    const posterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.95, 1.20),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.poster }))
    );
    posterMesh.position.set(cabX - cabW * 0.5 + wallT + 0.015, cabFloorTopY + 1.48, cabZ + 0.35);
    posterMesh.rotation.y = Math.PI / 2;
    scene.add(posterMesh);

    interaction.register({
      type: 'inspect',
      label: 'ВЫЦВЕТШИЙ ПЛАКАТ',
      mesh: posterMesh,
      hitMeshes: [posterMesh],
      inspectText: '«СЕВЕР-ОКАТЫШ. Твоя смена не кончается». Бумага отсырела от северного холода, но уголки прибиты к железу наглухо.'
    });

    // Плакат «РЕГЛАМЕНТ БЛОКА №4» на северной стене бытовки над лавкой
    const regPosterTex = makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#c8c2b0';
      ctx.fillRect(0, 0, s, s);
      // Потёртости и сырость по углам
      ctx.fillStyle = 'rgba(72, 66, 56, 0.22)';
      ctx.fillRect(0, 0, s, 14);
      ctx.fillRect(0, s - 18, s, 18);
      ctx.strokeStyle = '#2d3133';
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, s - 12, s - 12);

      // Шапка плаката
      ctx.fillStyle = '#282d30';
      ctx.fillRect(10, 10, s - 20, 22);
      ctx.fillStyle = '#d99a4a';
      ctx.font = 'bold 11px monospace';
      ctx.textAlign = 'center';
      ctx.fillText('РЕГЛАМЕНТ БЛОКА №4', s * 0.5, 25);

      // Пункты регламента
      ctx.fillStyle = '#222628';
      ctx.font = 'bold 9px monospace';
      ctx.textAlign = 'left';
      const lines = [
        '1. ОСУШЕНИЕ ЗУМПФА',
        '2. ЗАМЕР 6 СКВАЖИН',
        '3. УЛОЖИТЬ КАССЕТЫ',
        '4. ЗАЛИТЬ ГЕЛЬ',
        '5. ЗАСЫПКА КРОШКОЙ',
        '6. СХЕМА: 3-4-2-5-1-6'
      ];
      lines.forEach((ln, idx) => {
        ctx.fillText(ln, 14, 48 + idx * 14);
      });

      // Тонкая черта и мелкая приписка обжигового цеха
      ctx.strokeStyle = '#5c5850';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(14, 134);
      ctx.lineTo(s - 14, 134);
      ctx.stroke();

      ctx.fillStyle = '#543c2c';
      ctx.font = '7px monospace';
      ctx.fillText('ОБЖИГ. ЦЕХ: ОК-306 СЕКТОР А', 14, 144);
      ctx.fillText('АВАРИЙНЫЙ СБРОС: 4-0-4', 14, 153);
    }, 160);

    const regPosterMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.12, 1.18),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: regPosterTex }))
    );
    regPosterMesh.position.set(cabX + 0.18, cabFloorTopY + 1.50, cabZ - cabL * 0.5 + wallT + 0.018);
    scene.add(regPosterMesh);

    interaction.register({
      type: 'inspect',
      label: 'РЕГЛАМЕНТ БЛОКА №4',
      mesh: regPosterMesh,
      hitMeshes: [regPosterMesh],
      inspectText: 'РЕГЛАМЕНТ БЛОКА №4: удерживать осушение зумпфа, замерить 6 скважин, уложить кассеты, залить гель, засыпать крошкой, скоммутировать по схеме 3-4-2-5-1-6. Мелким шрифтом внизу: «Памятка обжигового цеха: аварийный сброс линии ОК-306, сектор А — код 4-0-4».',
      onInspect: () => {
        if (callbacks.onClueFound) {
          callbacks.onClueFound('kilnCode', 'ОК-306, сектор А — аварийный сброс: 4-0-4');
        }
      }
    });

    // Лавка у северной стены для уюта
    const bench = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.08, 0.42), woodMat);
    bench.position.set(cabX + 0.25, cabFloorTopY + 0.44, cabZ - 2.65);
    scene.add(bench);
    world.addBoxFromCenter(cabX + 0.25, cabFloorTopY + 0.24, cabZ - 2.65, 1.46, 0.48, 0.44, 'concrete');

    // Следы взрывной волны внутри бытовки (включаются после отбойки, кружка остаётся стоять целой)
    const cabinMessGroup = new THREE.Group();
    cabinMessGroup.visible = false;
    scene.add(cabinMessGroup);
    const paperMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xbcb6a2 }));
    for (const [px, pz, ry] of [
      [cabX - 0.12, cabZ - 0.82, 0.4],
      [cabX + 0.32, cabZ - 0.45, -0.8],
      [cabX - 0.25, cabZ + 0.35, 1.1],
      [cabX + 0.48, cabZ + 0.72, -0.35]
    ]) {
      const sheet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.008, 0.32), paperMat);
      sheet.position.set(px, cabFloorTopY + 0.01, pz);
      sheet.rotation.y = ry;
      cabinMessGroup.add(sheet);
    }
    const fallenStool = new THREE.Group();
    fallenStool.position.set(cabX + 0.18, cabFloorTopY + 0.20, cabZ - 1.35);
    fallenStool.rotation.set(0.15, 0.65, Math.PI * 0.48);
    const stoolTop = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.05, 0.36), woodMat);
    fallenStool.add(stoolTop);
    for (const [lx, lz] of [[-0.13, -0.13], [0.13, -0.13], [-0.13, 0.13], [0.13, 0.13]]) {
      const sLeg = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.42, 0.045), woodMat);
      sLeg.position.set(lx, -0.22, lz);
      fallenStool.add(sLeg);
    }
    cabinMessGroup.add(fallenStool);
    const floorDustMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x6f7578 }));
    for (let di = 0; di < 6; di++) {
      const mound = new THREE.Mesh(new THREE.CylinderGeometry(0.22 + (di % 3) * 0.11, 0.36 + (di % 3) * 0.12, 0.025, 7), floorDustMat);
      mound.position.set(cabX + 0.45 - (di % 2) * 0.72, cabFloorTopY + 0.012, cabZ - 1.8 + di * 0.75);
      cabinMessGroup.add(mound);
    }
    blastDamageRefs.cabinMessGroup = cabinMessGroup;
  }

  // Прожектор на кривом ржавом столбе (фундамент утоплен на 1.2 м в грунт)
  {
    const poleX = cabX + 2.6;
    const poleZ = cabZ - 4.4;
    const poleY = getQuarryHeight(poleX, poleZ);

    const poleGroup = new THREE.Group();
    poleGroup.position.set(poleX, poleY, poleZ);
    poleGroup.rotation.z = -0.075;
    poleGroup.rotation.x = 0.04;
    scene.add(poleGroup);

    const poleBase = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.65, 0.76), makeMat(TEXTURES.concrete, 1, 1));
    poleBase.position.y = -0.375;
    const poleShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 7.2, 7), makeMat(TEXTURES.rustMetal, 1, 4, 0x626668));
    poleShaft.position.y = 3.35;
    poleShaft.castShadow = true;

    const crossBar = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.10, 0.10), makeMat(TEXTURES.rustMetal, 1, 1, 0x505456));
    crossBar.position.set(0.25, 6.75, 0);

    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.36, 0.34), makeMat(TEXTURES.rustMetal, 1, 1, 0x45494b));
    housing.position.set(0.45, 6.78, 0.14);
    housing.rotation.set(0.45, -0.35, 0);

    const floodBulbMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xffe4b0 }));
    const bulbFace = new THREE.Mesh(
      new THREE.PlaneGeometry(0.46, 0.26),
      floodBulbMat
    );
    bulbFace.position.set(0.47, 6.66, 0.30);
    bulbFace.rotation.set(0.45, -0.35, 0);

    poleGroup.add(poleBase, poleShaft, crossBar, housing, bulbFace);
    world.addCylinder(poleX, poleZ, poleY - 1.2, poleY + 4.5, 0.38, 'metal');

    const floodSpot = new THREE.SpotLight(0xffe0aa, 48, 38, Math.PI / 3.4, 0.55, 1.3);
    floodSpot.position.set(poleX + 0.5, poleY + 6.5, poleZ + 0.2);
    const floodTarget = new THREE.Object3D();
    floodTarget.position.set(cabX + 6.5, cabBaseY, cabZ + 3.2);
    scene.add(floodSpot, floodTarget);
    floodSpot.target = floodTarget;
    blastDamageRefs.floodPole = poleGroup;
    blastDamageRefs.floodSpot = floodSpot;
    blastDamageRefs.floodBulbMat = floodBulbMat;
  }

  // Пара ржавых бочек и утопленные на 1.2 м бетонные блоки ФБС
  {
    const drumMat1 = makeMat(TEXTURES.rustMetal, 1, 1, 0x7b4c39);
    const drumMat2 = makeMat(TEXTURES.rustMetal, 1, 1, 0x4a5b5e);
    const rimMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x35383a);

    function addBarrel(bx, bz, mat, tilt = 0) {
      const by = getQuarryHeight(bx, bz);
      const g = new THREE.Group();
      g.position.set(bx, by, bz);
      g.rotation.z = tilt;
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.31, 0.31, 1.12, 9), mat);
      body.position.y = 0.42;
      body.castShadow = true;
      body.receiveShadow = true;
      const rimT = new THREE.Mesh(new THREE.CylinderGeometry(0.325, 0.325, 0.05, 9), rimMat);
      rimT.position.y = 0.90;
      const rimM = new THREE.Mesh(new THREE.CylinderGeometry(0.322, 0.322, 0.04, 9), rimMat);
      rimM.position.y = 0.46;
      const rimB = new THREE.Mesh(new THREE.CylinderGeometry(0.325, 0.325, 0.05, 9), rimMat);
      rimB.position.y = 0.06;
      g.add(body, rimT, rimM, rimB);
      scene.add(g);
      world.staticMeshes.push(body);
      const col = world.addCylinder(bx, bz, by - 1.2, by + 0.98, 0.34, 'metal');
      blastDamageRefs.barrels.push({ group: g, col, x: bx, y: by, z: bz });
    }

    addBarrel(cabX + 2.45, cabZ - 2.35, drumMat1, 0.02);
    addBarrel(cabX + 3.18, cabZ - 2.02, drumMat2, -0.04);

    const blk1Y = getQuarryHeight(cabX + 4.4, cabZ - 3.0);
    addSolidBox(cabX + 4.4, blk1Y - 0.16, cabZ - 3.0, 1.85, 2.08, 0.72, TEXTURES.concrete, 1, 1, 'concrete', 0x8c9294);
    const blk2Y = getQuarryHeight(cabX + 5.2, cabZ - 2.15);
    addSolidBox(cabX + 5.2, blk2Y - 0.16, cabZ - 2.15, 0.76, 2.08, 1.75, TEXTURES.concrete, 1, 1, 'concrete', 0x82888a);
  }

  // Мерцание уличной лампы у входа в бытовку (после взрыва лампа полумёртвая, прерывисто мигает)
  let porchLampTime = 0;
  levelUpdaters.push((dt) => {
    porchLampTime += dt;
    if (blastDamageRefs.porchDamaged) {
      const sputter = Math.sin(porchLampTime * 11.3) * Math.sin(porchLampTime * 27.7);
      const on = sputter > 0.22;
      lampLight.intensity = on ? (2.8 + sputter * 3.6) : 0.15;
      lampFixtureMat.color.setHex(on ? 0xc2904a : 0x342a1f);
      if (blastDamageRefs.floodSpot && blastDamageRefs.floodBulbMat) {
        const fOn = Math.sin(porchLampTime * 7.1 + 1.3) > -0.35;
        blastDamageRefs.floodSpot.intensity = fOn ? 14.0 : 1.5;
        blastDamageRefs.floodBulbMat.color.setHex(fOn ? 0xb49e72 : 0x3b352a);
      }
    } else {
      lampLight.intensity = 10.2 + Math.sin(porchLampTime * 17.0) * 0.35 + Math.sin(porchLampTime * 41.0) * 0.22;
    }
  });

  // === 8. ТЯЖЕЛАЯ КАРЬЕРНАЯ ТЕХНИКА (ЭКГ, 3 БЕЛАЗА, ПОЕЗД ПО КРОМКЕ, НАСОСНАЯ У ЗУМПФА) ===

  // 8.1 Карьерный экскаватор ЭКГ на нижней площадке у кучи породы (гусеницы с коллизией подтягивания)
  const ekgX = 21.0;
  const ekgZ = 21.0;
  const ekgGroundY = getQuarryHeight(ekgX, ekgZ);
  {
    const ekgRoot = new THREE.Group();
    ekgRoot.position.set(ekgX, ekgGroundY, ekgZ);
    scene.add(ekgRoot);

    const ekgYellowMat = makeMat(localTex.machineryYellow, 2, 2);
    const ekgDarkMat = makeMat(TEXTURES.rustMetal, 2, 2, 0x3b4044);
    const ekgTrackMat = makeMat(localTex.tireRubber, 4, 1, 0x52565a);
    const ekgCableMat = makeMat(TEXTURES.rustMetal, 1, 4, 0x252729);

    // Две массивные гусеницы вдоль оси Z (высота верха 1.32 м — идеально для подтягивания Space!)
    for (const side of [-1, 1]) {
      const tx = side * 2.15;
      const trackGroup = new THREE.Group();
      trackGroup.position.set(tx, 0, 0);
      ekgRoot.add(trackGroup);

      // Заглубление опор на 1.2 м в грунт под гусеницами
      const trackSkirt = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.45, 5.4), ekgDarkMat);
      trackSkirt.position.y = -0.50;
      trackGroup.add(trackSkirt);

      // Основная рама гусеницы со скошенными концами (составная геометрия)
      const mainHull = new THREE.Mesh(new THREE.BoxGeometry(1.38, 1.28, 4.9), ekgTrackMat);
      mainHull.position.y = 0.68;
      mainHull.castShadow = true;
      mainHull.receiveShadow = true;
      trackGroup.add(mainHull);

      for (const end of [-1, 1]) {
        const sprocket = new THREE.Mesh(
          new THREE.CylinderGeometry(0.64, 0.64, 1.40, 10),
          ekgTrackMat
        );
        sprocket.rotation.z = Math.PI / 2;
        sprocket.position.set(0, 0.68, end * 2.45);
        sprocket.castShadow = true;
        trackGroup.add(sprocket);

        const hub = new THREE.Mesh(
          new THREE.CylinderGeometry(0.28, 0.28, 1.46, 8),
          ekgDarkMat
        );
        hub.rotation.z = Math.PI / 2;
        hub.position.set(0, 0.68, end * 2.45);
        trackGroup.add(hub);
      }

      // Опорные катки и грунтозацепы
      for (let rz = -1.8; rz <= 1.85; rz += 0.9) {
        const roller = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.26, 1.44, 7), ekgDarkMat);
        roller.rotation.z = Math.PI / 2;
        roller.position.set(0, 0.34, rz);
        trackGroup.add(roller);
      }

      // Коллайдер гусеницы (высота верха 1.32 м — игрок может залезть подтягиванием!)
      world.addBoxFromCenter(ekgX + tx, ekgGroundY + 0.66, ekgZ, 1.42, 1.32, 6.2, 'metal');
      world.staticMeshes.push(mainHull);
    }

    // Нижняя рама и опорно-поворотный круг
    const carbody = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.72, 3.8), ekgDarkMat);
    carbody.position.y = 1.25;
    carbody.castShadow = true;
    ekgRoot.add(carbody);

    const slewRing = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.95, 0.55, 12), ekgDarkMat);
    slewRing.position.y = 1.82;
    ekgRoot.add(slewRing);

    // Поворотная платформа (развернута к куче породы на юго-восток)
    const upperHouse = new THREE.Group();
    upperHouse.position.set(0, 2.08, 0);
    upperHouse.rotation.y = 0.72;
    ekgRoot.add(upperHouse);

    // Корпус машинного отделения со скошенной крышей и противовесом
    const houseMain = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.65, 6.2), ekgYellowMat);
    houseMain.position.set(0, 1.35, -0.8);
    houseMain.castShadow = true;
    houseMain.receiveShadow = true;
    upperHouse.add(houseMain);

    const houseRoof = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 2.35, 5.8, 4), ekgDarkMat);
    houseRoof.rotation.y = Math.PI / 4;
    houseRoof.rotation.x = Math.PI / 2;
    houseRoof.scale.set(1.32, 1.0, 0.32);
    houseRoof.position.set(0, 2.86, -0.8);
    upperHouse.add(houseRoof);

    const counterweight = new THREE.Mesh(new THREE.BoxGeometry(4.5, 2.25, 1.35), ekgDarkMat);
    counterweight.position.set(0, 1.20, -4.15);
    counterweight.castShadow = true;
    upperHouse.add(counterweight);

    // Коллайдер центральной надстройки (начинается с y + 1.8, не мешая стоять на концах гусениц)
    world.addBoxFromCenter(ekgX, ekgGroundY + 3.25, ekgZ, 4.4, 2.9, 4.4, 'metal');

    // Кабина машиниста сбоку со слабым внутренним светом
    const opCab = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.15, 2.35), ekgYellowMat);
    opCab.position.set(2.35, 1.65, 1.45);
    opCab.castShadow = true;
    upperHouse.add(opCab);

    const cabGlassMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xc29e5a }));
    const cabFrontWin = new THREE.Mesh(new THREE.PlaneGeometry(1.22, 1.05), cabGlassMat);
    cabFrontWin.position.set(2.35, 1.88, 2.64);
    const cabSideWin = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.95), cabGlassMat);
    cabSideWin.position.set(3.14, 1.88, 1.45);
    cabSideWin.rotation.y = Math.PI / 2;
    upperHouse.add(cabFrontWin, cabSideWin);

    const ekgCabLight = new THREE.PointLight(0xe5a852, 6.0, 14, 1.5);
    ekgCabLight.position.set(2.55, 1.95, 2.95);
    upperHouse.add(ekgCabLight);
    blastDamageRefs.ekgCabLight = ekgCabLight;
    blastDamageRefs.ekgCabGlassMat = cabGlassMat;

    // Двуногая стойка (A-frame gantry) на крыше
    for (const side of [-1, 1]) {
      const legF = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 4.8, 6), ekgDarkMat);
      legF.position.set(side * 1.35, 4.75, -0.35);
      legF.rotation.x = -0.32;
      const legB = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.2, 6), ekgDarkMat);
      legB.position.set(side * 1.35, 4.70, -2.55);
      legB.rotation.x = 0.42;
      upperHouse.add(legF, legB);
    }
    const gantryHead = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.35, 0.42), ekgDarkMat);
    gantryHead.position.set(0, 6.95, -1.25);
    upperHouse.add(gantryHead);

    // Решетчатая стрела (две мощные балки + поперечины + головные блоки)
    const boomGroup = new THREE.Group();
    boomGroup.position.set(0, 1.75, 2.15);
    boomGroup.rotation.x = -0.78; // угол наклона ~45°
    upperHouse.add(boomGroup);

    const boomLen = 13.8;
    for (const side of [-1, 1]) {
      const chord = new THREE.Mesh(new THREE.BoxGeometry(0.32, boomLen, 0.48), ekgYellowMat);
      chord.position.set(side * 0.82, boomLen * 0.5, 0);
      chord.castShadow = true;
      boomGroup.add(chord);
    }
    for (let by = 1.2; by < boomLen - 0.5; by += 1.65) {
      const strut = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.18, 0.24), ekgDarkMat);
      strut.position.set(0, by, 0);
      boomGroup.add(strut);
      const diag = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.12, 0.14), ekgDarkMat);
      diag.position.set(0, by + 0.8, 0);
      diag.rotation.z = (Math.floor(by) % 2 === 0) ? 0.68 : -0.68;
      boomGroup.add(diag);
    }
    // Головной блок-шкив на вершине стрелы
    const boomSheave = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.55, 10), ekgDarkMat);
    boomSheave.rotation.z = Math.PI / 2;
    boomSheave.position.set(0, boomLen, 0);
    boomGroup.add(boomSheave);

    // Ванты (тросы) от двуногой стойки к вершине стрелы
    const boomTipLocal = new THREE.Vector3(0, 1.75 + Math.cos(0.78) * boomLen, 2.15 + Math.sin(0.78) * boomLen);
    for (const side of [-1, 1]) {
      const start = new THREE.Vector3(side * 1.25, 6.95, -1.25);
      const end = new THREE.Vector3(side * 0.75, boomTipLocal.y, boomTipLocal.z);
      const dist = start.distanceTo(end);
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, dist, 5), ekgCableMat);
      cable.position.copy(start).add(end).multiplyScalar(0.5);
      cable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.clone().sub(start).normalize());
      upperHouse.add(cable);
    }

    // Рукоять, подъемный трос и массивный зубчатый ковш
    const dipperPivot = new THREE.Group();
    dipperPivot.position.set(0, 6.45, 7.25);
    upperHouse.add(dipperPivot);

    const stick = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 7.6), ekgDarkMat);
    stick.position.set(0, -1.15, 2.45);
    stick.rotation.x = 0.52;
    stick.castShadow = true;
    dipperPivot.add(stick);

    // Зубчатый ковш из 4 плит + 5 мощных стальных зубьев
    const bucketGroup = new THREE.Group();
    bucketGroup.position.set(0, -3.15, 5.45);
    bucketGroup.rotation.x = 0.35;
    dipperPivot.add(bucketGroup);

    const bBack = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.85, 0.16), ekgDarkMat);
    bBack.position.set(0, 0, -0.95);
    const bBot = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.16, 2.10), ekgDarkMat);
    bBot.position.set(0, -0.88, 0.05);
    const bSideL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.85, 2.05), ekgYellowMat);
    bSideL.position.set(-1.02, 0, 0);
    const bSideR = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.85, 2.05), ekgYellowMat);
    bSideR.position.set(1.02, 0, 0);
    bucketGroup.add(bBack, bBot, bSideL, bSideR);

    // 5 стальных зубьев на режущей кромке ковша
    for (let tIdx = -2; tIdx <= 2; tIdx++) {
      const tooth = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.68, 5), ekgDarkMat);
      tooth.rotation.x = Math.PI / 2;
      tooth.position.set(tIdx * 0.42, -0.82, 1.34);
      bucketGroup.add(tooth);
    }

    // Подъемный трос от вершины стрелы к ковшу
    const hoistStart = new THREE.Vector3(0, boomTipLocal.y, boomTipLocal.z);
    const hoistEnd = new THREE.Vector3(0, 4.15, 12.6);
    const hoistDist = hoistStart.distanceTo(hoistEnd);
    const hoistCable = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, hoistDist, 5), ekgCableMat);
    hoistCable.position.copy(hoistStart).add(hoistEnd).multiplyScalar(0.5);
    hoistCable.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), hoistEnd.clone().sub(hoistStart).normalize());
    upperHouse.add(hoistCable);

    // Крупная куча дробленой породы прямо под ковшом ЭКГ (утоплена в грунт)
    const pileX = ekgX + Math.sin(0.72) * 12.8;
    const pileZ = ekgZ + Math.cos(0.72) * 12.8;
    const pileY = getQuarryHeight(pileX, pileZ);
    const pileGeo = deformGeometry(new THREE.ConeGeometry(5.6, 4.4, 9, 2), (v) => {
      const n = 0.84 + 0.28 * Math.sin(v.x * 1.4 + v.z * 1.7);
      v.x *= n;
      v.z *= n * 0.88;
      if (v.y < -1.8) v.y -= 1.2;
    });
    const orePile = new THREE.Mesh(pileGeo, makeMat(TEXTURES.ore, 3, 2, 0x868a90, { flatShading: true }));
    orePile.position.set(pileX, pileY + 1.4, pileZ);
    orePile.castShadow = true;
    orePile.receiveShadow = true;
    scene.add(orePile);
    world.staticMeshes.push(orePile);
    world.addCylinder(pileX, pileZ, pileY - 1.2, pileY + 2.6, 3.8, 'concrete');

    let ekgTime = 0;
    levelUpdaters.push((dt) => {
      ekgTime += dt;
      // Легкая вибрация и едва заметное покачивание подвешенного ковша
      dipperPivot.rotation.x = Math.sin(ekgTime * 0.9) * 0.014;
      upperHouse.rotation.y = 0.72 + Math.sin(ekgTime * 0.22) * 0.03;
    });

    levelState.excavator = ekgRoot;
  }

  // 8.2 Три карьерных самосвала (БелАЗы) строго вдоль кривой levelState.haulRoadCurve
  {
    const truckYellowMat = makeMat(localTex.machineryYellow, 2, 2);
    const truckDarkMat = makeMat(TEXTURES.rustMetal, 2, 1, 0x2a2e31);
    const truckSteelMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x454a4d);
    const tireMat = makeMat(localTex.tireRubber, 2, 1);
    const rimMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x8d7236);
    const oreLoadMat = makeMat(TEXTURES.ore, 2, 2, 0x3b3f44, { flatShading: true });
    const cabGlowWinMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xb68a4d }));
    const cabGlassFrameMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x1e2224);
    const headLampMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xfff2c6 }));
    const headConeMat = new THREE.MeshBasicMaterial({
      color: 0xffe8b0,
      transparent: true,
      opacity: 0.095,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    });

    function buildBelazTruck() {
      const g = new THREE.Group();
      const wheels = [];

      // 6 массивных карьерных колёс (R = 1.45 м, спереди одинарные, сзади сдвоенные)
      const wheelGeo = new THREE.CylinderGeometry(1.45, 1.45, 0.95, 10);
      wheelGeo.rotateZ(Math.PI / 2);
      const hubGeo = new THREE.CylinderGeometry(0.68, 0.68, 1.02, 8);
      hubGeo.rotateZ(Math.PI / 2);
      const lugGeo = new THREE.CylinderGeometry(0.32, 0.32, 1.08, 6);
      lugGeo.rotateZ(Math.PI / 2);

      const wheelPositions = [
        [-2.28, 1.45, 2.85],
        [2.28, 1.45, 2.85],
        [-2.50, 1.45, -2.25],
        [-1.46, 1.45, -2.25],
        [2.50, 1.45, -2.25],
        [1.46, 1.45, -2.25]
      ];
      for (const [wx, wy, wz] of wheelPositions) {
        const wGrp = new THREE.Group();
        wGrp.position.set(wx, wy, wz);
        wGrp.add(
          new THREE.Mesh(wheelGeo, tireMat),
          new THREE.Mesh(hubGeo, rimMat),
          new THREE.Mesh(lugGeo, truckDarkMat)
        );
        g.add(wGrp);
        wheels.push(wGrp);
      }

      // Шасси, передний бампер, площадка палубы и решётка радиатора с ламелями
      const chassis = new THREE.Mesh(new THREE.BoxGeometry(3.6, 1.18, 8.8), truckDarkMat);
      chassis.position.set(0, 1.75, 0.25);
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(5.35, 0.56, 0.52), truckDarkMat);
      bumper.position.set(0, 2.28, 4.62);
      const frontDeck = new THREE.Mesh(new THREE.BoxGeometry(5.35, 1.15, 2.45), truckYellowMat);
      frontDeck.position.set(0, 3.10, 3.35);

      // Решётка радиатора спереди (тёмная рама + горизонтальные рёбра)
      const radFrame = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.42, 0.24), truckDarkMat);
      radFrame.position.set(0.25, 3.12, 4.58);
      g.add(chassis, bumper, frontDeck, radFrame);
      for (let sy = -0.50; sy <= 0.52; sy += 0.20) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.08, 0.08), truckSteelMat);
        slat.position.set(0.25, 3.12 + sy, 4.71);
        g.add(slat);
      }

      // Диагональная лестница спереди и боковая лесенка подъёма к кабине
      const frontLadder = new THREE.Mesh(new THREE.BoxGeometry(0.68, 2.45, 0.14), truckSteelMat);
      frontLadder.position.set(-1.62, 1.92, 4.72);
      frontLadder.rotation.z = -0.42;
      g.add(frontLadder);

      // Боковая лесенка слева (стойки + перекладины)
      for (const rz of [2.45, 3.15]) {
        const rail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.15, 0.08), truckSteelMat);
        rail.position.set(-2.78, 2.25, rz);
        g.add(rail);
      }
      for (let ry = 1.45; ry <= 3.15; ry += 0.34) {
        const rung = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.06, 0.72), truckSteelMat);
        rung.position.set(-2.78, ry, 2.80);
        g.add(rung);
      }
      // Перила передней площадки
      const railTop = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.07, 0.07), truckSteelMat);
      railTop.position.set(0, 4.22, 4.52);
      g.add(railTop);
      for (const rx of [-2.55, -0.35, 1.15, 2.55]) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.65, 0.07), truckSteelMat);
        post.position.set(rx, 3.92, 4.52);
        g.add(post);
      }

      // Асимметричная кабина слева с тусклым тёплым светом внутри
      const cab = new THREE.Mesh(new THREE.BoxGeometry(2.05, 1.62, 2.18), truckYellowMat);
      cab.position.set(-1.42, 4.44, 3.18);
      const cabFrontFrame = new THREE.Mesh(new THREE.BoxGeometry(1.82, 0.88, 0.08), cabGlassFrameMat);
      cabFrontFrame.position.set(-1.42, 4.56, 4.27);
      const cabFrontWin = new THREE.Mesh(new THREE.PlaneGeometry(1.66, 0.72), cabGlowWinMat);
      cabFrontWin.position.set(-1.42, 4.56, 4.32);
      const cabSideWin = new THREE.Mesh(new THREE.PlaneGeometry(1.38, 0.66), cabGlowWinMat);
      cabSideWin.position.set(-2.46, 4.56, 3.24);
      cabSideWin.rotation.y = -Math.PI / 2;
      const cabInteriorLight = new THREE.PointLight(0xffb45c, 2.2, 5.2, 2.0);
      cabInteriorLight.position.set(-1.42, 4.55, 3.45);
      g.add(cab, cabFrontFrame, cabFrontWin, cabSideWin, cabInteriorLight);

      // Мигающий оранжевый проблесковый маячок на крыше кабины
      const beaconMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xff8c24 }));
      const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.21, 0.32, 7), beaconMat);
      beacon.position.set(-1.42, 5.40, 3.28);
      const beaconHaloMat = new THREE.MeshBasicMaterial({
        color: 0xff9426,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const beaconHalo = new THREE.Mesh(new THREE.SphereGeometry(0.50, 7, 5), beaconHaloMat);
      beaconHalo.position.copy(beacon.position);
      g.add(beacon, beaconHalo);

      // Массивный наклонный кузов с рёбрами жёсткости и широким защитным козырьком над кабиной
      const bedGroup = new THREE.Group();
      bedGroup.position.set(0, 3.72, -1.20);
      bedGroup.rotation.x = -0.075; // характерный наклон кузова к заднему борту
      const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(5.75, 0.65, 7.15), truckYellowMat);
      bedFloor.position.set(0, -0.82, 0);
      const bedSideL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.25, 7.05), truckYellowMat);
      bedSideL.position.set(-2.68, 0.35, 0);
      const bedSideR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 2.25, 7.05), truckYellowMat);
      bedSideR.position.set(2.68, 0.35, 0);
      const bedFrontWall = new THREE.Mesh(new THREE.BoxGeometry(5.65, 2.45, 0.48), truckYellowMat);
      bedFrontWall.position.set(0, 0.48, 3.32);
      const bedTail = new THREE.Mesh(new THREE.BoxGeometry(5.55, 0.52, 1.95), truckYellowMat);
      bedTail.position.set(0, -0.58, -4.25);
      bedTail.rotation.x = -0.26;
      bedGroup.add(bedFloor, bedSideL, bedSideR, bedFrontWall, bedTail);

      // Наружные рёбра жёсткости по бортам кузова
      for (let rz = -2.85; rz <= 2.75; rz += 1.12) {
        const rib = new THREE.Mesh(new THREE.BoxGeometry(5.96, 2.15, 0.24), truckDarkMat);
        rib.position.set(0, 0.32, rz);
        bedGroup.add(rib);
      }

      // Широкий защитный козырёк над кабиной + боковые косынки
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(5.72, 0.30, 3.75), truckYellowMat);
      canopy.position.set(0, 1.72, 4.42);
      canopy.rotation.x = 0.08;
      const canopyLip = new THREE.Mesh(new THREE.BoxGeometry(5.76, 0.22, 0.24), truckDarkMat);
      canopyLip.position.set(0, 1.84, 6.22);
      bedGroup.add(canopy, canopyLip);

      // Куча тёмной железной руды в кузове
      const oreHeapGeo = deformGeometry(new THREE.ConeGeometry(2.65, 1.75, 8), (v) => {
        v.z *= 1.38;
        v.x *= 0.90;
        if (v.y < 0) v.y *= 0.55;
      });
      const oreHeap = new THREE.Mesh(oreHeapGeo, oreLoadMat);
      oreHeap.position.set(0, 1.25, -0.15);
      bedGroup.add(oreHeap);
      g.add(bedGroup);

      // Фары: конусы и SpotLight направлены строго вперёд по +Z (вдоль направления движения)
      const coneGeo = new THREE.ConeGeometry(1.85, 13.5, 8, 1, true);
      coneGeo.translate(0, -6.75, 0);
      coneGeo.rotateX(-Math.PI / 2); // вершина в z=0, раскрытие строго вперёд по +Z
      for (const side of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.30, 0.16), headLampMat);
        lamp.position.set(side * 1.92, 2.52, 4.72);
        const cone = new THREE.Mesh(coneGeo, headConeMat);
        cone.position.set(side * 1.92, 2.48, 4.80);
        cone.rotation.x = 0.09; // лёгкий наклон луча вниз на дорожное полотно впереди
        g.add(lamp, cone);
      }

      const headSpot = new THREE.SpotLight(0xffebc2, 26, 38, 0.52, 0.58, 1.55);
      headSpot.position.set(0, 2.58, 4.82);
      const headSpotTarget = new THREE.Object3D();
      headSpotTarget.position.set(0, 1.05, 22.0);
      g.add(headSpot, headSpotTarget);
      headSpot.target = headSpotTarget;

      // Внутренняя детализированная кабина для поездки пассажиром (БЕЗ applyPS1Shader и без копланарных плоскостей, чтобы не было мерцания!)
      const cabInterior = new THREE.Group();
      cabInterior.position.set(-1.42, 4.44, 3.18);
      cabInterior.visible = false;
      const cabWallMat = new THREE.MeshLambertMaterial({ map: TEXTURES.rustMetal, color: 0x262c30 });
      const cabDashMat = new THREE.MeshLambertMaterial({ map: TEXTURES.rustMetal, color: 0x2a3134 });
      const cabFloorIn = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.08, 2.04), cabWallMat);
      cabFloorIn.position.set(0, -0.74, 0);
      const cabRoofIn = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.08, 2.04), cabWallMat);
      cabRoofIn.position.set(0, 0.72, 0);
      const cabBackIn = new THREE.Mesh(new THREE.BoxGeometry(1.94, 1.48, 0.08), cabWallMat);
      cabBackIn.position.set(0, 0, -0.98);
      const cabRightLower = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 2.04), cabWallMat);
      cabRightLower.position.set(0.94, -0.36, 0);
      const cabLeftLower = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.72, 2.04), cabWallMat);
      cabLeftLower.position.set(-0.94, -0.36, 0);
      const cabDash = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.42, 0.48), cabDashMat);
      cabDash.position.set(0, -0.44, 0.78);

      // Тускло-зелёная приборная панель БелАЗа (спидометр, тахометр, контрольные лампы)
      const cabDashTex = makeLocalTexture((ctx, s) => {
        ctx.fillStyle = '#141c18';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = '#4cb86a';
        ctx.lineWidth = 2;
        for (const cx of [20, 44]) {
          ctx.beginPath();
          ctx.arc(cx, 32, 10, 0, Math.PI * 2);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(cx, 32);
          ctx.lineTo(cx + 6, 26);
          ctx.stroke();
        }
        ctx.fillStyle = '#64d47c';
        ctx.fillRect(8, 50, 48, 4);
        ctx.fillStyle = '#d95838';
        ctx.fillRect(54, 14, 5, 5);
      }, 64);
      const cabDashGlowMat = new THREE.MeshBasicMaterial({ map: cabDashTex, color: 0xa4e8b2 });
      const cabDashPanel = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.22), cabDashGlowMat);
      cabDashPanel.position.set(-0.26, -0.20, 0.50);
      cabDashPanel.rotation.y = Math.PI;
      cabDashPanel.rotation.x = 0.34;
      const cabDashLight = new THREE.PointLight(0x52c872, 2.2, 2.8, 1.6);
      cabDashLight.position.set(-0.18, -0.04, 0.42);
      const cabWindshield = new THREE.Mesh(
        new THREE.PlaneGeometry(1.76, 0.82),
        new THREE.MeshBasicMaterial({ color: 0x9aa6aa, transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide })
      );
      cabWindshield.position.set(0, 0.18, 0.99);
      // Поперечная рама лобового стекла + боковые стойки + верхний козырёк (разнесены по Z со стеклом)
      const pillarMat = new THREE.MeshLambertMaterial({ map: TEXTURES.rustMetal, color: 0x1c2023 });
      const pillarL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.96, 0.07), pillarMat);
      pillarL.position.set(-0.90, 0.22, 0.93);
      const pillarR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.96, 0.07), pillarMat);
      pillarR.position.set(0.90, 0.22, 0.93);
      const pillarMid = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.90, 0.05), pillarMat);
      pillarMid.position.set(-0.02, 0.20, 0.93);
      const topHeader = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.12, 0.09), pillarMat);
      topHeader.position.set(0, 0.64, 0.93);
      const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.026, 6, 10), pillarMat);
      steerWheel.position.set(-0.44, -0.14, 0.44);
      steerWheel.rotation.x = 0.72;

      // Молчаливый водитель ВОДИТЕЛЬ БЕЛАЗА · ТАБ. №302 слева за рулём (без PS1-джиттера вблизи камеры)
      const drvGroup = new THREE.Group();
      drvGroup.position.set(-0.44, -0.45, -0.08);
      const drvCoat = new THREE.MeshLambertMaterial({ map: TEXTURES.parkaCloth, color: 0x5c6469 });
      const drvHat = new THREE.MeshLambertMaterial({ map: TEXTURES.hardHat, color: 0xb8863c });
      const drvTorso = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.56, 0.30), drvCoat);
      drvTorso.position.set(0, 0.30, 0);
      const drvHead = new THREE.Mesh(new THREE.SphereGeometry(0.125, 7, 5), new THREE.MeshLambertMaterial({ color: 0x6b665f }));
      drvHead.position.set(0, 0.69, 0.03);
      const drvHelmet = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.58), drvHat);
      drvHelmet.position.set(0, 0.74, 0.03);
      const drvArmL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.44), drvCoat);
      drvArmL.position.set(-0.20, 0.34, 0.25);
      const drvArmR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.44), drvCoat);
      drvArmR.position.set(0.18, 0.34, 0.25);
      drvGroup.add(drvTorso, drvHead, drvHelmet, drvArmL, drvArmR);

      cabInterior.add(
        cabFloorIn, cabRoofIn, cabBackIn, cabRightLower, cabLeftLower,
        cabDash, cabDashPanel, cabDashLight, cabWindshield,
        pillarL, pillarR, pillarMid, topHeader, steerWheel, drvGroup
      );
      g.add(cabInterior);

      return {
        group: g, wheels, beacon, beaconHalo, beaconMat, beaconHaloMat, oreHeap,
        headSpot, headSpotTarget, cab, cabFrontFrame, cabFrontWin, cabSideWin, cabInteriorLight, cabInterior
      };
    }

    // Построение единой замкнутой петли БелАЗов (centripetal, без петель, перехлёстов и клиппинга):
    // Внешняя полоса подъёма -> широкая верхняя дуга -> внутренняя полоса спуска -> плавная широкая U-дуга (R >= 16.2 м) по ровному дну
    const loopUpVec = new THREE.Vector3(0, 1, 0);
    const loopPts = [];
    const tmpP = new THREE.Vector3();
    const tmpT = new THREE.Vector3();
    const tmpR = new THREE.Vector3();

    const uStart = 0.018;
    const laneHalf = 3.2;

    // 1) Подъём по внешней полосе (+3.2 м)
    const spiralSamples = 64;
    for (let i = 0; i <= spiralSamples; i++) {
      const u = uStart + (i / spiralSamples) * (0.965 - uStart);
      haulRoadCurve.getPointAt(u, tmpP);
      haulRoadCurve.getTangentAt(u, tmpT);
      tmpT.y = 0; tmpT.normalize();
      tmpR.crossVectors(tmpT, loopUpVec).normalize();
      const px = tmpP.x + tmpR.x * laneHalf;
      const pz = tmpP.z + tmpR.z * laneHalf;
      loopPts.push(new THREE.Vector3(px, getQuarryHeight(px, pz), pz));
    }

    // 2) Широкая верхняя разворотная дуга в густом тумане на кромке (без перехлёстов)
    {
      haulRoadCurve.getPointAt(0.965, tmpP);
      haulRoadCurve.getTangentAt(0.965, tmpT);
      tmpT.y = 0; tmpT.normalize();
      tmpR.crossVectors(tmpT, loopUpVec).normalize();
      const topTurnOffsets = [
        [18.0, 10.0],
        [36.0, 4.0],
        [40.0, -12.0],
        [26.0, -24.0],
        [10.0, -16.0]
      ];
      for (const [fwdOff, latOff] of topTurnOffsets) {
        const px = tmpP.x + tmpT.x * fwdOff + tmpR.x * latOff;
        const pz = tmpP.z + tmpT.z * fwdOff + tmpR.z * latOff;
        loopPts.push(new THREE.Vector3(px, getQuarryHeight(px, pz), pz));
      }
    }

    // 3) Спуск по внутренней полосе (-3.2 м)
    for (let i = spiralSamples; i >= 0; i--) {
      const u = uStart + (i / spiralSamples) * (0.965 - uStart);
      haulRoadCurve.getPointAt(u, tmpP);
      haulRoadCurve.getTangentAt(u, tmpT);
      tmpT.y = 0; tmpT.normalize();
      tmpR.crossVectors(tmpT, loopUpVec).normalize();
      const px = tmpP.x - tmpR.x * laneHalf;
      const pz = tmpP.z - tmpR.z * laneHalf;
      loopPts.push(new THREE.Vector3(px, getQuarryHeight(px, pz), pz));
    }

    // 4) Широкая плавная U-образная разворотная дуга по ровному дну (R1 ≈ 24.8 м, R2 = 16.2 м, в стороне от ЭКГ, бытовки и стен)
    {
      const p0 = haulRoadCurve.getPointAt(uStart);
      const t0 = haulRoadCurve.getTangentAt(uStart).setY(0).normalize();
      const r0 = new THREE.Vector3().crossVectors(t0, loopUpVec).normalize();
      const pDsc = [p0.x - r0.x * laneHalf, p0.z - r0.z * laneHalf];
      const pAsc = [p0.x + r0.x * laneHalf, p0.z + r0.z * laneHalf];

      const cx = -28.0;
      const cz = 21.5;
      const R2 = 16.2;
      const vx = pDsc[0] - cx;
      const vz = pDsc[1] - cz;
      const ux = -r0.x;
      const uz = -r0.z;
      const R1 = (vx * vx + vz * vz - R2 * R2) / (2 * (R2 - (vx * ux + vz * uz)));
      const c1x = pDsc[0] + ux * R1;
      const c1z = pDsc[1] + uz * R1;

      const thExit = 1.56;
      const pExit = [cx + Math.cos(thExit) * R2, cz + Math.sin(thExit) * R2];
      const dExit = [Math.sin(thExit), -Math.cos(thExit)];

      const th1Start = Math.atan2(pDsc[1] - c1z, pDsc[0] - c1x);
      const th1End = Math.atan2(cz - c1z, cx - c1x);
      let dTh1 = th1End - th1Start;
      while (dTh1 < 0) dTh1 += TWO_PI;

      const th2Start = Math.atan2(c1z - cz, c1x - cx);
      let th2End = thExit;
      while (th2End > th2Start) th2End -= TWO_PI;

      const lowerTurnWaypoints = [];
      const n1 = Math.max(6, Math.round(Math.abs(dTh1) * R1 / 4.2));
      for (let k = 1; k <= n1; k++) {
        const a = th1Start + (k / n1) * dTh1;
        lowerTurnWaypoints.push([c1x + Math.cos(a) * R1, c1z + Math.sin(a) * R1]);
      }
      const n2 = Math.max(14, Math.round(Math.abs(th2End - th2Start) * R2 / 4.2));
      for (let k = 1; k <= n2; k++) {
        const a = th2Start + (k / n2) * (th2End - th2Start);
        lowerTurnWaypoints.push([cx + Math.cos(a) * R2, cz + Math.sin(a) * R2]);
      }
      const distOut = Math.hypot(pAsc[0] - pExit[0], pAsc[1] - pExit[1]);
      const nOut = Math.max(6, Math.round(distOut / 4.2));
      for (let k = 1; k < nOut; k++) {
        const s = k / nOut;
        const h00 = 2 * s * s * s - 3 * s * s + 1;
        const h10 = s * s * s - 2 * s * s + s;
        const h01 = -2 * s * s * s + 3 * s * s;
        const h11 = s * s * s - s * s;
        const hx = h00 * pExit[0] + h10 * dExit[0] * distOut + h01 * pAsc[0] + h11 * t0.x * distOut;
        const hz = h00 * pExit[1] + h10 * dExit[1] * distOut + h01 * pAsc[1] + h11 * t0.z * distOut;
        lowerTurnWaypoints.push([hx, hz]);
      }

      for (const [lx, lz] of lowerTurnWaypoints) {
        loopPts.push(new THREE.Vector3(lx, getQuarryHeight(lx, lz), lz));
      }
    }

    const haulLoopCurve = new THREE.CatmullRomCurve3(loopPts, true, 'centripetal', 0.5);
    levelState.haulLoopCurve = haulLoopCurve;

    // Вычисляем точные параметры stopU (10-секундная остановка на ровной нижней площадке) и summitU (верхняя высадка)
    let stopU = 0.96;
    let bestStopDist = Infinity;
    let summitU = 0.44;
    let bestSummitScore = Infinity;
    const stopAnchor = new THREE.Vector3(-14.0, 0, 38.2);
    for (let i = 0; i < 800; i++) {
      const u = i / 800;
      haulLoopCurve.getPointAt(u, tmpP);
      if (tmpP.y < 5.0 && (u > 0.88 || u < 0.04)) {
        const d = Math.hypot(tmpP.x - stopAnchor.x, tmpP.z - stopAnchor.z);
        if (d < bestStopDist) {
          bestStopDist = d;
          stopU = u;
        }
      }
      // Верхняя точка на подъёмной ветке (u < 0.48) на высоте ~209..214 м
      if (u > 0.35 && u < 0.48) {
        const diff = Math.abs(tmpP.y - 211.0);
        if (diff < bestSummitScore) {
          bestSummitScore = diff;
          summitU = u;
        }
      }
    }

    const haulTrucks = [];
    const truckConfigs = [
      { u: (stopU - 0.015 + 1) % 1, speedU: 0.00235, phase: 0.0 },
      { u: 0.24, speedU: 0.0025, phase: 2.1 },
      { u: 0.62, speedU: 0.0024, phase: 4.3 }
    ];

    const tmpPt = new THREE.Vector3();
    const tmpNextPt = new THREE.Vector3();
    const tmpLookTarget = new THREE.Vector3();
    const tmpSeatWorld = new THREE.Vector3();
    const tmpSeatLocal = new THREE.Vector3(-0.98, 4.62, 3.24); // пассажирское место справа в кабине с чистым обзором через лобовое стекло

    // Состояние поездки пассажиром в кабине БелАЗа
    const cabRideState = {
      active: false,
      truck: null,
      elapsed: 0,
      dialogueStarted: false,
      arriving: false,
      arrivePause: 0
    };
    levelState.cabRide = cabRideState;

    const DRIVER_DIALOGUE_NODES = {
      start: {
        text: 'Держись за поручень. На верхних витках качает, а резина лысая.',
        choices: [
          { label: 'Куда пропали все с горизонта -280?', next: 'nobody' },
          { label: 'Почему вы на площадке у ЭКГ пустые стоите ровно десять секунд?', next: 'timer' }
        ]
      },
      nobody: {
        text: 'Смену сдали — и ушли. Или не было там никого. Я по зеркалам не смотрю, мне на кромке разгружаться нечем.',
        choices: [
          { label: 'А думпкары наверху кого ждут?', next: 'trains' },
          { label: 'Ладно. Довези до кромки.', next: 'end' }
        ]
      },
      timer: {
        text: 'Так диспетчерская дала: десять секунд под погрузку, потом наверх. Машинист стрелу не крутит, ну и я не жду. Главное — круг не рвать.',
        choices: [
          { label: 'А думпкары наверху тоже по кругу ходят?', next: 'trains' },
          { label: 'Можешь не разговаривать. Просто едем.', next: 'end' }
        ]
      },
      trains: {
        text: 'Думпкары по кромке без остановки катаются, никого не ждут. Высажу у смотровой — дальше сам до цеха №1 дойдёшь.',
        choices: []
      },
      end: {
        text: 'Скоро наверху. Смотри прямо — там уже кромка.',
        choices: []
      }
    };

    function startCabRideOnTruck(tr) {
      if (cabRideState.active || !callbacks.enterCabRide) return;
      cabRideState.active = true;
      cabRideState.truck = tr;
      cabRideState.elapsed = 0;
      cabRideState.dialogueStarted = false;
      cabRideState.arriving = false;
      cabRideState.arrivePause = 0;

      // Отпускаем паузу стоянки и переводим БелАЗ в плавный подъём (~35 сек до кромки)
      tr.idleTimer = 0;
      tr.stoppedThisLap = true;
      tr.cab.visible = false;
      tr.cabFrontFrame.visible = false;
      tr.cabFrontWin.visible = false;
      tr.cabSideWin.visible = false;
      if (tr.beacon) tr.beacon.visible = false;
      if (tr.beaconHalo) tr.beaconHalo.visible = false;
      if (tr.cabInteriorLight) tr.cabInteriorLight.visible = false;
      tr.cabInterior.visible = true;
      tr.obb.enabled = false;
      tr.boardEntry.disabled = true;

      AUDIO.doorCreak(false);
      setObjective('ПОДЪЁМ НА ПОВЕРХНОСТЬ В КАБИНЕ БЕЛАЗА', 4.5);

      callbacks.enterCabRide((outPos) => {
        tmpSeatWorld.copy(tmpSeatLocal);
        tr.group.localToWorld(tmpSeatWorld);
        outPos.copy(tmpSeatWorld);
        return {
          baseYaw: tr.yaw + Math.PI,
          pitch: tr.pitch || 0,
          roll: tr.roll || 0,
          moving: !cabRideState.arriving
        };
      });
    }

    function finishCabRide() {
      if (!cabRideState.active || !cabRideState.truck) return;
      const tr = cabRideState.truck;
      cabRideState.active = false;
      cabRideState.truck = null;

      tr.cab.visible = true;
      tr.cabFrontFrame.visible = true;
      tr.cabFrontWin.visible = true;
      tr.cabSideWin.visible = true;
      if (tr.beacon) tr.beacon.visible = true;
      if (tr.beaconHalo) tr.beaconHalo.visible = true;
      if (tr.cabInteriorLight) tr.cabInteriorLight.visible = true;
      tr.cabInterior.visible = false;
      tr.obb.enabled = true;

      // Высаживаем игрока справа от кабины на ровную кромку дороги
      const sideX = Math.cos(tr.yaw) * 4.4;
      const sideZ = -Math.sin(tr.yaw) * 4.4;
      const dropX = tr.group.position.x + sideX;
      const dropZ = tr.group.position.z + sideZ;
      const dropY = getQuarryHeight(dropX, dropZ) + 0.05;

      AUDIO.doorCreak(true);
      if (callbacks.exitCabRide) {
        callbacks.exitCabRide(new THREE.Vector3(dropX, dropY, dropZ), tr.yaw + Math.PI);
      }
      interaction.dialogue.showThought('Наверху. У рельсов виднеется указатель на дробильную фабрику.', 4.8);
      setObjective('ВЫЙТИ К УКАЗАТЕЛЮ ДРОБИЛЬНОЙ ФАБРИКИ', 5.0);
    }

    const truckEuler = new THREE.Euler(0, 0, 0, 'YXZ');
    function syncTruckTransform(tr, stepDist = 0) {
      haulLoopCurve.getPointAt(tr.u, tmpPt);
      const uAhead = (tr.u + 0.0028) % 1.0;
      haulLoopCurve.getPointAt(uAhead, tmpNextPt);

      const px = tmpPt.x;
      const pz = tmpPt.z;
      const dx = tmpNextPt.x - px;
      const dz = tmpNextPt.z - pz;
      const distXZ = Math.hypot(dx, dz) || 1;
      const fx = dx / distXZ;
      const fz = dz / distXZ;
      // Вектор «вправо» в локальной системе БелАЗа (+Z вперёд, -X справа при взгляде по +Z -> right = (-fz, fx))
      const rx = -fz;
      const rz = fx;

      // Принудительный расчёт высоты колёс по рельефу дороги (передняя/задняя оси и левый/правый борт)
      const hCenter = getQuarryHeight(px, pz);
      const hFront = getQuarryHeight(px + fx * 2.85, pz + fz * 2.85);
      const hRear = getQuarryHeight(px - fx * 2.25, pz - fz * 2.25);
      const hRight = getQuarryHeight(px + rx * 2.25, pz + rz * 2.25);
      const hLeft = getQuarryHeight(px - rx * 2.25, pz - rz * 2.25);

      const groundY = Math.max(hCenter, (hFront + hRear + hLeft + hRight) * 0.25);
      const yaw = Math.atan2(fx, fz);
      const rawPitch = Math.atan2(hFront - hRear, 5.10);
      const rawRoll = Math.atan2(hLeft - hRight, 4.50);
      const pitch = THREE.MathUtils.clamp(rawPitch, -0.34, 0.34);
      const roll = THREE.MathUtils.clamp(rawRoll, -0.18, 0.18);

      tr.group.position.set(px, groundY - 0.04, pz);
      truckEuler.set(-pitch, yaw, roll, 'YXZ');
      tr.group.quaternion.setFromEuler(truckEuler);
      tr.group.updateMatrixWorld(true);

      tr.yaw = yaw;
      tr.pitch = pitch;
      tr.roll = roll;

      // Твёрдый ориентированный OBB-коллайдер БелАЗа
      tr.obb.cx = px;
      tr.obb.cy = groundY + 2.65;
      tr.obb.cz = pz;
      tr.obb.yaw = tr.yaw;

      if (stepDist > 0) {
        tr.wheelRot += stepDist / 1.45;
        for (const w of tr.wheels) {
          w.rotation.x = tr.wheelRot;
        }
      }
    }

    for (const cfg of truckConfigs) {
      const built = buildBelazTruck();
      scene.add(built.group);
      const obb = world.addOBB(0, -100, 0, 2.95, 2.75, 4.85, 0, 'metal');

      // Хитбокс посадки в кабину БелАЗа (активен на нижней площадке после roadUnlocked = true)
      const boardHit = new THREE.Mesh(
        new THREE.BoxGeometry(3.2, 4.4, 3.6),
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
      );
      boardHit.position.set(-2.35, 2.6, 2.95);
      built.group.add(boardHit);

      const tr = {
        ...built,
        obb,
        boardHit,
        boardEntry: null,
        u: cfg.u,
        speedU: cfg.speedU,
        phase: cfg.phase,
        wheelRot: 0,
        yaw: 0,
        pitch: 0,
        brakeFactor: 1.0,
        isBraking: false,
        hornCooldown: 0,
        idleTimer: 0,
        stoppedThisLap: false
      };

      tr.boardEntry = interaction.register({
        type: 'trigger',
        label: 'ПОДНЯТЬСЯ В КАБИНУ БЕЛАЗА',
        mesh: built.group,
        hitMeshes: [boardHit],
        silentTrigger: true,
        disabled: true,
        onTrigger: () => startCabRideOnTruck(tr)
      });

      // Кузов пустой (едва припорошен на дне) — совпадает с рассказом машиниста ЭКГ
      tr.oreHeap.scale.set(0.85, 0.28, 0.85);
      tr.oreHeap.position.y = 0.52;

      syncTruckTransform(tr, 0);
      haulTrucks.push(tr);
    }
    levelState.haulTrucks = haulTrucks;
    levelState.startCabRide = () => {
      const candidate = haulTrucks.find((t) => t.group.position.y < 14) || haulTrucks[0];
      if (candidate) {
        candidate.u = stopU;
        syncTruckTransform(candidate, 0);
        startCabRideOnTruck(candidate);
      }
    };

    levelUpdaters.push((dt, playerPos) => {
      let nearestTruckPos = null;
      let nearestTruckDist = Infinity;
      let nearestTruckDriving = false;

      for (const tr of haulTrucks) {
        const isRideTruck = cabRideState.active && cabRideState.truck === tr;

        // Проверка: вышел ли игрок прямо перед бампером БелАЗа (не для кабины, в которой сидим)
        let playerInFront = false;
        let playerDist = 999;
        if (playerPos && !isRideTruck) {
          const dx = playerPos.x - tr.group.position.x;
          const dy = playerPos.y - tr.group.position.y;
          const dz = playerPos.z - tr.group.position.z;
          const cos = Math.cos(tr.yaw);
          const sin = Math.sin(tr.yaw);
          const lx = dx * cos - dz * sin;
          const lz = dx * sin + dz * cos;
          if (lz > 4.2 && lz < 15.5 && Math.abs(lx) < 3.6 && Math.abs(dy) < 4.5) {
            playerInFront = true;
            playerDist = Math.hypot(dx, dy, dz);
          }
        }

        const prevX = tr.group.position.x;
        const prevZ = tr.group.position.z;

        if (isRideTruck) {
          cabRideState.elapsed += dt;
          if (!cabRideState.dialogueStarted && cabRideState.elapsed >= 4.5) {
            cabRideState.dialogueStarted = true;
            interaction.dialogue.startDialogue('ВОДИТЕЛЬ БЕЛАЗА · ТАБ. №302', DRIVER_DIALOGUE_NODES, null);
          }

          // Считаем расстояние по u до вершины summitU (подъём занимает ~35 секунд)
          let remU = summitU - tr.u;
          if (remU < -0.5) remU += 1.0;

          if (!cabRideState.arriving) {
            const climbSpeedU = 0.0138; // ~0.48 / 35 сек ≈ 0.0138 u/сек
            const slowDown = remU < 0.03 ? Math.max(0.18, remU / 0.03) : 1.0;
            tr.u = (tr.u + climbSpeedU * slowDown * dt) % 1.0;
            if (remU <= 0.005) {
              cabRideState.arriving = true;
              cabRideState.arrivePause = 1.6;
            }
          } else {
            cabRideState.arrivePause -= dt;
            if (cabRideState.arrivePause <= 0 && !interaction.dialogue.isOpen()) {
              finishCabRide();
            }
          }
        } else {
          // 10-секундная остановка на нижней площадке у ЭКГ
          let distToStop = Math.abs(tr.u - stopU);
          if (distToStop > 0.5) distToStop = 1.0 - distToStop;

          if (distToStop > 0.06) {
            tr.stoppedThisLap = false;
          }

          if (!tr.stoppedThisLap && distToStop < 0.005) {
            tr.stoppedThisLap = true;
            tr.idleTimer = 10.0;
          }

          const isIdlingAtPad = tr.idleTimer > 0;
          if (isIdlingAtPad) {
            tr.idleTimer = Math.max(0, tr.idleTimer - dt);
          }

          const approachSlow = (!tr.stoppedThisLap && distToStop < 0.025)
            ? Math.max(0.24, distToStop / 0.025)
            : 1.0;

          if (playerInFront || isIdlingAtPad) {
            tr.isBraking = true;
            tr.brakeFactor = THREE.MathUtils.lerp(tr.brakeFactor, 0.0, Math.min(1, dt * 6.5));
            if (tr.brakeFactor < 0.02) tr.brakeFactor = 0.0;
            if (playerInFront && !isIdlingAtPad) {
              tr.hornCooldown -= dt;
              if (tr.hornCooldown <= 0) {
                AUDIO.truckHorn(playerDist);
                tr.hornCooldown = 2.15;
              }
            }
          } else {
            tr.isBraking = false;
            tr.brakeFactor = THREE.MathUtils.lerp(tr.brakeFactor, approachSlow, Math.min(1, dt * 2.2));
            tr.hornCooldown = Math.max(0, tr.hornCooldown - dt);
          }

          tr.u = (tr.u + tr.speedU * tr.brakeFactor * dt) % 1.0;

          // Включаем интерактив посадки в кабину, когда дорога открыта и БелАЗ на нижней петле у ЭКГ
          const onLowerPad = tr.group.position.y < 8.0 && (isIdlingAtPad || distToStop < 0.045);
          tr.boardEntry.disabled = !(levelState.roadUnlocked && !cabRideState.active && onLowerPad);
        }

        syncTruckTransform(tr, 0);
        const stepDist = Math.min(2.2, Math.hypot(tr.group.position.x - prevX, tr.group.position.z - prevZ));
        if (stepDist > 0.001) {
          tr.wheelRot += stepDist / 1.45;
          for (const w of tr.wheels) {
            w.rotation.x = tr.wheelRot;
          }
        }

        // Мигающий оранжевый маячок на крыше
        tr.phase += dt * 7.2;
        const blink = Math.sin(tr.phase) > 0.15;
        tr.beaconMat.color.setHex(blink ? 0xff9a28 : 0x5c3614);
        tr.beaconHaloMat.opacity = blink ? 0.55 : 0.06;

        if (playerPos) {
          const d = playerPos.distanceTo(tr.group.position);
          if (d < nearestTruckDist) {
            nearestTruckDist = d;
            nearestTruckPos = tr.group.position;
            nearestTruckDriving = stepDist > 0.015;
          }
        }
      }

      // Ровный приглушённый гул дизеля ближайшего БелАЗа или внутри кабины
      if (cabRideState.active && cabRideState.truck) {
        AUDIO.updateTruckDiesel(dt, playerPos, cabRideState.truck.group.position, !cabRideState.arriving, true);
      } else {
        AUDIO.updateTruckDiesel(dt, playerPos, nearestTruckPos, nearestTruckDriving, false);
      }
    });
  }

  // 8.3 Поезд с думпкарами по самой верхней кромке карьера + непрерывный ЖД-путь (эстакада, опоры, шпалы, рельсы)
  {
    const rimPoints = [];
    const rimSegs = 96;
    const RAIL_HEIGHT_ABOVE_GROUND = 1.35; // Верхняя кромка рельсов (под ней шпалы и бетонная эстакада на опорах)
    for (let i = 0; i < rimSegs; i++) {
      const a = (i / rimSegs) * TWO_PI;
      const r = getFloorEdgeRadius(a) + 229.0;
      const rx = Math.cos(a) * r;
      const rz = Math.sin(a) * r;
      const ry = getQuarryHeight(rx, rz) + RAIL_HEIGHT_ABOVE_GROUND;
      rimPoints.push(new THREE.Vector3(rx, ry, rz));
    }
    const trainCurve = new THREE.CatmullRomCurve3(rimPoints, true, 'centripetal', 0.5);
    const trainCurveLen = trainCurve.getLength();

    // Построение непрерывного железнодорожного пути под точной траекторией trainCurve
    {
      const trackSamples = 180;
      const trackUp = new THREE.Vector3(0, 1, 0);
      const tP = new THREE.Vector3();
      const tTan = new THREE.Vector3();
      const tRight = new THREE.Vector3();

      const deckHalfW = 2.65;
      const deckTopOff = -0.34;
      const deckBotOff = -1.35;
      const deckVerts = [];
      const deckIndices = [];

      const railGaugeHalf = 1.18;
      const railLPoints = [];
      const railRPoints = [];

      for (let i = 0; i < trackSamples; i++) {
        const u = i / trackSamples;
        trainCurve.getPointAt(u, tP);
        trainCurve.getTangentAt(u, tTan);
        tTan.y = 0;
        tTan.normalize();
        tRight.crossVectors(tTan, trackUp).normalize();

        // 4 вершины поперечного сечения бетонной/насыпной эстакады (L-top, R-top, R-bot, L-bot)
        const lx = tP.x - tRight.x * deckHalfW;
        const lz = tP.z - tRight.z * deckHalfW;
        const rx = tP.x + tRight.x * deckHalfW;
        const rz = tP.z + tRight.z * deckHalfW;
        const yTop = tP.y + deckTopOff;
        const yBot = tP.y + deckBotOff;

        deckVerts.push(
          lx, yTop, lz,
          rx, yTop, rz,
          rx, yBot, rz,
          lx, yBot, lz
        );

        const next = (i + 1) % trackSamples;
        const a = i * 4;
        const b = next * 4;
        // Верхняя плита, правый и левый борта эстакады
        deckIndices.push(
          a + 0, b + 0, b + 1, a + 0, b + 1, a + 1,
          a + 1, b + 1, b + 2, a + 1, b + 2, a + 2,
          a + 3, b + 3, b + 0, a + 3, b + 0, a + 0
        );

        // Центры двух тёмных стальных рельсов (радиус 0.11 м -> верх строго на tP.y)
        railLPoints.push(new THREE.Vector3(tP.x - tRight.x * railGaugeHalf, tP.y - 0.11, tP.z - tRight.z * railGaugeHalf));
        railRPoints.push(new THREE.Vector3(tP.x + tRight.x * railGaugeHalf, tP.y - 0.11, tP.z + tRight.z * railGaugeHalf));
      }

      const deckGeo = new THREE.BufferGeometry();
      deckGeo.setAttribute('position', new THREE.Float32BufferAttribute(deckVerts, 3));
      deckGeo.setIndex(deckIndices);
      deckGeo.computeVertexNormals();
      const deckMat = makeMat(TEXTURES.concrete, 4, 1, 0x676d70);
      const deckMesh = new THREE.Mesh(deckGeo, deckMat);
      deckMesh.receiveShadow = true;
      scene.add(deckMesh);

      // Бетонные опоры эстакады, уходящие глубоко вниз в склон карьера (через каждые ~24 м)
      const pierCount = Math.max(40, Math.round(trainCurveLen / 24.0));
      const pierGeo = new THREE.BoxGeometry(2.8, 30.0, 2.1);
      const pierMat = makeMat(TEXTURES.concrete, 1, 3, 0x5c6265);
      const pierInst = new THREE.InstancedMesh(pierGeo, pierMat, pierCount);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < pierCount; i++) {
        const u = i / pierCount;
        trainCurve.getPointAt(u, tP);
        trainCurve.getTangentAt(u, tTan);
        dummy.position.set(tP.x, tP.y + deckBotOff - 14.5, tP.z);
        dummy.rotation.set(0, Math.atan2(tTan.x, tTan.z), 0);
        dummy.updateMatrix();
        pierInst.setMatrixAt(i, dummy.matrix);
      }
      pierInst.instanceMatrix.needsUpdate = true;
      scene.add(pierInst);

      // Деревянные шпалы вдоль всей кривой (через каждые ~2.4 м)
      const sleeperCount = Math.max(320, Math.round(trainCurveLen / 2.4));
      const sleeperGeo = new THREE.BoxGeometry(3.45, 0.16, 0.30);
      const sleeperMat = makeMat(localTex.wood, 1, 1, 0x4b3f35);
      const sleeperInst = new THREE.InstancedMesh(sleeperGeo, sleeperMat, sleeperCount);
      for (let i = 0; i < sleeperCount; i++) {
        const u = i / sleeperCount;
        trainCurve.getPointAt(u, tP);
        trainCurve.getTangentAt(u, tTan);
        dummy.position.set(tP.x, tP.y - 0.25, tP.z);
        dummy.rotation.set(0, Math.atan2(tTan.x, tTan.z), 0);
        dummy.updateMatrix();
        sleeperInst.setMatrixAt(i, dummy.matrix);
      }
      sleeperInst.instanceMatrix.needsUpdate = true;
      scene.add(sleeperInst);

      // Две непрерывные тёмные стальные рельсы (верхняя грань строго на tP.y)
      const railMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x252a2e }));
      const railCurveL = new THREE.CatmullRomCurve3(railLPoints, true, 'centripetal', 0.5);
      const railCurveR = new THREE.CatmullRomCurve3(railRPoints, true, 'centripetal', 0.5);
      const railMeshL = new THREE.Mesh(new THREE.TubeGeometry(railCurveL, 220, 0.11, 5, true), railMat);
      const railMeshR = new THREE.Mesh(new THREE.TubeGeometry(railCurveR, 220, 0.11, 5, true), railMat);
      scene.add(railMeshL, railMeshR);
    }

    const trainDarkMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x1e2226 }));
    const trainBodyMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x2c3035 }));
    const trainWheelMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x14171a }));
    const trainWinMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xd8a85c }));

    const wheelPairGeo = new THREE.CylinderGeometry(0.54, 0.54, 0.28, 8);
    wheelPairGeo.rotateZ(Math.PI / 2);
    const axleGeo = new THREE.CylinderGeometry(0.11, 0.11, 2.42, 6);
    axleGeo.rotateZ(Math.PI / 2);

    function addTrainBogies(carGroup, zOffsets) {
      for (const wz of zOffsets) {
        const axle = new THREE.Mesh(axleGeo, trainWheelMat);
        axle.position.set(0, 0.54, wz);
        const wL = new THREE.Mesh(wheelPairGeo, trainWheelMat);
        wL.position.set(-1.18, 0.54, wz);
        const wR = new THREE.Mesh(wheelPairGeo, trainWheelMat);
        wR.position.set(1.18, 0.54, wz);
        carGroup.add(axle, wL, wR);
      }
    }

    const trainCars = [];
    const totalCars = 14; // 1 тяговый локомотив + 13 думпкаров
    const carSpacingU = 14.5 / trainCurveLen;

    for (let i = 0; i < totalCars; i++) {
      const car = new THREE.Group();
      if (i === 0) {
        // Тяговый промышленный локомотив (колёсные пары стоят строго на y = 0 -> верхняя грань рельсов)
        addTrainBogies(car, [-4.8, -3.1, 3.1, 4.8]);
        const locoHull = new THREE.Mesh(new THREE.BoxGeometry(4.2, 4.6, 13.5), trainDarkMat);
        locoHull.position.y = 3.2;
        const locoCab = new THREE.Mesh(new THREE.BoxGeometry(4.4, 2.0, 5.5), trainBodyMat);
        locoCab.position.set(0, 6.2, 1.5);
        const locoWin = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.1), trainWinMat);
        locoWin.position.set(0, 6.2, 4.3);
        const locoLight = new THREE.Mesh(new THREE.SphereGeometry(0.55, 6, 5), trainWinMat);
        locoLight.position.set(0, 3.8, 6.85);
        car.add(locoHull, locoCab, locoWin, locoLight);
      } else {
        // Думпкар с тележками, трапециевидным кузовом и шапкой руды
        addTrainBogies(car, [-4.3, -2.7, 2.7, 4.3]);
        const frame = new THREE.Mesh(new THREE.BoxGeometry(3.8, 1.1, 12.2), trainDarkMat);
        frame.position.y = 1.45;
        const body = new THREE.Mesh(new THREE.BoxGeometry(4.2, 2.8, 11.4), trainBodyMat);
        body.position.y = 3.35;
        const load = new THREE.Mesh(new THREE.CylinderGeometry(1.3, 2.3, 10.6, 5), trainDarkMat);
        load.rotation.x = Math.PI / 2;
        load.position.y = 4.95;
        car.add(frame, body, load);
      }
      scene.add(car);
      trainCars.push({ mesh: car, offsetU: -i * carSpacingU });
    }

    let trainHeadU = 0.18;
    const tPt = new THREE.Vector3();
    const tAhead = new THREE.Vector3();
    levelUpdaters.push((dt, playerPos) => {
      trainHeadU = (trainHeadU + dt * 0.0055) % 1.0;
      let nearestCarPos = null;
      let nearestCarDist = Infinity;
      for (const c of trainCars) {
        const u = (trainHeadU + c.offsetU + 1.0) % 1.0;
        const uNext = (u + 0.004) % 1.0;
        trainCurve.getPointAt(u, tPt);
        trainCurve.getPointAt(uNext, tAhead);
        c.mesh.position.copy(tPt);
        c.mesh.lookAt(tAhead);
        if (playerPos) {
          const d = playerPos.distanceTo(tPt);
          if (d < nearestCarDist) {
            nearestCarDist = d;
            nearestCarPos = c.mesh.position;
          }
        }
      }
      AUDIO.updateRimTrainAudio(dt, playerPos, nearestCarPos);
    });

    levelState.rimTrain = { curve: trainCurve, cars: trainCars };
  }

  // 8.4 Насосная установка у озерца-зумпфа (levelState.sumpWater) с трубой в воду и щитком
  {
    const pumpX = -5.8;
    const pumpZ = 5.2;
    const pumpY = getQuarryHeight(pumpX, pumpZ);
    const pumpGroup = new THREE.Group();
    pumpGroup.position.set(pumpX, pumpY, pumpZ);
    scene.add(pumpGroup);

    const pumpBlueMat = makeMat(localTex.machineryBlue, 1, 1);
    const pumpMetalMat = makeMat(TEXTURES.rustMetal, 1, 2, 0x4f5458);
    const pipeMat = makeMat(TEXTURES.rustMetal, 1, 4, 0x3b4043);

    // Бетонное основание насоса, утопленное на 1.2 м в берег ямы
    const pad = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.55, 1.9), makeMat(TEXTURES.concrete, 1, 1));
    pad.position.set(0, -0.42, 0);
    pad.castShadow = true;
    pad.receiveShadow = true;
    pumpGroup.add(pad);

    // Электродвигатель с ребрами и центробежная улитка насоса
    const motorGroup = new THREE.Group();
    motorGroup.position.set(0, 0.72, 0);
    pumpGroup.add(motorGroup);

    const motor = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 1.15, 9), pumpBlueMat);
    motor.rotation.z = Math.PI / 2;
    motor.position.set(-0.38, 0, 0);
    motor.castShadow = true;
    const volute = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.54, 0.44, 10), pumpMetalMat);
    volute.rotation.x = Math.PI / 2;
    volute.position.set(0.55, 0.04, 0);
    volute.castShadow = true;
    motorGroup.add(motor, volute);

    // Толстая всасывающая труба, спускающаяся по склону прямо в воду зумпфа (y < -1.8 м)
    const pipePoints = [
      new THREE.Vector3(0.75, 0.76, 0.0),
      new THREE.Vector3(2.2, 0.60, 0.25),
      new THREE.Vector3(4.6, -0.55, 0.55),
      new THREE.Vector3(7.4, -2.55, 0.85)
    ];
    const suctionCurve = new THREE.CatmullRomCurve3(pipePoints);
    const suctionPipe = new THREE.Mesh(new THREE.TubeGeometry(suctionCurve, 14, 0.19, 7, false), pipeMat);
    suctionPipe.castShadow = true;
    pumpGroup.add(suctionPipe);

    // Отводящий напорный шланг вверх по склону
    const outCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.55, 1.25, 0),
      new THREE.Vector3(0.55, 1.85, -1.2),
      new THREE.Vector3(-0.85, 0.35, -3.8),
      new THREE.Vector3(-3.2, 0.15, -6.5)
    ]);
    const outPipe = new THREE.Mesh(new THREE.TubeGeometry(outCurve, 12, 0.15, 6, false), pipeMat);
    pumpGroup.add(outPipe);

    // Заклинивший ручной вентиль (маховик) на всасывающей трубе
    const valveBase = new THREE.Group();
    valveBase.position.set(1.18, 0.94, 0.08);
    pumpGroup.add(valveBase);

    const valveStem = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.28, 7), pumpMetalMat);
    valveStem.position.y = 0.06;
    const valveWheelPivot = new THREE.Group();
    valveWheelPivot.position.y = 0.20;
    const valveMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x9e3b2e);
    const valveRim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.032, 6, 10), valveMat);
    valveRim.rotation.x = Math.PI / 2;
    const valveSpoke1 = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.032, 0.038), valveMat);
    const valveSpoke2 = new THREE.Mesh(new THREE.BoxGeometry(0.038, 0.032, 0.46), valveMat);
    const valveHub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.06, 7), pumpMetalMat);
    valveWheelPivot.add(valveRim, valveSpoke1, valveSpoke2, valveHub);
    valveBase.add(valveStem, valveWheelPivot);

    world.addBoxFromCenter(pumpX, pumpY + 0.55, pumpZ, 2.65, 1.8, 1.95, 'metal');

    // Электрический щиток с рубильником рядом с насосом
    const boxX = pumpX - 2.05;
    const boxZ = pumpZ - 0.65;
    const boxY = getQuarryHeight(boxX, boxZ);
    const panelGroup = new THREE.Group();
    panelGroup.position.set(boxX, boxY, boxZ);
    panelGroup.rotation.y = 0.55;
    scene.add(panelGroup);

    const standL = new THREE.Mesh(new THREE.BoxGeometry(0.10, 2.35, 0.10), pumpMetalMat);
    standL.position.set(-0.34, 0.0, 0);
    const standR = new THREE.Mesh(new THREE.BoxGeometry(0.10, 2.35, 0.10), pumpMetalMat);
    standR.position.set(0.34, 0.0, 0);
    const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.92, 1.05, 0.42), makeMat(TEXTURES.rustMetal, 1, 1, 0x677072));
    cabinet.position.set(0, 1.38, 0);
    cabinet.castShadow = true;
    const pumpLampMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x6b2820 }));
    const pumpLamp = new THREE.Mesh(new THREE.SphereGeometry(0.06, 6, 5), pumpLampMat);
    pumpLamp.position.set(0.28, 1.72, 0.22);

    // Сигнальный фонарь над щитком (зелёный при работе / мигающий красный при выбивании автомата)
    const topBeaconStem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.24, 6), pumpMetalMat);
    topBeaconStem.position.set(0, 2.02, 0);
    const topBeaconMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x6b2820 }));
    const topBeaconBulb = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.11, 0.18, 8), topBeaconMat);
    topBeaconBulb.position.set(0, 2.20, 0);
    const topBeaconLight = new THREE.PointLight(0xe03224, 0.0, 6.5, 1.8);
    topBeaconLight.position.set(0, 2.26, 0.14);

    const boltSign = new THREE.Mesh(
      new THREE.PlaneGeometry(0.58, 0.30),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: TEXTURES.makeSignTexture(['ВОДООТЛИВ', '380В'], '#2a2b28', '#d49a3a') }))
    );
    boltSign.position.set(-0.08, 1.54, 0.215);

    // Физический рубильник на лицевой стороне щитка
    const breakerPivot = new THREE.Group();
    breakerPivot.position.set(0.24, 1.28, 0.21);
    const breakerArm = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.24, 0.045), pumpMetalMat);
    breakerArm.position.set(0, 0.10, 0.08);
    const breakerGrip = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.12, 6), makeMat(TEXTURES.hazard, 1, 1));
    breakerGrip.rotation.z = Math.PI / 2;
    breakerGrip.position.set(0, 0.21, 0.10);
    breakerPivot.add(breakerArm, breakerGrip);
    breakerPivot.rotation.x = 0.65;

    panelGroup.add(standL, standR, cabinet, pumpLamp, topBeaconStem, topBeaconBulb, topBeaconLight, boltSign, breakerPivot);

    world.addBoxFromCenter(boxX, boxY + 0.95, boxZ, 1.0, 2.1, 0.7, 'metal');

    // Кабельный барабан на сыром дне ямы (становится доступен, пока уровень воды <= -2.1 м)
    const drumX = sumpX - 1.4;
    const drumZ = sumpZ - 0.3;
    const drumGroundY = getQuarryHeight(drumX, drumZ);
    const drumGroup = new THREE.Group();
    drumGroup.position.set(drumX, drumGroundY + 0.33, drumZ);
    drumGroup.rotation.y = 0.65;
    const drumWoodMat = makeMat(localTex.wood, 1, 1, 0x8b7e6d);
    const drumCableMat = makeMat(TEXTURES.rustMetal, 3, 2, 0x26292b);
    const flangeL = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.045, 10), drumWoodMat);
    flangeL.rotation.z = Math.PI / 2;
    flangeL.position.x = -0.18;
    const flangeR = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.045, 10), drumWoodMat);
    flangeR.rotation.z = Math.PI / 2;
    flangeR.position.x = 0.18;
    const cableCore = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.32, 10), drumCableMat);
    cableCore.rotation.z = Math.PI / 2;
    const cableBand = new THREE.Mesh(new THREE.CylinderGeometry(0.248, 0.248, 0.07, 10), makeMat(TEXTURES.hazard, 2, 1));
    cableBand.rotation.z = Math.PI / 2;
    const drumAxle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.44, 7), pumpMetalMat);
    drumAxle.rotation.z = Math.PI / 2;
    drumGroup.add(flangeL, flangeR, cableCore, cableBand, drumAxle);
    scene.add(drumGroup);

    const cableDrumEntry = interaction.register({
      type: 'pickup',
      label: 'КАБЕЛЬНЫЙ БАРАБАН (6 КГ)',
      mesh: drumGroup,
      hitMeshes: [flangeL, flangeR, cableCore, cableBand],
      mass: 6.0,
      radius: 0.30,
      canStore: false,
      disabled: true,
      onPickup: () => {
        if (!levelState.shiftState.drumPickedUp) {
          levelState.shiftState.drumPickedUp = true;
          levelState.shiftState.stage = 3;
          setObjective('ПОДГОТОВИТЬ БЛОК №4 ПО РЕГЛАМЕНТУ');
          interaction.dialogue.showThought('Кабельный барабан у меня. Пора подниматься на террасу к шести скважинам.');
        }
      }
    });

    // Интерактив предупреждения при попытке работать в затопленном зумпфе (waterY > -2.1 м)
    const drumFloodProxy = new THREE.Mesh(
      new THREE.CylinderGeometry(0.45, 0.45, 0.72, 8),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
    );
    drumFloodProxy.position.set(drumX, drumGroundY + 0.36, drumZ);
    scene.add(drumFloodProxy);

    const sumpFloodWarnEntry = interaction.register({
      type: 'inspect',
      label: 'ЗАТОПЛЕННЫЙ ЗУМПФ',
      mesh: levelState.sumpWater,
      hitMeshes: [levelState.sumpWater, drumFloodProxy],
      disabled: false,
      inspectText: 'Зумпф снова заливает. Если вода дойдёт до кабеля, придётся перезапускать насос'
    });

    const WATER_MIN_Y = SUMP_WATER_MIN_Y;
    const WATER_MAX_Y = SUMP_WATER_MAX_Y;
    const WATER_FLOOD_THRESHOLD = SUMP_CRITICAL_Y;
    const WATER_SPAN = WATER_MAX_Y - WATER_MIN_Y; // 1.90 м
    const INFLOW_RATE = WATER_SPAN / 90.0; // подъем со дна до максимума за ~90 сек
    const DRAIN_RATE = WATER_SPAN / 32.0;  // полная откачка за 32 сек

    const sumpPumpState = {
      running: false,
      tripped: false,
      pausedForFinale: false,
      valveOpen: false,
      valveAngle: 0,
      targetValveAngle: 0,
      breakerAngle: 0.65,
      draining: false,
      drained: false,
      waterY: levelState.sumpWater ? levelState.sumpWater.position.y : -1.70,
      waterMinY: WATER_MIN_Y,
      waterMaxY: WATER_MAX_Y,
      floodThresholdY: WATER_FLOOD_THRESHOLD,
      tripTimer: 0,
      tripBlinkPhase: 0,
      wasDryOnce: false,
      floodWarnedThisCycle: false,
      group: pumpGroup,
      panelGroup,
      cableDrum: cableDrumEntry,
      floodWarnEntry: sumpFloodWarnEntry,
      forceTrip: null
    };
    levelState.pauseSumpForFinale = () => {
      sumpPumpState.pausedForFinale = true;
      sumpPumpState.tripped = false;
      sumpPumpState.running = true;
      sumpPumpState.valveOpen = true;
      sumpPumpState.waterY = Math.min(sumpPumpState.waterY, WATER_MIN_Y + 0.05);
      sumpPumpState.drained = true;
      levelState.shiftState.sumpDrained = true;
    };
    const pumpPosVec = new THREE.Vector3(pumpX, pumpY + 0.7, pumpZ);

    levelState.getSumpWaterInfo = (px, pz) => {
      const dx = px - sumpX;
      const dz = pz - sumpZ;
      const normR = Math.hypot(dx / sumpRx, dz / sumpRz);
      const len = Math.hypot(dx, dz) || 1;
      return {
        waterY: sumpPumpState.waterY,
        inSump: normR < 0.96,
        shoreDirX: dx / len,
        shoreDirZ: dz / len
      };
    };

    levelState.isSumpFlooded = () => isSumpCriticallyFlooded(sumpPumpState.waterY);

    function triggerPumpTrip(forceJam = null) {
      sumpPumpState.running = false;
      sumpPumpState.draining = false;
      sumpPumpState.tripped = true;
      levelState.shiftState.pumpDraining = false;
      sumpPumpState.floodWarnedThisCycle = false;
      AUDIO.breakerTrip();
      const shouldJam = forceJam !== null ? forceJam : (Math.random() < 0.42);
      if (shouldJam && sumpPumpState.valveOpen) {
        sumpPumpState.valveOpen = false;
        levelState.shiftState.valveOpen = false;
        sumpPumpState.targetValveAngle -= Math.PI * 1.5;
      }
    }
    sumpPumpState.forceTrip = triggerPumpTrip;

    // Интерактив 1: Заклинивший вентиль на трубе
    interaction.register({
      type: 'trigger',
      label: 'ВЕНТИЛЬ НА ТРУБЕ',
      mesh: valveBase,
      hitMeshes: [valveRim, valveSpoke1, valveSpoke2, valveHub],
      onTrigger: () => {
        if (sumpPumpState.valveOpen) {
          interaction.dialogue.showThought('Вентиль уже открыт до упора.');
          return;
        }
        sumpPumpState.valveOpen = true;
        levelState.shiftState.valveOpen = true;
        sumpPumpState.targetValveAngle += Math.PI * 3.0;
        AUDIO.valveTurn();
        interaction.dialogue.showThought('Заклинивший вентиль сорвался со скрипом. Теперь можно включать рубильник на щитке.');
      }
    });

    // Интерактив 2: Рубильник на щитке насоса
    interaction.register({
      type: 'trigger',
      label: 'РУБИЛЬНИК НАСОСА',
      mesh: panelGroup,
      hitMeshes: [cabinet, boltSign, breakerArm, breakerGrip, topBeaconBulb],
      onTrigger: () => {
        if (!sumpPumpState.valveOpen) {
          interaction.dialogue.showThought('Задвижка на трубе перекрыта или подклинила. Сначала поверни вентиль на трубе.');
          return;
        }
        if (sumpPumpState.running) {
          sumpPumpState.running = false;
          sumpPumpState.draining = false;
          levelState.shiftState.pumpDraining = false;
          interaction.dialogue.showThought('Насос остановлен. Грунтовка снова начнёт набирать зумпф.');
          return;
        }
        sumpPumpState.running = true;
        sumpPumpState.tripped = false;
        sumpPumpState.draining = sumpPumpState.waterY > WATER_MIN_Y + 0.02;
        sumpPumpState.tripTimer = 70.0 + Math.random() * 25.0; // выбивает автомат каждые 70–95 сек
        levelState.shiftState.pumpDraining = true;
        interaction.dialogue.showThought(
          sumpPumpState.draining
            ? 'Насос тяжело раскрутился — вода из зумпфа пошла на откачку.'
            : 'Автомат взведён. Насос держит дно зумпфа сухим.'
        );
      }
    });

    let pumpVibTime = 0;
    levelUpdaters.push((dt, playerPos) => {
      const pumpingActive = sumpPumpState.running && sumpPumpState.valveOpen;

      // Постоянный приток грунтовых вод при выключенном насосе / откачка при включённом
      // После прохождения ПРОВЕРКИ ЦЕПИ (или 1-го сигнала) приток и выбивание ставятся на паузу до конца смены
      if (sumpPumpState.pausedForFinale) {
        sumpPumpState.draining = false;
        sumpPumpState.waterY = Math.min(sumpPumpState.waterY, WATER_MIN_Y + 0.05);
      } else if (pumpingActive) {
        sumpPumpState.tripTimer -= dt;
        if (sumpPumpState.tripTimer <= 0) {
          triggerPumpTrip();
        } else {
          sumpPumpState.waterY = Math.max(WATER_MIN_Y, sumpPumpState.waterY - DRAIN_RATE * dt);
          sumpPumpState.draining = sumpPumpState.waterY > WATER_MIN_Y + 0.02;
        }
      } else {
        sumpPumpState.draining = false;
        sumpPumpState.waterY = Math.min(WATER_MAX_Y, sumpPumpState.waterY + INFLOW_RATE * dt);
      }

      const isFlooded = isSumpCriticallyFlooded(sumpPumpState.waterY);
      sumpPumpState.drained = !isFlooded;
      levelState.shiftState.sumpDrained = !isFlooded;

      if (!isFlooded) {
        sumpFloodWarnEntry.disabled = true;
        if (!levelState.shiftState.drumPickedUp) {
          cableDrumEntry.disabled = false;
          if (!sumpPumpState.wasDryOnce) {
            sumpPumpState.wasDryOnce = true;
            if (levelState.shiftState.stage < 2) {
              levelState.shiftState.stage = 2;
              setObjective('ЗАБРАТЬ КАБЕЛЬНЫЙ БАРАБАН СО ДНА ЗУМПФА');
            }
            interaction.dialogue.showThought('Уровень воды упал. На мокром дне показался кабельный барабан.');
          }
        }
        sumpPumpState.floodWarnedThisCycle = false;
      } else {
        sumpFloodWarnEntry.disabled = false;
        if (!levelState.shiftState.drumPickedUp) {
          cableDrumEntry.disabled = true;
        }
        if (sumpPumpState.wasDryOnce && !sumpPumpState.floodWarnedThisCycle) {
          sumpPumpState.floodWarnedThisCycle = true;
          interaction.dialogue.showThought('Зумпф снова заливает. Вода подтапливает дренаж — оборудование на блоке может отрубиться', 4.8);
        }
      }

      // Визуальное обновление зеркала воды по текущему уровню waterY
      if (levelState.sumpWater) {
        const norm = THREE.MathUtils.clamp((sumpPumpState.waterY - WATER_MIN_Y) / WATER_SPAN, 0, 1);
        levelState.sumpWater.visible = norm > 0.015;
        levelState.sumpWater.position.y = sumpPumpState.waterY;
        const scaleXZ = THREE.MathUtils.lerp(0.36, 1.04, Math.sqrt(norm));
        levelState.sumpWater.scale.set(scaleXZ, 1, scaleXZ);
        levelState.sumpWater.material.opacity = THREE.MathUtils.lerp(0.22, 0.90, Math.min(1, norm * 2.2));
      }

      // Индикаторная лампа над щитком: зелёный при работе / мигающий красный при выбивании
      if (sumpPumpState.running) {
        pumpLampMat.color.setHex(0x46b868);
        topBeaconMat.color.setHex(0x46b868);
        topBeaconLight.color.setHex(0x46b868);
        topBeaconLight.intensity = 2.6;
      } else if (sumpPumpState.tripped) {
        sumpPumpState.tripBlinkPhase += dt * 7.5;
        const redOn = Math.sin(sumpPumpState.tripBlinkPhase) > 0;
        pumpLampMat.color.setHex(redOn ? 0xe03224 : 0x4a1612);
        topBeaconMat.color.setHex(redOn ? 0xe03224 : 0x4a1612);
        topBeaconLight.color.setHex(0xe03224);
        topBeaconLight.intensity = redOn ? 4.2 : 0.35;
      } else {
        pumpLampMat.color.setHex(0x6b2820);
        topBeaconMat.color.setHex(0x6b2820);
        topBeaconLight.intensity = 0.0;
      }

      // Пространственный гул насоса (прекращается мгновенно при выбивании автомата)
      const boost = sumpPumpState.draining ? 2.65 : (sumpPumpState.running ? 1.45 : 0.0);
      AUDIO.updatePumpHum(playerPos, pumpPosVec, sumpPumpState.running, boost);

      // Плавный поворот вентиля и рубильника
      sumpPumpState.valveAngle = THREE.MathUtils.lerp(sumpPumpState.valveAngle, sumpPumpState.targetValveAngle, Math.min(1, dt * 4.2));
      valveWheelPivot.rotation.y = sumpPumpState.valveAngle;

      const targetBreaker = sumpPumpState.running ? -0.55 : 0.65;
      sumpPumpState.breakerAngle = THREE.MathUtils.lerp(sumpPumpState.breakerAngle, targetBreaker, Math.min(1, dt * 9.0));
      breakerPivot.rotation.x = sumpPumpState.breakerAngle;

      // Вибрация мотора насоса
      if (sumpPumpState.running) {
        const vibAmp = sumpPumpState.draining ? 0.018 : 0.008;
        pumpVibTime += dt * (sumpPumpState.draining ? 58 : 40);
        motorGroup.position.y = 0.72 + Math.sin(pumpVibTime) * vibAmp;
        motorGroup.position.x = Math.cos(pumpVibTime * 1.3) * (vibAmp * 0.75);
      }
    });
    levelState.sumpPump = sumpPumpState;
  }

  // === 9. ПЛОЩАДКА НА ТЕРРАСЕ (+4.5 М): СБШ, ЦИСТЕРНА, 6 СКВАЖИН И ЯЩИКИ ===

  // 9.1 Буровая установка СБШ вплотную к скважине №3 (-12.5, -15.6) + воздушный шланг + старое радио
  const sbsX = -9.0;
  const sbsZ = -14.5;
  const sbsYaw = -1.82; // мачта и компрессор обращены прямо к устью скважины №3
  const sbsY = getQuarryHeight(sbsX, sbsZ);
  const hole3X = -12.5;
  const hole3Z = -15.6;
  const hole3Y = getQuarryHeight(hole3X, hole3Z);
  {
    const sbsGroup = new THREE.Group();
    sbsGroup.position.set(sbsX, sbsY, sbsZ);
    sbsGroup.rotation.y = sbsYaw;
    scene.add(sbsGroup);

    const sbsBlueMat = makeMat(localTex.machineryBlue, 2, 2);
    const sbsDarkMat = makeMat(TEXTURES.rustMetal, 2, 2, 0x3b4043);
    const sbsTrackMat = makeMat(localTex.tireRubber, 3, 1, 0x4c5054);
    blastDamageRefs.sbsGroup = sbsGroup;
    blastDamageRefs.sbsBlueMat = sbsBlueMat;

    // Гусеницы и гидравлические домкраты (утоплены в породу на 1.2 м)
    for (const side of [-1, 1]) {
      const track = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.05, 5.2), sbsTrackMat);
      track.position.set(side * 1.55, 0.55, 0);
      track.castShadow = true;
      sbsGroup.add(track);
      for (const end of [-1, 1]) {
        const jack = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.24, 2.35, 7), sbsDarkMat);
        jack.position.set(side * 1.85, -0.05, end * 2.15);
        sbsGroup.add(jack);
      }
    }

    // Машинный отсек и кабина бурильщика
    const sbsDeck = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.55, 6.0), sbsDarkMat);
    sbsDeck.position.set(0, 1.25, 0);
    const sbsBody = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2.25, 4.1), sbsBlueMat);
    sbsBody.position.set(0, 2.65, -0.75);
    sbsBody.castShadow = true;
    const sbsCab = new THREE.Mesh(new THREE.BoxGeometry(1.55, 2.05, 1.95), sbsBlueMat);
    sbsCab.position.set(1.05, 2.55, 1.95);
    sbsCab.castShadow = true;
    const sbsWin = new THREE.Mesh(
      new THREE.PlaneGeometry(1.25, 0.92),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x303c42 }))
    );
    sbsWin.position.set(1.05, 2.85, 2.94);
    sbsGroup.add(sbsDeck, sbsBody, sbsCab, sbsWin);

    // Высокая вертикальная решетчатая мачта (~13.5 м) + вращающаяся буровая штанга
    const mastH = 13.5;
    for (const [mx, mz] of [[-0.65, 2.05], [0.65, 2.05], [-0.65, 3.15], [0.65, 3.15]]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.16, mastH, 0.16), sbsDarkMat);
      post.position.set(mx - 0.45, 1.3 + mastH * 0.5, mz);
      post.castShadow = true;
      sbsGroup.add(post);
    }
    for (let my = 2.6; my < 14.5; my += 1.85) {
      const ring = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.12, 1.22), sbsDarkMat);
      ring.position.set(-0.45, my, 2.60);
      sbsGroup.add(ring);
    }
    const crownBlock = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.62, 1.48), makeMat(localTex.machineryYellow, 1, 1));
    crownBlock.position.set(-0.45, 1.3 + mastH + 0.25, 2.60);
    sbsGroup.add(crownBlock);

    const drillRod = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 12.8, 7), sbsDarkMat);
    drillRod.position.set(-0.45, 6.8, 2.60);
    const dustHood = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.72, 0.75, 8), sbsDarkMat);
    dustHood.position.set(-0.45, 0.35, 2.60);
    sbsGroup.add(drillRod, dustHood);

    // Ориентированный OBB-коллайдер СБШ (оставляет устье скважины №3 свободным для подхода)
    world.addOBB(sbsX, sbsY + 2.1, sbsZ, 2.05, 2.1, 3.05, sbsYaw, 'metal');

    // Толстый воздушный шланг от компрессора СБШ прямо в устье скважины №3
    const cosS = Math.cos(sbsYaw);
    const sinS = Math.sin(sbsYaw);
    const toSbsWorld = (lx, ly, lz) => new THREE.Vector3(
      sbsX + lx * cosS + lz * sinS,
      sbsY + ly,
      sbsZ - lx * sinS + lz * cosS
    );
    const airHoseStart = toSbsWorld(-1.45, 1.45, 1.65);
    const airHoseMid1 = toSbsWorld(-1.35, 0.62, 2.75);
    const airHoseMid2 = new THREE.Vector3(
      THREE.MathUtils.lerp(airHoseMid1.x, hole3X, 0.65),
      Math.max(getQuarryHeight(THREE.MathUtils.lerp(airHoseMid1.x, hole3X, 0.65), THREE.MathUtils.lerp(airHoseMid1.z, hole3Z, 0.65)), hole3Y) + 0.22,
      THREE.MathUtils.lerp(airHoseMid1.z, hole3Z, 0.65)
    );
    const airHoseLip = new THREE.Vector3(hole3X + 0.08, hole3Y + 0.36, hole3Z + 0.04);
    const airHoseMouth = new THREE.Vector3(hole3X, hole3Y - 0.10, hole3Z);

    const airHoseCurve = new THREE.CatmullRomCurve3([
      airHoseStart,
      airHoseMid1,
      airHoseMid2,
      airHoseLip,
      airHoseMouth
    ]);
    const airHoseMat = makeMat(localTex.tireRubber, 8, 1, 0x2a2f32);
    const airHoseMesh = new THREE.Mesh(new THREE.TubeGeometry(airHoseCurve, 22, 0.095, 7, false), airHoseMat);
    airHoseMesh.castShadow = true;
    scene.add(airHoseMesh);

    // Хомут-насадка воздушного шланга на фланце скважины №3
    const hoseCollar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.13, 0.13, 0.14, 7),
      makeMat(localTex.machineryYellow, 1, 1)
    );
    hoseCollar.position.set(hole3X + 0.03, hole3Y + 0.28, hole3Z + 0.02);
    scene.add(hoseCollar);

    // Интерактивный рычаг продувки на выносной стойке рядом со станком и скважиной №3
    const levPos = toSbsWorld(2.35, 0, 2.05);
    const levX = levPos.x;
    const levZ = levPos.z;
    const levY = getQuarryHeight(levX, levZ);
    const levStand = new THREE.Group();
    levStand.position.set(levX, levY, levZ);
    levStand.rotation.y = sbsYaw + Math.PI * 0.5;
    scene.add(levStand);

    const levPost = new THREE.Mesh(new THREE.BoxGeometry(0.46, 2.2, 0.42), sbsDarkMat);
    levPost.position.y = 0.0;
    const levPivot = new THREE.Group();
    levPivot.position.set(0, 1.06, 0.20);
    const levArm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.52, 6), sbsDarkMat);
    levArm.position.y = 0.24;
    const levKnob = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 5), makeMat(TEXTURES.hazard, 1, 1));
    levKnob.position.y = 0.50;
    levPivot.add(levArm, levKnob);
    levStand.add(levPost, levPivot);

    // Облачко пыли/воздуха при продувке прямо из устья скважины №3
    const puffMat = new THREE.MeshBasicMaterial({
      color: 0xaab4b8,
      transparent: true,
      opacity: 0.0,
      depthWrite: false
    });
    const puffMesh = new THREE.Mesh(new THREE.DodecahedronGeometry(1.05, 0), puffMat);
    puffMesh.position.set(hole3X, hole3Y + 0.45, hole3Z);
    scene.add(puffMesh);

    let purgeActive = false;
    let purgeTimer = 0;
    let leverAngle = 0.38;

    interaction.register({
      type: 'trigger',
      label: 'РЫЧАГ ПРОДУВКИ СБШ',
      mesh: levStand,
      hitMeshes: [levPost, levArm, levKnob],
      onTrigger: () => {
        purgeActive = true;
        purgeTimer = 2.4;
        AUDIO.airPurge();
        if (levelState.block4 && levelState.block4.holes[2]) {
          levelState.block4.holes[2].purged = true;
        }
        interaction.dialogue.showThought('Сжатый воздух ударил по шлангу в скважину №3 — из устья выбило столб сырой пыли и воды. Теперь лунка чиста.', 4.6);
      }
    });

    // Старый советский транзисторный радиоприёмник на ящике рядом с СБШ (тускло-зелёная шкала)
    const radioStandPos = toSbsWorld(2.45, 0, -0.35);
    const radX = radioStandPos.x;
    const radZ = radioStandPos.z;
    const radY = getQuarryHeight(radX, radZ);
    const radioStand = new THREE.Group();
    radioStand.position.set(radX, radY, radZ);
    radioStand.rotation.y = sbsYaw + 0.9;
    scene.add(radioStand);

    const radCrate = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.72, 0.62), makeMat(localTex.wood, 1, 1, 0x7b7163));
    radCrate.position.y = 0.26;
    radCrate.castShadow = true;
    const radioBody = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.28, 0.22), makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4240));
    radioBody.position.set(0, 0.76, 0);
    radioBody.castShadow = true;
    const radioGrille = new THREE.Mesh(
      new THREE.PlaneGeometry(0.24, 0.18),
      makeMat(TEXTURES.grating, 2, 2, 0x5c605e)
    );
    radioGrille.position.set(-0.08, 0.76, 0.114);

    // Процедурная тускло-зелёная шкала частот советского приёмника
    const radioDialTex = makeLocalTexture((ctx, s) => {
      ctx.fillStyle = '#183220';
      ctx.fillRect(0, 0, s, s);
      ctx.strokeStyle = '#62a866';
      ctx.lineWidth = 2;
      ctx.strokeRect(4, 6, s - 8, s - 12);
      ctx.fillStyle = '#8ad488';
      for (let x = 10; x < s - 10; x += 6) {
        const tall = ((x - 10) % 18 === 0);
        ctx.fillRect(x, tall ? 18 : 24, 2, tall ? 18 : 10);
      }
      ctx.fillStyle = '#9ee298';
      ctx.fillRect(10, 44, s - 20, 2);
      // Красная стрелка настройки
      ctx.fillStyle = '#d44c3a';
      ctx.fillRect(Math.floor(s * 0.62), 12, 3, s - 24);
    }, 64);

    const radioDialMat = applyPS1Shader(new THREE.MeshBasicMaterial({ map: radioDialTex, color: 0xa4dc96 }));
    const radioDial = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.085), radioDialMat);
    radioDial.position.set(0.125, 0.80, 0.114);
    const radioLedMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x58c456 }));
    const radioLed = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 5), radioLedMat);
    radioLed.position.set(0.17, 0.69, 0.116);
    const radioGlowLight = new THREE.PointLight(0x5ec864, 1.45, 2.8, 1.8);
    radioGlowLight.position.set(0.12, 0.80, 0.24);
    const radioAntenna = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.011, 0.68, 5), sbsDarkMat);
    radioAntenna.position.set(-0.18, 1.18, -0.05);
    radioAntenna.rotation.z = 0.14;
    radioStand.add(radCrate, radioBody, radioGrille, radioDial, radioLed, radioGlowLight, radioAntenna);

    world.addBoxFromCenter(radX, radY + 0.45, radZ, 0.78, 0.92, 0.78, 'concrete');

    const radioWorldPos = new THREE.Vector3(radX, radY + 0.76, radZ);
    const radioState = {
      on: true,
      position: radioWorldPos,
      mesh: radioStand
    };

    const radioEntry = interaction.register({
      type: 'trigger',
      label: 'ВЫКЛ РАДИО',
      mesh: radioStand,
      hitMeshes: [radioBody, radioGrille, radioDial, radioAntenna],
      onTrigger: () => {
        AUDIO.unlock();
        radioState.on = !radioState.on;
        radioEntry.label = radioState.on ? 'ВЫКЛ РАДИО' : 'ВКЛ РАДИО';
        radioLedMat.color.setHex(radioState.on ? 0x58c456 : 0x3b221e);
        radioDialMat.color.setHex(radioState.on ? 0xa4dc96 : 0x1d241f);
        radioGlowLight.intensity = radioState.on ? 1.45 : 0.0;
        AUDIO.radioToggle(radioState.on);
        interaction.dialogue.showThought(
          radioState.on
            ? 'Шкала тускло засветилась зелёным. Сквозь транзисторный фон снова пошёл глухой минорный ритм на три четверти.'
            : 'Приёмник щёлкнул и замолчал. Слышно только ветер и станок.'
        );
      }
    });
    levelState.radio = radioState;

    levelUpdaters.push((dt) => {
      drillRod.rotation.y += dt * (purgeActive ? 7.5 : 1.1);
      const targetAng = purgeActive ? -0.58 : 0.38;
      leverAngle = THREE.MathUtils.lerp(leverAngle, targetAng, Math.min(1, dt * 8));
      levPivot.rotation.x = leverAngle;
      if (purgeTimer > 0) {
        purgeTimer -= dt;
        const k = 1.0 - purgeTimer / 2.4;
        puffMesh.scale.setScalar(0.55 + k * 2.1);
        puffMesh.position.y = hole3Y + 0.45 + k * 2.2;
        puffMat.opacity = Math.sin(k * Math.PI) * 0.48;
        if (purgeTimer <= 0) {
          purgeActive = false;
          puffMat.opacity = 0;
        }
      }
    });

    levelState.drillRig = sbsGroup;
  }

  // Общее состояние работ по Блоку №4 (6 скважин, цистерна, лопата, схема, обрыв, бункер, финал)
  const block4 = {
    holes: [],
    tankPumpOn: false,
    shovelTaken: false,
    wiredSequence: [],
    trunkConnected: false,
    ekgWarned: false,
    cableBreakTriggered: false,
    cableBreakFixed: false,
    circuitReady: false,
    sirenStage: 0, // 0 idle, 1 warn1, 2 combat2, 3 blasted, 4 allclear3
    postBlastEmpty: false,
    emptyThoughtShown: false,
    actEnded: false,
    wireMeshes: [],
    trunkMesh: null,
    rubbleGroup: null,
    cableBreakGroup: null,
    cableBreakEntry: null,
    triggerCableBreak: null,
    connectTrunkLine: null,
    clearWiring: null
  };
  levelState.block4 = block4;

  // 9.2 Сервисная техническая цистерна со шлангом и насосом эмульсионного геля
  {
    const tankX = -24.5;
    const tankZ = -12.8;
    const tankY = getQuarryHeight(tankX, tankZ);
    const srvGroup = new THREE.Group();
    srvGroup.position.set(tankX, tankY, tankZ);
    srvGroup.rotation.y = 1.52;
    scene.add(srvGroup);

    const srvCabMat = makeMat(localTex.machineryBlue, 1, 1, 0x9aa8b0);
    const srvTankMat = makeMat(TEXTURES.rustMetal, 2, 2, 0x868c88);
    const srvDarkMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x2c3032);
    const srvTireMat = makeMat(localTex.tireRubber, 2, 1);

    // 6 колес (утоплены чуть в щебень)
    const wGeo = new THREE.CylinderGeometry(0.58, 0.58, 0.36, 9);
    wGeo.rotateZ(Math.PI / 2);
    for (const [wx, wz] of [[-1.12, 2.25], [1.12, 2.25], [-1.12, -0.95], [1.12, -0.95], [-1.12, -2.25], [1.12, -2.25]]) {
      const w = new THREE.Mesh(wGeo, srvTireMat);
      w.position.set(wx, 0.50, wz);
      w.castShadow = true;
      srvGroup.add(w);
    }

    // Рама, кабина с капотом и фарами
    const frame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.42, 6.4), srvDarkMat);
    frame.position.set(0, 0.92, 0);
    const hood = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.95, 1.45), srvCabMat);
    hood.position.set(0, 1.58, 2.48);
    const cab = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.55, 1.55), srvCabMat);
    cab.position.set(0, 1.88, 1.15);
    cab.castShadow = true;
    const wind = new THREE.Mesh(
      new THREE.PlaneGeometry(1.85, 0.65),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x263136 }))
    );
    wind.position.set(0, 2.15, 1.94);
    srvGroup.add(frame, hood, cab, wind);

    // Горизонтальная цистерна на опорах + полоса + верхний люк
    const tankCyl = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 0.95, 4.1, 10), srvTankMat);
    tankCyl.rotation.x = Math.PI / 2;
    tankCyl.position.set(0, 2.05, -1.55);
    tankCyl.castShadow = true;
    const tankBand = new THREE.Mesh(new THREE.CylinderGeometry(0.97, 0.97, 0.35, 10), makeMat(TEXTURES.hazard, 3, 1));
    tankBand.rotation.x = Math.PI / 2;
    tankBand.position.set(0, 2.05, -1.55);
    const hatch = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.25, 8), srvDarkMat);
    hatch.position.set(0, 3.05, -1.55);
    srvGroup.add(tankCyl, tankBand, hatch);

    // Заправочный шланг с заднего коллектора на грунт
    const hoseCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.55, 1.55, -3.55),
      new THREE.Vector3(1.25, 1.25, -4.15),
      new THREE.Vector3(1.85, 0.22, -3.85),
      new THREE.Vector3(2.35, 0.10, -2.95)
    ]);
    const hose = new THREE.Mesh(new THREE.TubeGeometry(hoseCurve, 14, 0.065, 6, false), srvDarkMat);
    srvGroup.add(hose);

    // Блок управления подачей эмульсионного геля на правом борту (доступен со стороны скважин)
    const pumpBox = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.56, 0.48), makeMat(TEXTURES.rustMetal, 1, 1, 0x454d4f));
    pumpBox.position.set(1.16, 1.38, -2.55);
    const tankLampMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x5c241e }));
    const tankLamp = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 5), tankLampMat);
    tankLamp.position.set(1.38, 1.54, -2.55);
    const tankValvePivot = new THREE.Group();
    tankValvePivot.position.set(1.38, 1.26, -2.55);
    const tankValveArm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.06, 0.32), makeMat(TEXTURES.hazard, 1, 1));
    tankValvePivot.add(tankValveArm);
    srvGroup.add(pumpBox, tankLamp, tankValvePivot);

    interaction.register({
      type: 'trigger',
      label: () => {
        if (levelState.isSumpFlooded()) return 'НАСОС ЦИСТЕРНЫ (ОБЕСТОЧЕН)';
        return block4.tankPumpOn ? 'ОСТАНОВИТЬ ПОДАЧУ ГЕЛЯ' : 'ПУСК ПОДАЧИ ГЕЛЯ';
      },
      mesh: pumpBox,
      hitMeshes: [pumpBox, tankLamp, tankValveArm, hose],
      onTrigger: () => {
        if (levelState.isSumpFlooded()) {
          block4.tankPumpOn = false;
          AUDIO.breakerTrip();
          interaction.dialogue.showThought('Насос сервисной цистерны обесточен — зумпф переполнен грунтовой водой. Сначала откачай воду в яме.', 5.0);
          return;
        }
        block4.tankPumpOn = !block4.tankPumpOn;
        AUDIO.valveTurn();
        if (block4.tankPumpOn) {
          interaction.dialogue.showThought('Насос цистерны вышел на давление. Теперь можно заливать эмульсионный гель в скважины (удерживай E у лунки).', 4.8);
        } else {
          interaction.dialogue.showThought('Подача эмульсионного геля остановлена.');
        }
      }
    });

    let tankValveAng = 0;
    levelUpdaters.push((dt) => {
      if (levelState.isSumpFlooded()) {
        if (block4.tankPumpOn) {
          block4.tankPumpOn = false;
          AUDIO.breakerTrip();
          interaction.dialogue.showThought('Питание насоса цистерны отрубилось из-за затопления зумпфа.', 4.2);
        }
        tankLampMat.color.setHex(0x6e1f19);
      } else {
        tankLampMat.color.setHex(block4.tankPumpOn ? 0x58c468 : 0x5a4c32);
      }
      tankValveAng = THREE.MathUtils.lerp(tankValveAng, block4.tankPumpOn ? 0.72 : -0.42, Math.min(1, dt * 8));
      tankValvePivot.rotation.x = tankValveAng;
    });

    world.addBoxFromCenter(tankX, tankY + 1.5, tankZ, 6.6, 3.0, 2.5, 'metal');
    levelState.serviceTruck = srvGroup;
    srvGroup.updateMatrixWorld(true);
    levelState.tankManifoldPos = new THREE.Vector3(0.55, 1.55, -3.55).applyMatrix4(srvGroup.matrixWorld);
  }

  // 9.3 Сетка из 6 скважин Блока №4, кассеты (6х7 кг), лопата, прокладка кабеля и обрыв на №4
  {
    const boreholes = [];
    const collarMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x5d6265);
    const cuttingsMat = makeMat(TEXTURES.quarryGravel, 1, 1, 0x868c8e, { flatShading: true });
    const postMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x3b3f42);
    const wireMat = makeMat(localTex.tireRubber, 4, 1, 0x1a1e20);
    const yellowLeadMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xd9a838 }));
    const spliceMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xe08e36 }));

    const holeCoords = [
      [-19.5, -15.6, 1],
      [-16.0, -15.6, 2],
      [-12.5, -15.6, 3],
      [-19.5, -19.6, 4],
      [-16.0, -19.6, 5],
      [-12.5, -19.6, 6]
    ];

    function layGroundWireSegment(ax, az, bx, bz, radius = 0.022, segs = 12) {
      const pts = [];
      for (let i = 0; i <= segs; i++) {
        const t = i / segs;
        const px = THREE.MathUtils.lerp(ax, bx, t);
        const pz = THREE.MathUtils.lerp(az, bz, t);
        const py = getQuarryHeight(px, pz) + 0.055;
        pts.push(new THREE.Vector3(px, py, pz));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, segs, radius, 5, false), wireMat);
      scene.add(mesh);
      return mesh;
    }

    block4.clearWiring = () => {
      for (const m of block4.wireMeshes) {
        scene.remove(m);
        m.geometry.dispose();
      }
      block4.wireMeshes = [];
      if (block4.trunkMesh) {
        scene.remove(block4.trunkMesh);
        block4.trunkMesh.geometry.dispose();
        block4.trunkMesh = null;
      }
      block4.wiredSequence = [];
      block4.trunkConnected = false;
      block4.circuitReady = false;
      for (const h of block4.holes) {
        h.wired = false;
        if (h.spliceSleeveMesh) h.spliceSleeveMesh.visible = false;
      }
    };

    block4.connectTrunkLine = () => {
      if (block4.trunkConnected) {
        interaction.dialogue.showThought('Магистраль от блока №4 уже протянута к посту наблюдения.');
        return;
      }
      if (block4.wiredSequence.length < 6) {
        interaction.dialogue.showThought('Сначала свяжи кабелем все шесть скважин по регламенту (3-4-2-5-1-6).');
        return;
      }
      if (levelState.isSumpFlooded()) {
        interaction.dialogue.showThought('В скважинах стоит грунтовая вода — сначала перезапусти насос в зумпфе');
        return;
      }
      const lastNum = block4.wiredSequence[block4.wiredSequence.length - 1];
      const lastHole = block4.holes.find((x) => x.num === lastNum) || block4.holes[5];
      // Протягиваем длинную физическую жилу по рельефу до западной стены бетонного поста (x=34.2, z=-8.6)
      const pts = [];
      const steps = 26;
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const px = THREE.MathUtils.lerp(lastHole.x, 34.25, t);
        const pz = THREE.MathUtils.lerp(lastHole.z, -8.6, t) + Math.sin(t * Math.PI) * 1.6;
        const py = getQuarryHeight(px, pz) + 0.06;
        pts.push(new THREE.Vector3(px, py, pz));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      block4.trunkMesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.028, 5, false), wireMat);
      scene.add(block4.trunkMesh);
      block4.trunkConnected = true;
      AUDIO.wireSplice();
      interaction.dialogue.showThought(
        block4.ekgWarned
          ? 'Магистраль заведена на клемму бетонного поста. Заходи внутрь и проверяй сопротивление цепи.'
          : 'Магистраль протянута до бетонного поста. Можно предупредить машиниста ЭКГ и идти на проверку цепи в пост.',
        5.5
      );
      setObjective('ПРОВЕРИТЬ ЦЕПЬ В БЕТОННОМ ПОСТУ НАБЛЮДЕНИЯ', 4.5);
    };

    function updateBlock4Objective() {
      if (block4.sirenStage >= 3) return;
      if (!block4.holes.every((x) => x.measured)) return;
      if (!block4.holes.every((x) => x.cassettePlaced)) {
        setObjective('ЗАНЕСТИ 6 КАССЕТ (7 КГ) В СКВАЖИНЫ БЛОКА №4', 4.5);
        return;
      }
      if (!block4.holes.every((x) => x.gelPoured)) {
        setObjective('ВКЛЮЧИТЬ ЦИСТЕРНУ И ЗАЛИТЬ ГЕЛЬ В 6 СКВАЖИН', 4.5);
        return;
      }
      if (!block4.holes.every((x) => x.backfilled)) {
        setObjective('ЗАСЫПАТЬ 6 СКВАЖИН ЛОПАТОЙ (ЗАБОЙКА)', 4.5);
        return;
      }
      if (block4.wiredSequence.length < 6) {
        setObjective('СВЯЗАТЬ СКВАЖИНЫ КАБЕЛЕМ ПО РЕГЛАМЕНТУ', 4.5);
        return;
      }
      if (!block4.trunkConnected) {
        setObjective('ПРОТЯНУТЬ МАГИСТРАЛЬ К ПОСТУ НАБЛЮДЕНИЯ', 4.5);
      }
    }

    for (const [hx, hz, num] of holeCoords) {
      const hy = getQuarryHeight(hx, hz);
      const hGrp = new THREE.Group();
      hGrp.position.set(hx, hy, hz);
      scene.add(hGrp);

      // Металлическое обсадное кольцо и темное устье лунки (индивидуальный материал для заливки геля)
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.29, 0.42, 9, 1, true), collarMat);
      ring.position.y = 0.04;
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.26, 0.045, 5, 9), collarMat);
      rim.rotation.x = Math.PI / 2;
      rim.position.y = 0.24;
      const darkCoreMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x0b0d0e }));
      const darkCore = new THREE.Mesh(new THREE.CircleGeometry(0.24, 9), darkCoreMat);
      darkCore.rotation.x = -Math.PI / 2;
      darkCore.position.y = 0.22;
      hGrp.add(ring, rim, darkCore);

      // Видимый обод опущенной кассеты внутри устья
      const cassetteRim = new THREE.Mesh(
        new THREE.CylinderGeometry(0.18, 0.18, 0.08, 8),
        makeMat(TEXTURES.hazard, 2, 1)
      );
      cassetteRim.position.y = 0.19;
      cassetteRim.visible = false;
      hGrp.add(cassetteRim);

      // Забойка щебнем поверх залитой скважины + торчащий жёлтый выводной провод
      const capGeo = deformGeometry(new THREE.ConeGeometry(0.40, 0.24, 7), (v) => {
        v.x *= 0.92 + Math.sin(v.z * 5 + num) * 0.12;
      });
      const gravelCapMesh = new THREE.Mesh(capGeo, cuttingsMat);
      gravelCapMesh.position.y = 0.28;
      gravelCapMesh.visible = false;
      hGrp.add(gravelCapMesh);

      const leadCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.0, 0.26, 0.0),
        new THREE.Vector3(0.06, 0.44, 0.04),
        new THREE.Vector3(0.16, 0.36, 0.12)
      ]);
      const yellowLeadMesh = new THREE.Mesh(new THREE.TubeGeometry(leadCurve, 8, 0.015, 5, false), yellowLeadMat);
      yellowLeadMesh.visible = false;
      hGrp.add(yellowLeadMesh);

      // Жёлто-оранжевая гильза скрутки при подключении в схему
      const spliceSleeveMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.12, 6), spliceMat);
      spliceSleeveMesh.position.set(0.16, 0.34, 0.12);
      spliceSleeveMesh.rotation.z = 0.7;
      spliceSleeveMesh.visible = false;
      hGrp.add(spliceSleeveMesh);

      // Кучка каменной крошки (бурового шлама) рядом с лункой
      const moundGeo = deformGeometry(new THREE.ConeGeometry(0.88, 0.56, 7), (v) => {
        v.x *= 0.88 + Math.sin(v.z * 3 + num) * 0.16;
        if (v.y < -0.2) v.y -= 0.45;
      });
      const mound = new THREE.Mesh(moundGeo, cuttingsMat);
      mound.position.set(0.95, 0.14, 0.45);
      mound.receiveShadow = true;
      hGrp.add(mound);

      // Вешка с табличкой номера 1–6
      const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 1.35, 5), postMat);
      stake.position.set(-0.55, 0.28, -0.35);
      const signTex = TEXTURES.makeSignTexture([`№ ${num}`], '#25292b', '#c9864c');
      const signPlane = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.26, 0.03),
        applyPS1Shader(new THREE.MeshLambertMaterial({ map: signTex }))
      );
      signPlane.position.set(-0.55, 0.88, -0.35);
      signPlane.rotation.y = 0.45;
      hGrp.add(stake, signPlane);

      const holeObj = {
        num,
        x: hx,
        y: hy,
        z: hz,
        group: hGrp,
        darkCore,
        darkCoreMat,
        cassetteRim,
        gravelCapMesh,
        yellowLeadMesh,
        spliceSleeveMesh,
        measured: false,
        purged: num !== 3,
        cassettePlaced: false,
        gelPoured: false,
        backfilled: false,
        wired: false
      };

      let soundTickAccum = 0;

      const holeEntry = interaction.register({
        type: 'trigger',
        label: () => {
          if (block4.sirenStage >= 3) return 'ЗАВАЛ БЛОКА №4';
          if (!holeObj.measured) {
            return holeObj.num === 3 && !holeObj.purged
              ? 'ПРОМЕРИТЬ СКВАЖИНУ №3 (ЗАИЛЕНА)'
              : `ПРОМЕРИТЬ СКВАЖИНУ №${holeObj.num}`;
          }
          if (!holeObj.cassettePlaced) return `ЗАЛОЖИТЬ КАССЕТУ В №${holeObj.num}`;
          if (!holeObj.gelPoured) return `ЗАЛИТЬ ГЕЛЬ В №${holeObj.num}`;
          if (!holeObj.backfilled) return `ЗАСЫПАТЬ ЗАБОЙКУ №${holeObj.num}`;
          if (!holeObj.wired) return `СВЯЗАТЬ КАБЕЛЬ · №${holeObj.num}`;
          if (block4.wiredSequence.length === 6 && !block4.trunkConnected) {
            return 'ПРОТЯНУТЬ МАГИСТРАЛЬ К ПОСТУ';
          }
          return `СКВАЖИНА №${holeObj.num} (ГОТОВА)`;
        },
        mesh: hGrp,
        hitMeshes: [ring, rim, darkCore, gravelCapMesh, signPlane],
        silentTrigger: true,
        getHoldConfig: () => {
          if (block4.sirenStage >= 3) return null;

          // Этап 1: Замер глубины (~3.0 сек удержания E)
          if (!holeObj.measured) {
            const hasGauge = levelState.shiftState.briefed || interaction.inventory.hasItem('depth_gauge');
            if (!hasGauge) return null;
            return {
              duration: 3.0,
              label: `ЗАМЕР ГЛУБИНЫ · №${holeObj.num}`,
              onTick: (dt) => {
                soundTickAccum += dt;
                if (soundTickAccum >= 0.85) {
                  soundTickAccum = 0;
                  AUDIO.switchClick();
                }
              },
              onComplete: () => {
                soundTickAccum = 0;
                if (holeObj.num === 3 && !holeObj.purged) {
                  AUDIO.stepWater();
                  interaction.dialogue.showThought('Скважина №3 забита шламом и водой — дёрни рычаг продувки на СБШ, потом повтори замер.', 5.0);
                  return;
                }
                holeObj.measured = true;
                if (holeObj.num === 5) {
                  AUDIO.metalHollowRing();
                  interaction.dialogue.showThought('На шестнадцати метрах пустое железо... Под кварцитом его быть не должно', 6.0);
                  if (callbacks.onClueFound) {
                    callbacks.onClueFound('hollowIronHole5', 'На 16 метрах под кварцитом пустое железо');
                  }
                } else {
                  AUDIO.pickup();
                  interaction.dialogue.showThought(`Скважина №${holeObj.num} промерена: 15 метров чистого хода, дно сухое.`);
                }
                updateBlock4Objective();
              }
            };
          }

          // Этап 2 (кассета) — мгновенный клик E в onTrigger
          if (!holeObj.cassettePlaced) return null;

          // Этап 3: Заливка эмульсионного геля (~4.0 сек удержания E) — активный 3D-шланг + металлический ствол
          if (!holeObj.gelPoured) {
            if (levelState.isSumpFlooded() || !block4.tankPumpOn) return null;
            return {
              duration: 4.0,
              label: `ЗАЛИВКА ГЕЛЯ · №${holeObj.num}`,
              tool: 'gel',
              onTick: (dt, p) => {
                block4.activeGelHole = holeObj;
                soundTickAccum += dt;
                if (soundTickAccum >= 0.34) {
                  soundTickAccum = 0;
                  AUDIO.gelPourTick(p);
                }
                holeObj.darkCore.position.y = 0.22 + p * 0.04;
              },
              onCancel: () => {
                soundTickAccum = 0;
                if (block4.activeGelHole === holeObj) block4.activeGelHole = null;
              },
              onComplete: () => {
                soundTickAccum = 0;
                if (block4.activeGelHole === holeObj) block4.activeGelHole = null;
                if (levelState.isSumpFlooded()) {
                  interaction.dialogue.showThought('В скважинах стоит грунтовая вода — сначала перезапусти насос в зумпфе', 4.6);
                  return;
                }
                holeObj.gelPoured = true;
                holeObj.darkCoreMat.color.setHex(0x283238);
                holeObj.darkCore.position.y = 0.26;
                AUDIO.gelPourTick(1.0);
                interaction.dialogue.showThought(`Скважина №${holeObj.num} заполнена плотным эмульсионным гелем.`);
                updateBlock4Objective();
              }
            };
          }

          // Этап 4: Засыпка каменной крошкой лопатой (~2.5 сек удержания E) — видимая 3D-лопата с анимацией загребания
          if (!holeObj.backfilled) {
            if (!interaction.inventory.hasItem('shovel')) return null;
            return {
              duration: 2.5,
              label: `ЗАСЫПКА ЗАБОЙКИ · №${holeObj.num}`,
              tool: 'shovel',
              onTick: (dt) => {
                soundTickAccum += dt;
                if (soundTickAccum >= 0.58) {
                  soundTickAccum = 0;
                  AUDIO.shovelDig();
                }
              },
              onCancel: () => {
                soundTickAccum = 0;
              },
              onComplete: () => {
                soundTickAccum = 0;
                holeObj.backfilled = true;
                holeObj.gravelCapMesh.visible = true;
                holeObj.yellowLeadMesh.visible = true;
                AUDIO.shovelDig();
                interaction.dialogue.showThought(`Скважина №${holeObj.num} засыпана крошкой, жёлтый выводной провод выведен наружу.`);
                updateBlock4Objective();
              }
            };
          }

          return null;
        },
        onTrigger: () => {
          if (block4.sirenStage >= 3) {
            interaction.dialogue.showThought('На месте скважин — свежий развал рваного кварцита.');
            return;
          }

          // Подсказки при попытке пропустить этап (с отсылкой к регламенту в бытовке)
          if (!holeObj.measured) {
            interaction.dialogue.showThought('Без глубиномера скважину не промерить. Сначала возьми наряд у мастера смены у бытовки.');
            return;
          }

          if (!holeObj.cassettePlaced) {
            if (levelState.isSumpFlooded()) {
              interaction.dialogue.showThought('В скважинах стоит грунтовая вода — сначала перезапусти насос в зумпфе', 4.8);
              return;
            }
            if (interaction.heldItem && interaction.heldItem.isCassette) {
              interaction.consumeHeldItem();
              holeObj.cassettePlaced = true;
              holeObj.cassetteRim.visible = true;
              AUDIO.pickup();
              const left = block4.holes.filter((x) => !x.cassettePlaced).length;
              interaction.dialogue.showThought(
                left > 0
                  ? `Кассета опущена в скважину №${holeObj.num}. Осталось заложить: ${left}.`
                  : 'Все шесть кассет на месте. Включай подачу эмульсии на сервисной цистерне.'
              );
              updateBlock4Objective();
              return;
            }
            interaction.dialogue.showThought('По регламенту в бытовке сюда опускают тяжёлую кассету (7 кг). Ящики стоят на поддонах у заезда на террасу со стороны ЭКГ.', 5.0);
            return;
          }

          if (!holeObj.gelPoured) {
            if (levelState.isSumpFlooded()) {
              interaction.dialogue.showThought('В скважинах стоит грунтовая вода — сначала перезапусти насос в зумпфе', 4.8);
              return;
            }
            if (!block4.tankPumpOn) {
              interaction.dialogue.showThought('Подача эмульсионного геля отключена. Сначала запусти насос на сервисной цистерне по регламенту.', 4.8);
              return;
            }
            return;
          }

          if (!holeObj.backfilled) {
            if (!interaction.inventory.hasItem('shovel')) {
              interaction.dialogue.showThought('По регламенту залитые лунки засыпают забойкой. Лопата прислонена к куче шлама у скважины №1.', 4.8);
              return;
            }
            return;
          }

          if (!holeObj.wired) {
            if (levelState.isSumpFlooded()) {
              interaction.dialogue.showThought('В зумпфе стоит грунтовая вода — нижний кабель подтоплен. Сначала перезапусти насос.', 4.8);
              return;
            }
            if (!levelState.shiftState.drumPickedUp) {
              interaction.dialogue.showThought('Нечем вязать схему — забери кабельный барабан со дна осушенного зумпфа.', 4.8);
              return;
            }
            if (!block4.holes.every((x) => x.backfilled)) {
              interaction.dialogue.showThought('По регламенту в бытовке сначала заканчивают забойку всех шести скважин, а потом вяжут общую схему.', 5.0);
              return;
            }
            const prevNum = block4.wiredSequence.length > 0
              ? block4.wiredSequence[block4.wiredSequence.length - 1]
              : null;
            block4.wiredSequence.push(holeObj.num);
            holeObj.wired = true;
            holeObj.spliceSleeveMesh.visible = true;
            AUDIO.wireSplice();
            if (prevNum !== null) {
              const prevHole = block4.holes.find((x) => x.num === prevNum);
              if (prevHole) {
                block4.wireMeshes.push(layGroundWireSegment(prevHole.x, prevHole.z, holeObj.x, holeObj.z));
              }
            }
            if (block4.wiredSequence.length < 6) {
              interaction.dialogue.showThought(`Скважина №${holeObj.num} подключена (${block4.wiredSequence.join('-')}).`);
            } else {
              interaction.dialogue.showThought(
                `Цепь блока №4 собрана (${block4.wiredSequence.join('-')}). Протяни магистраль от этой лунки или подключи клемму на стене поста наблюдения.`,
                5.5
              );
              updateBlock4Objective();
            }
            return;
          }

          if (block4.wiredSequence.length === 6 && !block4.trunkConnected) {
            block4.connectTrunkLine();
            return;
          }

          interaction.dialogue.showThought(`Скважина №${holeObj.num} полностью снаряжена и включена в магистраль.`);
        }
      });

      holeObj.entry = holeEntry;
      boreholes.push(holeObj);
    }
    levelState.boreholes = boreholes;
    block4.holes = boreholes;

    // Лопата на поясе (слоты 1-4) — прислонена к куче шлама у скважины №1
    const shovX = -20.55;
    const shovZ = -14.85;
    const shovY = getQuarryHeight(shovX, shovZ);
    const shovelGroup = new THREE.Group();
    shovelGroup.position.set(shovX, shovY, shovZ);
    shovelGroup.rotation.set(0.24, 0.62, -0.35);
    scene.add(shovelGroup);

    const shovHandle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.022, 0.024, 1.18, 6),
      makeMat(localTex.wood, 1, 1, 0x9c8970)
    );
    shovHandle.position.y = 0.72;
    const shovBlade = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.28, 0.025),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x626a6d)
    );
    shovBlade.position.y = 0.14;
    shovelGroup.add(shovHandle, shovBlade);

    const shovelEntry = interaction.register({
      type: 'trigger',
      label: 'ВЗЯТЬ ЛОПАТУ',
      mesh: shovelGroup,
      hitMeshes: [shovHandle, shovBlade],
      onTrigger: () => {
        if (block4.shovelTaken) return;
        const slot = interaction.inventory.storeItem({
          id: 'shovel',
          type: 'tool',
          label: 'ЛОПАТА'
        });
        if (slot === -1) {
          interaction.inventory.slots[2] = { id: 'shovel', type: 'tool', label: 'ЛОПАТА' };
          interaction.inventory.showHUD(2.5);
        }
        block4.shovelTaken = true;
        shovelGroup.visible = false;
        shovelEntry.disabled = true;
        AUDIO.pickup();
        if (callbacks.onProgressChanged) callbacks.onProgressChanged();
        interaction.dialogue.showThought('Совковая лопата закреплена на поясе — пригодится для забойки скважин.');
      }
    });

    // Физический 3D-шланг подачи геля (протягивается от цистерны к активно заливаемой скважине) и тянущийся 3D-кабель при размотке
    {
      const SEG_COUNT = 12;
      const segUnitGeo = new THREE.CylinderGeometry(1, 1, 1, 5);
      const hoseMatLive = makeMat(localTex.tireRubber, 2, 1, 0x222628);
      const gelHoseGroup = new THREE.Group();
      gelHoseGroup.visible = false;
      scene.add(gelHoseGroup);
      const gelHoseSegs = [];
      for (let i = 0; i < SEG_COUNT; i++) {
        const m = new THREE.Mesh(segUnitGeo, hoseMatLive);
        gelHoseGroup.add(m);
        gelHoseSegs.push(m);
      }

      const trailCableGroup = new THREE.Group();
      trailCableGroup.visible = false;
      scene.add(trailCableGroup);
      const trailCableSegs = [];
      for (let i = 0; i < SEG_COUNT; i++) {
        const m = new THREE.Mesh(segUnitGeo, wireMat);
        trailCableGroup.add(m);
        trailCableSegs.push(m);
      }

      const upAxis = new THREE.Vector3(0, 1, 0);
      const segA = new THREE.Vector3();
      const segB = new THREE.Vector3();
      const segDir = new THREE.Vector3();
      const segMid = new THREE.Vector3();
      let hoseVibTime = 0;

      function orientSegment(mesh, a, b, radius) {
        segDir.subVectors(b, a);
        const len = segDir.length();
        if (len < 0.0005) {
          mesh.visible = false;
          return;
        }
        mesh.visible = true;
        segMid.addVectors(a, b).multiplyScalar(0.5);
        mesh.position.copy(segMid);
        mesh.scale.set(radius, len, radius);
        mesh.quaternion.setFromUnitVectors(upAxis, segDir.divideScalar(len));
      }

      levelState.isWiringModeActive = () => (
        block4.sirenStage < 3 &&
        levelState.shiftState.drumPickedUp &&
        block4.holes.every((x) => x.backfilled) &&
        !block4.trunkConnected
      );

      levelUpdaters.push((dt, playerPos) => {
        // 1) Активный 3D-шланг подачи эмульсионного геля от цистерны к скважине
        const activeHole = block4.activeGelHole;
        const holdingGel = interaction.getActiveHoldTool && interaction.getActiveHoldTool() === 'gel';
        if (activeHole && holdingGel && levelState.tankManifoldPos) {
          gelHoseGroup.visible = true;
          hoseVibTime += dt * 26.0;
          const p0 = levelState.tankManifoldPos;
          const endX = activeHole.x;
          const endY = activeHole.y + 0.34;
          const endZ = activeHole.z;
          for (let i = 0; i < SEG_COUNT; i++) {
            const t0 = i / SEG_COUNT;
            const t1 = (i + 1) / SEG_COUNT;
            const samplePt = (t, out) => {
              const x = THREE.MathUtils.lerp(p0.x, endX, t);
              const z = THREE.MathUtils.lerp(p0.z, endZ, t);
              const ground = getQuarryHeight(x, z);
              const sag = Math.sin(t * Math.PI);
              const yLin = THREE.MathUtils.lerp(p0.y, endY, t);
              const yFloor = Math.max(ground + 0.09, yLin - sag * 1.15);
              const vib = Math.sin(hoseVibTime + t * 9.0) * 0.015 * sag;
              out.set(x + vib, yFloor + Math.cos(hoseVibTime * 1.3 + t * 7.0) * 0.012 * sag, z);
            };
            samplePt(t0, segA);
            samplePt(t1, segB);
            orientSegment(gelHoseSegs[i], segA, segB, 0.048);
          }
        } else {
          gelHoseGroup.visible = false;
          if (!holdingGel) block4.activeGelHole = null;
        }

        // 2) Живой 3D-провод от последней скоммутированной скважины к игроку до подключения магистрали
        if (playerPos && block4.wiredSequence.length >= 1 && !block4.trunkConnected && block4.sirenStage < 3) {
          const lastNum = block4.wiredSequence[block4.wiredSequence.length - 1];
          const lastHole = block4.holes.find((x) => x.num === lastNum);
          if (lastHole) {
            trailCableGroup.visible = true;
            const sx = lastHole.x + 0.16;
            const sy = lastHole.y + 0.34;
            const sz = lastHole.z + 0.12;
            const px = playerPos.x;
            const py = playerPos.y + 1.05;
            const pz = playerPos.z;
            for (let i = 0; i < SEG_COUNT; i++) {
              const t0 = i / SEG_COUNT;
              const t1 = (i + 1) / SEG_COUNT;
              const sampleCable = (t, out) => {
                const x = THREE.MathUtils.lerp(sx, px, t);
                const z = THREE.MathUtils.lerp(sz, pz, t);
                const gY = getQuarryHeight(x, z) + 0.055;
                // Первые 75% пути кабель стелется по грунту, последние 25% поднимается к катушке в руке
                const lift = smoothstep(0.72, 1.0, t);
                const y = THREE.MathUtils.lerp(gY, py, lift) + (1 - lift) * Math.sin(t * Math.PI) * 0.04;
                out.set(x, y, z);
              };
              sampleCable(t0, segA);
              sampleCable(t1, segB);
              orientSegment(trailCableSegs[i], segA, segB, 0.020);
            }
          } else {
            trailCableGroup.visible = false;
          }
        } else {
          trailCableGroup.visible = false;
        }
      });
    }

    // Приземлённый обрыв цепи у скважины №4: разошедшаяся жёлто-оранжевая муфта и выскользнувшие жилы (без камня и ленты)
    const brkX = -18.55;
    const brkZ = -19.15;
    const brkY = getQuarryHeight(brkX, brkZ);
    const cableBreakGroup = new THREE.Group();
    cableBreakGroup.position.set(brkX, brkY, brkZ);
    cableBreakGroup.visible = false;
    scene.add(cableBreakGroup);

    const copperMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xc97d42 }));

    const cutWireA = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.56, 5), wireMat);
    cutWireA.rotation.z = Math.PI / 2;
    cutWireA.rotation.y = 0.22;
    cutWireA.position.set(-0.34, 0.04, 0.04);

    const cutWireB = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.54, 5), wireMat);
    cutWireB.rotation.z = Math.PI / 2;
    cutWireB.rotation.y = -0.28;
    cutWireB.position.set(0.35, 0.04, -0.03);

    // Оголённые медные концы жил
    const copperTipA = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 5), copperMat);
    copperTipA.rotation.z = Math.PI / 2;
    copperTipA.position.set(-0.06, 0.045, 0.02);
    const copperTipB = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.09, 5), copperMat);
    copperTipB.rotation.z = Math.PI / 2;
    copperTipB.position.set(0.07, 0.045, -0.01);

    // Разошедшаяся надвое жёлто-оранжевая соединительная муфта
    const sleeveHalfA = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.14, 7), spliceMat);
    sleeveHalfA.rotation.z = Math.PI / 2;
    sleeveHalfA.rotation.y = 0.22;
    sleeveHalfA.position.set(-0.14, 0.055, 0.03);

    const sleeveHalfB = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.044, 0.14, 7), spliceMat);
    sleeveHalfB.rotation.z = Math.PI / 2;
    sleeveHalfB.rotation.y = -0.30;
    sleeveHalfB.position.set(0.16, 0.055, -0.02);

    // Невидимый удобный хитбокс для наведения на муфту
    const breakHitBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.35, 0.45),
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.0, depthWrite: false })
    );
    breakHitBox.position.set(0, 0.14, 0);

    cableBreakGroup.add(cutWireA, cutWireB, copperTipA, copperTipB, sleeveHalfA, sleeveHalfB, breakHitBox);

    let spliceTickAccum = 0;
    let breakSeenThoughtShown = false;
    const cableBreakEntry = interaction.register({
      type: 'trigger',
      label: 'СКРУТИТЬ МУФТУ · СКВАЖИНА №4',
      mesh: cableBreakGroup,
      hitMeshes: [breakHitBox, sleeveHalfA, sleeveHalfB, cutWireA, cutWireB],
      disabled: true,
      silentTrigger: true,
      getHoldConfig: () => ({
        duration: 3.0,
        label: 'СКРУТКА ЖИЛ · №4',
        onTick: (dt) => {
          spliceTickAccum += dt;
          if (spliceTickAccum >= 0.48) {
            spliceTickAccum = 0;
            AUDIO.wireSplice();
          }
        },
        onComplete: () => {
          spliceTickAccum = 0;
          block4.cableBreakFixed = true;
          cableBreakGroup.visible = false;
          cableBreakEntry.disabled = true;
          AUDIO.wireSplice();
          interaction.dialogue.showThought(
            'Жилы скрутил, муфту обжал обратно. Можно возвращаться в пост и проверять цепь.',
            4.8
          );
          setObjective('ВЕРНУТЬСЯ В ПОСТ НАБЛЮДЕНИЯ И ПРОВЕРИТЬ ЦЕПЬ', 5.0);
        }
      }),
      onTrigger: () => {}
    });

    levelUpdaters.push((_dt, playerPos) => {
      if (block4.cableBreakTriggered && !block4.cableBreakFixed && !breakSeenThoughtShown && playerPos) {
        if (Math.hypot(playerPos.x - brkX, playerPos.z - brkZ) < 5.5) {
          breakSeenThoughtShown = true;
          interaction.dialogue.showThought('На четвёртой муфта разошлась. Надо заново скрутить жилы.', 4.6);
        }
      }
    });

    block4.cableBreakGroup = cableBreakGroup;
    block4.cableBreakEntry = cableBreakEntry;
    block4.triggerCableBreak = () => {
      if (block4.cableBreakTriggered) return;
      block4.cableBreakTriggered = true;
      cableBreakGroup.visible = true;
      cableBreakEntry.disabled = false;
    };

    // Массивный строго НЕПРОЗРАЧНЫЙ каменный завал (высота 3–4 м) на месте 6 скважин + разбросанные обломки с коллизией
    const rubbleGroup = new THREE.Group();
    rubbleGroup.visible = false;
    scene.add(rubbleGroup);
    const rubbleColliders = [];
    const rubbleMatDark = makeMat(TEXTURES.quarryRock, 2, 2, 0x4f5559, { flatShading: true, transparent: false, opacity: 1.0, depthWrite: true });
    const rubbleMatRust = makeMat(TEXTURES.quarryRock, 2, 2, 0x625a52, { flatShading: true, transparent: false, opacity: 1.0, depthWrite: true });
    const rubbleMatLight = makeMat(TEXTURES.quarryRock, 2, 2, 0x6c7378, { flatShading: true, transparent: false, opacity: 1.0, depthWrite: true });
    const rubbleMats = [rubbleMatDark, rubbleMatRust, rubbleMatLight];

    // 1) Плотный купол развала кварцита (42 угловатые глыбы, высота до 3.8–4.1 м над центром блока)
    const centerRX = -16.0;
    const centerRZ = -17.6;
    for (let i = 0; i < 42; i++) {
      const ring = i < 10 ? 0 : (i < 24 ? 1 : 2);
      const ang = (i * 2.39996) % TWO_PI;
      const radX = ring === 0 ? (0.4 + (i % 4) * 0.65) : (ring === 1 ? (2.2 + (i % 5) * 0.55) : (4.0 + (i % 6) * 0.48));
      const radZ = ring === 0 ? (0.3 + (i % 3) * 0.55) : (ring === 1 ? (1.5 + (i % 4) * 0.45) : (2.7 + (i % 5) * 0.42));
      const rx = centerRX + Math.cos(ang) * radX;
      const rz = centerRZ + Math.sin(ang) * radZ;
      const ry = getQuarryHeight(rx, rz);
      const hLift = ring === 0 ? (2.35 + (i % 3) * 0.42) : (ring === 1 ? (1.25 + (i % 4) * 0.30) : (0.38 + (i % 3) * 0.25));
      const sizeR = ring === 0 ? (1.45 + (i % 3) * 0.28) : (ring === 1 ? (1.25 + (i % 3) * 0.26) : (0.95 + (i % 4) * 0.24));

      const rockGeo = deformGeometry(new THREE.DodecahedronGeometry(sizeR, 0), (v) => {
        const n = 0.80 + 0.32 * Math.abs(Math.sin(v.x * 2.9 + i) * Math.cos(v.z * 3.1 - i));
        v.x *= 1.18 * n;
        v.y *= (ring === 0 ? 0.96 : 0.78) * n;
        v.z *= 1.08 * n;
        if (v.y < -0.2) v.y -= 0.75; // глубокая посадка без висячих краёв
      });
      const rMesh = new THREE.Mesh(rockGeo, rubbleMats[i % 3]);
      rMesh.position.set(rx, ry + hLift, rz);
      rMesh.rotation.set(i * 0.37, i * 1.13, i * 0.21);
      rMesh.castShadow = true;
      rMesh.receiveShadow = true;
      rubbleGroup.add(rMesh);
    }

    // Ступенчатые коллайдеры завала (игрок может взбираться по камням и перелезать через вершину или обходить вокруг)
    const rubbleBoxSpecs = [
      // Нижняя ступень по периметру (высота ~0.95–1.15 м — удобно подтягиваться)
      [-20.8, -17.6, 2.2, 1.15, 5.2],
      [-11.2, -17.6, 2.2, 1.15, 5.2],
      [-16.0, -14.2, 8.2, 1.05, 2.2],
      [-16.0, -21.0, 8.2, 1.10, 2.2],
      // Средняя ступень (высота ~2.1–2.3 м)
      [-18.6, -17.6, 2.4, 2.25, 4.0],
      [-13.4, -17.6, 2.4, 2.25, 4.0],
      [-16.0, -15.7, 5.2, 2.15, 1.9],
      [-16.0, -19.5, 5.2, 2.20, 1.9],
      // Верхний гребень завала (высота ~3.35–3.75 м)
      [-16.0, -17.6, 3.8, 3.55, 2.6],
      [-16.6, -17.2, 2.1, 3.85, 1.7]
    ];
    for (const [bx, bz, bw, bh, bl] of rubbleBoxSpecs) {
      const by = getQuarryHeight(bx, bz);
      const box = world.addBoxFromCenter(bx, by + bh * 0.5 - 0.15, bz, bw, bh + 0.3, bl, 'concrete');
      box.enabled = false;
      rubbleColliders.push(box);
    }

    // 2) Разбросанные после взрыва обломки камней по террасе и дну карьера (в стороне от траектории БелАЗов)
    const debrisCoords = [
      [-18.5, -11.4, 0.72], [-14.2, -11.0, 0.85], [-9.6, -10.8, 0.65], [-23.4, -15.2, 0.78],
      [-21.2, -9.2, 0.62], [-16.8, -7.8, 0.75], [-10.5, -6.2, 0.68], [-5.4, -12.4, 0.82],
      [-2.2, -16.8, 0.90], [-1.5, -8.5, 0.70], [-19.4, -3.5, 0.66], [-13.5, -1.2, 0.58],
      [-29.5, -12.2, 0.76], [-33.0, -7.5, 0.68], [-39.0, -3.2, 0.62], [-37.5, 3.8, 0.55],
      [-43.2, 1.2, 0.52], [-44.0, 7.6, 0.48], [2.5, -4.5, 0.72], [11.5, -3.2, 0.68],
      [16.2, 10.5, 0.74], [24.0, 12.2, 0.65]
    ];
    for (let i = 0; i < debrisCoords.length; i++) {
      const [dx, dz, rad] = debrisCoords[i];
      const dy = getQuarryHeight(dx, dz);
      const dGeo = deformGeometry(new THREE.DodecahedronGeometry(rad, 0), (v) => {
        v.x *= 1.15;
        v.y *= 0.68;
        v.z *= 0.95;
        if (v.y < -0.1) v.y -= 0.35;
      });
      const dMesh = new THREE.Mesh(dGeo, rubbleMats[(i + 1) % 3]);
      dMesh.position.set(dx, dy + rad * 0.25, dz);
      dMesh.rotation.set(i * 0.5, i * 1.4, i * 0.3);
      dMesh.castShadow = true;
      dMesh.receiveShadow = true;
      rubbleGroup.add(dMesh);
      if (rad >= 0.70) {
        const cBox = world.addBoxFromCenter(dx, dy + rad * 0.35, dz, rad * 1.45, rad * 0.95, rad * 1.35, 'concrete');
        cBox.enabled = false;
        rubbleColliders.push(cBox);
      }
    }

    block4.rubbleGroup = rubbleGroup;
    block4.rubbleColliders = rubbleColliders;

    // Статические деревянные ящики со снабжением на краю террасы
    const crateMat = makeMat(localTex.wood, 1, 1);
    const strapMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x323638);

    function addWoodenCrate(cx, cz, w, h, l, rotY = 0) {
      const cy = getQuarryHeight(cx, cz);
      const cg = new THREE.Group();
      cg.position.set(cx, cy, cz);
      cg.rotation.y = rotY;
      const body = new THREE.Mesh(new THREE.BoxGeometry(w, h + 0.3, l), crateMat);
      body.position.y = h * 0.5 - 0.15;
      body.castShadow = true;
      body.receiveShadow = true;
      const band1 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.09, l + 0.03), strapMat);
      band1.position.y = h - 0.12;
      const band2 = new THREE.Mesh(new THREE.BoxGeometry(w + 0.03, 0.09, l + 0.03), strapMat);
      band2.position.y = 0.16;
      cg.add(body, band1, band2);
      scene.add(cg);
      world.staticMeshes.push(body);
      world.addBoxFromCenter(cx, cy + h * 0.5, cz, Math.max(w, l), h, Math.max(w, l), 'concrete');
    }

    addWoodenCrate(-22.4, -15.8, 1.35, 0.85, 0.92, 0.12);
    addWoodenCrate(-22.8, -17.3, 1.25, 0.78, 0.88, -0.08);
    addWoodenCrate(-22.3, -19.2, 1.15, 0.90, 1.15, 0.25);

    // 6 тяжёлых переносных кассет Блока №4 (7 кг каждая) на поддонах у заезда на террасу со стороны ЭКГ
    const palletCoords = [
      [-14.2, 4.4],
      [-11.9, 4.6]
    ];
    for (const [px, pz] of palletCoords) {
      const py = getQuarryHeight(px, pz);
      const pal = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.16, 1.3), crateMat);
      pal.position.set(px, py + 0.06, pz);
      pal.receiveShadow = true;
      scene.add(pal);
      world.staticMeshes.push(pal);
    }

    const cassetteSpots = [
      [-14.75, 4.15],
      [-14.15, 4.15],
      [-13.55, 4.15],
      [-12.45, 4.35],
      [-11.85, 4.35],
      [-11.25, 4.35]
    ];
    const hazBandMat = makeMat(TEXTURES.hazard, 2, 1);
    for (let i = 0; i < cassetteSpots.length; i++) {
      const [cx, cz] = cassetteSpots[i];
      const cy = getQuarryHeight(cx, cz);
      const casGroup = new THREE.Group();
      casGroup.position.set(cx, cy + 0.30, cz);
      casGroup.rotation.y = (i % 2 ? 0.08 : -0.06);
      const casBody = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.30, 0.34), crateMat);
      casBody.castShadow = true;
      const casBand = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.075, 0.36), hazBandMat);
      casGroup.add(casBody, casBand);
      scene.add(casGroup);

      interaction.register({
        type: 'pickup',
        id: `cassette_${i + 1}`,
        isCassette: true,
        label: 'КАССЕТА БЛОКА №4 (7 КГ)',
        mesh: casGroup,
        hitMeshes: [casBody, casBand],
        mass: 7.0,
        radius: 0.22,
        canStore: false
      });
    }
  }

  // === 10. БЕТОННЫЙ ПОСТ НАБЛЮДЕНИЯ (УКРЫТИЕ) В ~52 М ОТ СКВАЖИН НА УСТУПЕ +9 М ===
  {
    const bX = 36.5;
    const bZ = -8.0;
    const bGroundY = Math.max(
      getQuarryHeight(bX - 2.0, bZ),
      getQuarryHeight(bX + 2.0, bZ),
      getQuarryHeight(bX, bZ - 2.0),
      getQuarryHeight(bX, bZ + 2.0)
    );
    const bFloorTopY = bGroundY + 0.18;
    const bCeilBotY = bFloorTopY + 2.48;
    const bW = 4.4;
    const bL = 5.0;
    const bT = 0.52;
    const bDoorW = 1.16;
    const bDoorH = 2.18;

    const bunkerConcMat = makeMat(TEXTURES.concrete, 2, 2, 0x868c8e);
    const bunkerDarkConc = makeMat(TEXTURES.concrete, 2, 1, 0x6b7275);

    // Монолитный фундамент и пол (утоплен на 1.3 м в скалу)
    addSolidBox(bX, bFloorTopY - 0.74, bZ, bW + 0.6, 1.48, bL + 0.6, TEXTURES.concrete, 2, 2, 'concrete', 0x7a8082);

    // Порог перед восточной дверью (вровень с полом поста)
    addSolidBox(bX + bW * 0.5 + 0.55, bFloorTopY - 0.74, bZ, 1.1, 1.48, 1.8, TEXTURES.concrete, 1, 1, 'concrete', 0x808688);

    // Тяжелая бетонная плита перекрытия (потолок)
    addSolidBox(bX, bCeilBotY + 0.28, bZ, bW + 0.35, 0.56, bL + 0.35, TEXTURES.concrete, 2, 2, 'concrete', 0x7e8486);

    // Внешние скошенные бетонные контрфорсы (придают силуэту мощь бункера, без плоских коробок)
    for (const side of [-1, 1]) {
      const slopeWall = new THREE.Mesh(new THREE.BoxGeometry(bW + 0.6, 3.4, 0.75), bunkerDarkConc);
      slopeWall.position.set(bX, bFloorTopY + 0.95, bZ + side * (bL * 0.5 + 0.12));
      slopeWall.rotation.x = side * 0.22;
      slopeWall.castShadow = true;
      slopeWall.receiveShadow = true;
      scene.add(slopeWall);
    }
    const roofCap = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 3.3, 0.65, 4), bunkerDarkConc);
    roofCap.rotation.y = Math.PI / 4;
    roofCap.position.set(bX, bCeilBotY + 0.72, bZ);
    roofCap.scale.set(1.02, 1.0, 1.15);
    scene.add(roofCap);

    // Северная и южная сплошные стены поста (отдельные коллайдеры)
    addSolidBox(bX, bFloorTopY + 1.24, bZ - bL * 0.5 + bT * 0.5, bW, 2.48, bT, TEXTURES.concrete, 2, 1, 'concrete', 0x848a8c);
    addSolidBox(bX, bFloorTopY + 1.24, bZ + bL * 0.5 - bT * 0.5, bW, 2.48, bT, TEXTURES.concrete, 2, 1, 'concrete', 0x848a8c);

    // Западная стена (в сторону скважин) с узкой горизонтальной смотровой щелью на уровне глаз (1.32..1.80 м)
    const westX = bX - bW * 0.5 + bT * 0.5;
    addSolidBox(westX, bFloorTopY + 0.66, bZ, bT, 1.32, bL - bT * 2, TEXTURES.concrete, 2, 1, 'concrete', 0x848a8c);
    addSolidBox(westX, bFloorTopY + 2.14, bZ, bT, 0.68, bL - bT * 2, TEXTURES.concrete, 2, 0.5, 'concrete', 0x848a8c);
    // Боковые опоры по краям смотровой щели
    addSolidBox(westX, bFloorTopY + 1.56, bZ - 1.68, bT, 0.52, 0.62, TEXTURES.concrete, 1, 1, 'concrete', 0x7e8486);
    addSolidBox(westX, bFloorTopY + 1.56, bZ + 1.68, bT, 0.52, 0.62, TEXTURES.concrete, 1, 1, 'concrete', 0x7e8486);

    // Стальная окантовка и защитный козырек над смотровой щелью
    const slitSill = new THREE.Mesh(new THREE.BoxGeometry(bT + 0.16, 0.08, 2.85), makeMat(TEXTURES.rustMetal, 2, 1, 0x45494c));
    slitSill.position.set(westX - 0.04, bFloorTopY + 1.32, bZ);
    const slitVisor = new THREE.Mesh(new THREE.BoxGeometry(0.65, 0.12, 3.05), bunkerConcMat);
    slitVisor.position.set(westX - 0.35, bFloorTopY + 1.92, bZ);
    slitVisor.rotation.z = 0.22;
    scene.add(slitSill, slitVisor);

    // Восточная стена (противоположна скважинам) с дверным проемом
    const eastX = bX + bW * 0.5 - bT * 0.5;
    const bSideLen = (bL - bT * 2 - bDoorW) * 0.5;
    addSolidBox(eastX, bFloorTopY + 1.24, bZ - bDoorW * 0.5 - bSideLen * 0.5, bT, 2.48, bSideLen, TEXTURES.concrete, 1, 1, 'concrete', 0x848a8c);
    addSolidBox(eastX, bFloorTopY + 1.24, bZ + bDoorW * 0.5 + bSideLen * 0.5, bT, 2.48, bSideLen, TEXTURES.concrete, 1, 1, 'concrete', 0x848a8c);
    addSolidBox(eastX, bFloorTopY + bDoorH + (2.48 - bDoorH) * 0.5, bZ, bT, 2.48 - bDoorH, bDoorW, TEXTURES.concrete, 1, 0.5, 'concrete', 0x848a8c);

    addSign(['ПОСТ НАБЛЮДЕНИЯ', 'УКРЫТИЕ №1'], eastX + bT * 0.5 + 0.03, bFloorTopY + 2.15, bZ - 1.32, Math.PI / 2, 1.05, 0.52);

    // Тяжелая стальная дверь бункера на петлях (поворот 95°, отключает коллайдер)
    levelState.bunkerDoor = createHingedDoor({
      hingeX: bX + bW * 0.5 + 0.02,
      hingeY: bFloorTopY + 0.02,
      hingeZ: bZ - bDoorW * 0.5,
      width: bDoorW - 0.04,
      height: bDoorH - 0.04,
      thickness: 0.11,
      axis: 'z',
      openSign: 1,
      label: 'ДВЕРЬ ПОСТА',
      doorColor: 0x565e61,
      closedColliderBounds: {
        minX: eastX - 0.25,
        maxX: eastX + 0.30,
        minY: bFloorTopY,
        maxY: bFloorTopY + bDoorH,
        minZ: bZ - bDoorW * 0.5,
        maxZ: bZ + bDoorW * 0.5
      }
    });

    // Тусклая лампа внутри бункера
    const bLampMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 0.10, 0.16),
      applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xdcc98c }))
    );
    bLampMesh.position.set(bX, bCeilBotY - 0.06, bZ);
    scene.add(bLampMesh);

    const bunkerLight = new THREE.PointLight(0xd9c68a, 6.2, 8.8, 1.5);
    bunkerLight.position.set(bX, bCeilBotY - 0.25, bZ);
    scene.add(bunkerLight);

    // Внешняя клеммная коробка магистрали на западной стене поста наблюдения
    const termBox = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.38, 0.32),
      makeMat(TEXTURES.rustMetal, 1, 1, 0x454d4f)
    );
    termBox.position.set(westX - bT * 0.5 - 0.10, bFloorTopY + 1.15, bZ - 0.85);
    scene.add(termBox);
    interaction.register({
      type: 'trigger',
      label: () => (block4.trunkConnected ? 'КЛЕММА МАГИСТРАЛИ (ПОДКЛЮЧЕНА)' : 'ПОДКЛЮЧИТЬ МАГИСТРАЛЬ К ПОСТУ'),
      mesh: termBox,
      hitMeshes: [termBox],
      silentTrigger: true,
      onTrigger: () => block4.connectTrunkLine()
    });

    // Внутренний пульт управления отбойкой Блока №4 прямо под смотровой щелью
    const conX = westX + bT * 0.5 + 0.36;
    const conGroup = new THREE.Group();
    conGroup.position.set(conX, bFloorTopY, bZ);
    scene.add(conGroup);

    const conDesk = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.95, 2.25), makeMat(TEXTURES.rustMetal, 1, 1, 0x454b4d));
    conDesk.position.y = 0.475;
    const conTop = new THREE.Mesh(
      new THREE.PlaneGeometry(2.12, 0.62),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.consoleFace }))
    );
    conTop.position.set(0.06, 1.02, 0);
    conTop.rotation.order = 'YXZ';
    conTop.rotation.set(-Math.PI / 2 + 0.28, Math.PI / 2, 0);
    conGroup.add(conDesk, conTop);
    world.addBoxFromCenter(conX, bFloorTopY + 0.50, bZ, 0.72, 1.02, 2.28, 'metal');

    // Визуальные эффекты отбойки Блока №4 (вспышки 3→4→2→5→1→6 и стена пыли, видимые в смотровую щель)
    const b4FlashTex = makeLocalTexture((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 2, s * 0.5, s * 0.5, s * 0.48);
      g.addColorStop(0.0, 'rgba(255, 236, 175, 0.98)');
      g.addColorStop(0.35, 'rgba(240, 138, 42, 0.82)');
      g.addColorStop(0.75, 'rgba(170, 68, 20, 0.28)');
      g.addColorStop(1.0, 'rgba(110, 40, 12, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, 64);

    const b4DustTex = makeLocalTexture((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 4, s * 0.5, s * 0.5, s * 0.48);
      g.addColorStop(0.0, 'rgba(130, 126, 120, 0.92)');
      g.addColorStop(0.55, 'rgba(98, 96, 92, 0.70)');
      g.addColorStop(1.0, 'rgba(82, 82, 80, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, 64);

    const b4BlastLight = new THREE.PointLight(0xff9838, 0, 140, 1.3);
    b4BlastLight.position.set(-16.0, 9.5, -17.6);
    scene.add(b4BlastLight);

    const b4BlastState = {
      active: false,
      elapsed: 0,
      soundTriggered: false,
      pebblesTriggered: false,
      rubbleSwapped: false,
      doorUnlockedAfterBlast: false,
      doneThoughtShown: false,
      flashes: [],
      dusts: []
    };

    const postBlastFogState = {
      triggered: false,
      finished: false,
      timer: 0,
      duration: 25.0,
      particles: []
    };
    const baseFogColor = new THREE.Color(fogColor);
    const dustFogColor = new THREE.Color(0x838481);

    function applyBlastAftermath() {
      // 1. Включаем ступенчатые твёрдые коллайдеры массивного каменного завала
      if (block4.rubbleColliders) {
        for (const col of block4.rubbleColliders) {
          col.enabled = true;
        }
      }

      // 2. Следы взрывной волны по площадке дна: бочки, фонарь, прожектор, бытовка, СБШ, ЭКГ
      blastDamageRefs.porchDamaged = true;

      if (blastDamageRefs.barrels && blastDamageRefs.barrels.length > 0) {
        for (let i = 0; i < blastDamageRefs.barrels.length; i++) {
          const b = blastDamageRefs.barrels[i];
          if (!b || !b.group) continue;
          const dir = i === 0 ? 1 : -1;
          b.group.position.set(b.x + 0.55 * dir, b.y + 0.30, b.z + 0.38);
          b.group.rotation.set(0.18 * dir, 0.45 * i, Math.PI * 0.48 * dir);
          if (b.col) b.col.enabled = false;
        }
      }

      if (blastDamageRefs.floodPole) {
        blastDamageRefs.floodPole.rotation.z = -0.24;
        blastDamageRefs.floodPole.rotation.x = 0.14;
      }

      if (levelState.cabinDoor) {
        levelState.cabinDoor.open = true;
        levelState.cabinDoor.targetAngle = 0.62;
        levelState.cabinDoor.angle = 0.62;
        if (levelState.cabinDoor.pivot) {
          levelState.cabinDoor.pivot.rotation.y = 0.62;
          levelState.cabinDoor.pivot.rotation.z = 0.045;
        }
      }

      if (blastDamageRefs.cabinMessGroup) {
        blastDamageRefs.cabinMessGroup.visible = true;
      }

      if (blastDamageRefs.sbsGroup) {
        blastDamageRefs.sbsGroup.rotation.z = 0.065;
        blastDamageRefs.sbsGroup.rotation.x = -0.038;
      }
      if (blastDamageRefs.sbsBlueMat) {
        blastDamageRefs.sbsBlueMat.color.setHex(0x6d757a);
      }

      if (blastDamageRefs.ekgCabLight) {
        blastDamageRefs.ekgCabLight.intensity = 0;
      }
      if (blastDamageRefs.ekgCabGlassMat) {
        blastDamageRefs.ekgCabGlassMat.color.setHex(0x262b2e);
      }
    }

    function startPostBlastDustFog() {
      if (postBlastFogState.triggered) return;
      postBlastFogState.triggered = true;
      postBlastFogState.timer = 0;

      // 55 медленно оседающих пылевых облаков над дном карьера на ~25 сек
      for (let i = 0; i < 55; i++) {
        const shade = 0.78 + Math.random() * 0.24;
        const pMat = new THREE.SpriteMaterial({
          map: b4DustTex,
          color: new THREE.Color(0.62 * shade, 0.61 * shade, 0.59 * shade),
          transparent: true,
          opacity: 0,
          depthWrite: false
        });
        const spr = new THREE.Sprite(pMat);
        const px = -14.0 + (Math.random() - 0.5) * 68.0;
        const pz = -4.0 + (Math.random() - 0.5) * 70.0;
        const gy = getQuarryHeight(px, pz);
        const py = gy + 1.4 + Math.random() * 14.0;
        spr.position.set(px, py, pz);
        const sc = 4.5 + Math.random() * 7.5;
        spr.scale.set(sc * 1.25, sc * 0.85, 1);
        scene.add(spr);
        postBlastFogState.particles.push({
          spr,
          mat: pMat,
          vx: 0.45 + (Math.random() - 0.5) * 0.85,
          vy: -(0.14 + Math.random() * 0.24),
          vz: -0.25 + (Math.random() - 0.5) * 0.85,
          floorY: gy + 0.55,
          maxOpacity: 0.24 + Math.random() * 0.22
        });
      }
    }

    function startBlock4Blast() {
      if (b4BlastState.active || block4.sirenStage >= 3) return;
      block4.sirenStage = 3;
      if (levelState.pauseSumpForFinale) {
        levelState.pauseSumpForFinale();
      }
      // Дверь поста блокируется строго на время 6-секундной последовательности детонации
      if (levelState.bunkerDoor) {
        levelState.bunkerDoor.locked = true;
        levelState.bunkerDoor.lockMessage = 'Идёт отбойка — дверь поста заблокирована на 6 секунд.';
      }
      b4BlastState.active = true;
      b4BlastState.elapsed = 0;
      b4BlastState.soundTriggered = false;
      b4BlastState.pebblesTriggered = false;
      b4BlastState.rubbleSwapped = false;
      b4BlastState.doorUnlockedAfterBlast = false;
      b4BlastState.doneThoughtShown = false;
      b4BlastState.flashes = [];
      b4BlastState.dusts = [];

      // Цепочка вспышек строго в порядке схемы 3 -> 4 -> 2 -> 5 -> 1 -> 6 после 1.0 сек мёртвой тишины
      for (let i = 0; i < WIRING_ORDER.length; i++) {
        const holeNum = WIRING_ORDER[i];
        const h = block4.holes.find((x) => x.num === holeNum);
        if (!h) continue;
        const igniteAt = 1.0 + i * 0.16;

        const fMat = new THREE.SpriteMaterial({
          map: b4FlashTex,
          color: 0xffa848,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false
        });
        const fSpr = new THREE.Sprite(fMat);
        fSpr.position.set(h.x, h.y + 2.4, h.z);
        fSpr.visible = false;
        scene.add(fSpr);
        b4BlastState.flashes.push({ spr: fSpr, mat: fMat, igniteAt, duration: 0.42, maxScale: 16.5 });

        for (let p = 0; p < 6; p++) {
          const dMat = new THREE.SpriteMaterial({
            map: b4DustTex,
            color: 0x948e86,
            transparent: true,
            opacity: 0,
            depthWrite: false
          });
          const dSpr = new THREE.Sprite(dMat);
          dSpr.position.set(h.x + (Math.random() - 0.5) * 3.8, h.y + 0.8 + Math.random() * 1.6, h.z + (Math.random() - 0.5) * 3.8);
          dSpr.visible = false;
          scene.add(dSpr);
          b4BlastState.dusts.push({
            spr: dSpr,
            mat: dMat,
            spawnAt: igniteAt + 0.04 + p * 0.06,
            life: 10.5 + Math.random() * 3.5,
            vx: (Math.random() - 0.5) * 2.4,
            vy: 9.2 + Math.random() * 6.5,
            vz: (Math.random() - 0.5) * 2.4,
            baseScale: 5.5 + Math.random() * 3.5,
            growScale: 16.5 + Math.random() * 9.0
          });
        }
      }
      interaction.dialogue.showThought('...', 1.0);
    }

    function activatePostBlastEmptyQuarry() {
      if (block4.postBlastEmpty) return;
      block4.postBlastEmpty = true;
      levelState.roadUnlocked = true;

      // Все три NPC исчезают (бытовка, СБШ, ЭКГ пустеют)
      if (levelState.npcs) {
        for (const npc of levelState.npcs) {
          if (npc.group) npc.group.visible = false;
          if (npc.collider) npc.collider.enabled = false;
          if (npc.entry) npc.entry.disabled = true;
        }
      }

      // На столе бытовки появляется ещё дымящаяся кружка
      if (levelState.showSteamingMug) {
        levelState.showSteamingMug();
      }

      interaction.dialogue.showThought(
        'Третий сигнал прошёл — отбой. Дверь поста разблокирована, но по карьеру разлилась странная тишина. Надо вернуться к бытовке и подниматься наверх.',
        6.2
      );
      setObjective('ПОДНЯТЬСЯ НА ПОВЕРХНОСТЬ КАРЬЕРА', 5.5);
    }

    const consoleSwitchData = [];
    const switchDefs = [
      {
        tz: -0.82,
        label: () => 'ПРОВЕРКА ЦЕПИ',
        onTrigger: () => {
          const check = evaluateBunkerCheck({
            sumpFlooded: levelState.isSumpFlooded(),
            allBackfilled: block4.holes.every((x) => x.backfilled),
            wiredSequence: block4.wiredSequence,
            trunkConnected: block4.trunkConnected,
            cableBreakTriggered: block4.cableBreakTriggered,
            cableBreakFixed: block4.cableBreakFixed
          });
          if (check.code === 'flooded') {
            block4.circuitReady = false;
            AUDIO.breakerTrip();
            interaction.dialogue.showThought(check.message, 5.2);
          } else if (check.code === 'incomplete' || check.code === 'no_trunk') {
            block4.circuitReady = false;
            AUDIO.switchClick();
            interaction.dialogue.showThought(check.message, 5.4);
          } else if (check.code === 'wrong_order') {
            block4.circuitReady = false;
            AUDIO.breakerTrip();
            interaction.dialogue.showThought(check.message, 5.6);
          } else if (check.code === 'break_triggered') {
            block4.circuitReady = false;
            block4.triggerCableBreak();
            AUDIO.sirenSignal('alarm');
            interaction.dialogue.showThought(check.message, 5.8);
            setObjective('УСТРАНИТЬ ОБРЫВ КАБЕЛЯ У СКВАЖИНЫ №4', 5.0);
          } else if (check.code === 'break_unfixed') {
            block4.circuitReady = false;
            AUDIO.breakerTrip();
            interaction.dialogue.showThought(check.message, 4.8);
          } else {
            block4.circuitReady = true;
            if (levelState.pauseSumpForFinale) {
              levelState.pauseSumpForFinale();
            }
            AUDIO.switchClick();
            interaction.dialogue.showThought(`${check.message} Закрой тяжёлую стальную дверь поста и подай 1-й предупредительный сигнал.`, 5.2);
            setObjective('ЗАКРЫТЬ ДВЕРЬ ПОСТА И ДАТЬ 3 СИГНАЛА ОТБОЙКИ', 5.0);
          }
        }
      },
      {
        tz: -0.41,
        label: () => 'СБРОС СХЕМЫ',
        onTrigger: () => {
          if (block4.sirenStage >= 3) {
            interaction.dialogue.showThought('Отбойка уже выполнена.');
            return;
          }
          block4.clearWiring();
          AUDIO.switchClick();
          interaction.dialogue.showThought('Схема подключения блока №4 сброшена. Можно перевязать скважины в порядке 3-4-2-5-1-6.');
        }
      },
      {
        tz: 0.0,
        label: () => '1-Й СИГНАЛ (ПРЕДУПРЕДИТЕЛЬНЫЙ)',
        onTrigger: () => {
          if (!block4.circuitReady) {
            interaction.dialogue.showThought('Сначала проверь сопротивление цепи на пульте.');
            return;
          }
          if (levelState.bunkerDoor && levelState.bunkerDoor.isOpen) {
            interaction.dialogue.showThought('Сначала закрой тяжёлую стальную дверь поста наблюдения.');
            return;
          }
          if (block4.sirenStage >= 1) {
            interaction.dialogue.showThought('Первый предупредительный сигнал уже подан.');
            return;
          }
          block4.sirenStage = 1;
          if (levelState.pauseSumpForFinale) {
            levelState.pauseSumpForFinale();
          }
          AUDIO.sirenSignal('warn1');
          interaction.dialogue.showThought('Первый предупредительный сигнал пошёл по карьеру. Давай второй — боевой.', 4.6);
        }
      },
      {
        tz: 0.41,
        label: () => '2-Й СИГНАЛ (БОЕВОЙ)',
        onTrigger: () => {
          if (block4.sirenStage < 1) {
            interaction.dialogue.showThought('По регламенту сначала подают 1-й предупредительный сигнал.');
            return;
          }
          if (levelState.bunkerDoor && levelState.bunkerDoor.isOpen) {
            interaction.dialogue.showThought('Сначала закрой тяжёлую стальную дверь поста.');
            return;
          }
          if (block4.sirenStage >= 2) {
            interaction.dialogue.showThought('Боевой сигнал подан. Смотри в смотровую щель и нажимай «ПУСК ОТБОЙКИ».');
            return;
          }
          block4.sirenStage = 2;
          if (levelState.pauseSumpForFinale) {
            levelState.pauseSumpForFinale();
          }
          AUDIO.sirenSignal('combat2');
          interaction.dialogue.showThought('Боевой сигнал дан. Смотри в щель на блок №4 и жми «ПУСК ОТБОЙКИ».', 5.2);
        }
      },
      {
        tz: 0.82,
        label: () => (block4.sirenStage < 3 ? 'ПУСК ОТБОЙКИ' : '3-Й СИГНАЛ (ОТБОЙ)'),
        onTrigger: () => {
          if (block4.sirenStage < 2) {
            interaction.dialogue.showThought('По регламенту пуск разрешён только после 1-го и 2-го сигналов сирены.');
            return;
          }
          if (block4.sirenStage === 2) {
            if (levelState.bunkerDoor && levelState.bunkerDoor.isOpen) {
              interaction.dialogue.showThought('Закрой стальную дверь поста перед пуском.');
              return;
            }
            AUDIO.switchClick();
            startBlock4Blast();
            return;
          }
          if (block4.sirenStage === 3) {
            if (b4BlastState.active && b4BlastState.elapsed < 3.6) {
              interaction.dialogue.showThought('Дождись, пока осядет волна и порода перестанет сыпаться на крышу.');
              return;
            }
            block4.sirenStage = 4;
            AUDIO.sirenSignal('allclear3');
            if (levelState.bunkerDoor) {
              levelState.bunkerDoor.locked = false;
            }
            b4BlastState.doorUnlockedAfterBlast = true;
            activatePostBlastEmptyQuarry();
            return;
          }
          interaction.dialogue.showThought('Смена на блоке №4 завершена. Поднимайся наверх карьера.');
        }
      }
    ];

    for (let i = 0; i < switchDefs.length; i++) {
      const def = switchDefs[i];
      const swPivot = new THREE.Group();
      swPivot.position.set(0.18, 0.99, def.tz);
      const swStem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.018, 0.022, 0.14, 6),
        makeMat(TEXTURES.rustMetal, 1, 1, i === 4 ? 0xc86442 : 0xb8bec0)
      );
      swStem.position.y = 0.06;
      swPivot.add(swStem);
      conGroup.add(swPivot);

      const ledMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0x423a2c }));
      const led = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 5), ledMat);
      led.position.set(-0.08, 1.04, def.tz);
      conGroup.add(led);

      interaction.register({
        type: 'trigger',
        label: def.label,
        mesh: swPivot,
        hitMeshes: [swStem, led],
        silentTrigger: true,
        onTrigger: def.onTrigger
      });
      consoleSwitchData.push({ pivot: swPivot, ledMat, angle: 0.45 });
    }

    levelUpdaters.push((dt, playerPos) => {
      // Состояние индикаторов и тумблеров пульта
      const states = [
        block4.circuitReady,
        false,
        block4.sirenStage >= 1,
        block4.sirenStage >= 2,
        block4.sirenStage >= 3
      ];
      for (let i = 0; i < consoleSwitchData.length; i++) {
        const sw = consoleSwitchData[i];
        sw.angle = THREE.MathUtils.lerp(sw.angle, states[i] ? -0.45 : 0.45, Math.min(1, dt * 10));
        sw.pivot.rotation.z = sw.angle;
        if (i === 0) {
          sw.ledMat.color.setHex(block4.circuitReady ? 0x52c86a : (block4.cableBreakTriggered && !block4.cableBreakFixed ? 0xd9382c : 0x423a2c));
        } else if (i === 2) {
          sw.ledMat.color.setHex(block4.sirenStage >= 1 ? 0xd99038 : 0x423a2c);
        } else if (i === 3) {
          sw.ledMat.color.setHex(block4.sirenStage >= 2 ? 0xe04832 : 0x423a2c);
        } else if (i === 4) {
          sw.ledMat.color.setHex(block4.sirenStage >= 4 ? 0x52c86a : (block4.sirenStage >= 2 ? 0xe08a34 : 0x423a2c));
        }
      }

      // Анимация каскадной отбойки Блока №4 (3 -> 4 -> 2 -> 5 -> 1 -> 6)
      if (b4BlastState.active) {
        b4BlastState.elapsed += dt;

        if (!b4BlastState.soundTriggered && b4BlastState.elapsed >= 1.0) {
          b4BlastState.soundTriggered = true;
          AUDIO.block4BlastCascade();
          if (callbacks.onCameraShake) {
            callbacks.onCameraShake(0.085, 2.8);
          }
        }
        if (!b4BlastState.rubbleSwapped && b4BlastState.elapsed >= 1.55) {
          b4BlastState.rubbleSwapped = true;
          for (const h of block4.holes) h.group.visible = false;
          for (const wm of block4.wireMeshes) wm.visible = false;
          if (block4.trunkMesh) block4.trunkMesh.visible = false;
          if (block4.rubbleGroup) block4.rubbleGroup.visible = true;
          applyBlastAftermath();
        }
        if (!b4BlastState.pebblesTriggered && b4BlastState.elapsed >= 2.35) {
          b4BlastState.pebblesTriggered = true;
          AUDIO.roofPebbleClatter();
        }
        if (!b4BlastState.doneThoughtShown && b4BlastState.elapsed >= 4.2) {
          b4BlastState.doneThoughtShown = true;
          interaction.dialogue.showThought('Блок №4 отработал чисто. Подай 3-й сигнал (отбой) на пульте, чтобы закрыть смену на горизонте.', 5.4);
        }
        if (!b4BlastState.doorUnlockedAfterBlast && b4BlastState.elapsed >= 6.0) {
          b4BlastState.doorUnlockedAfterBlast = true;
          if (levelState.bunkerDoor) {
            levelState.bunkerDoor.locked = false;
          }
          AUDIO.switchClick();
        }

        let peakLight = 0;
        let alive = false;
        for (const f of b4BlastState.flashes) {
          const lt = b4BlastState.elapsed - f.igniteAt;
          if (lt < 0) {
            alive = true;
            continue;
          }
          if (lt <= f.duration) {
            alive = true;
            f.spr.visible = true;
            const k = lt / f.duration;
            const pulse = Math.sin(k * Math.PI);
            f.mat.opacity = pulse * 0.94;
            const sc = f.maxScale * (0.4 + 0.7 * Math.sin(k * Math.PI * 0.75));
            f.spr.scale.set(sc, sc * 0.85, 1);
            peakLight = Math.max(peakLight, pulse * 120);
          } else {
            f.spr.visible = false;
          }
        }
        for (const p of b4BlastState.dusts) {
          const lt = b4BlastState.elapsed - p.spawnAt;
          if (lt < 0) {
            alive = true;
            continue;
          }
          if (lt <= p.life) {
            alive = true;
            p.spr.visible = true;
            const k = lt / p.life;
            p.spr.position.x += p.vx * dt;
            p.spr.position.y += p.vy * dt;
            p.spr.position.z += p.vz * dt;
            p.vy = THREE.MathUtils.lerp(p.vy, -1.2, Math.min(1, dt * 0.65));
            const sc = p.baseScale + p.growScale * Math.pow(k, 0.55);
            p.spr.scale.set(sc * 1.2, sc * 0.95, 1);
            const fadeIn = Math.min(1, lt / 0.4);
            const fadeOut = 1.0 - smoothstep(0.55, 1.0, k);
            p.mat.opacity = fadeIn * fadeOut * 0.76;
          } else {
            p.spr.visible = false;
          }
        }
        b4BlastLight.intensity = peakLight;
        if (!alive && b4BlastState.elapsed > 6.2) {
          for (const f of b4BlastState.flashes) { scene.remove(f.spr); f.mat.dispose(); }
          for (const p of b4BlastState.dusts) { scene.remove(p.spr); p.mat.dispose(); }
          b4BlastState.flashes = [];
          b4BlastState.dusts = [];
          b4BlastState.active = false;
        }
      }

      // Плотный серый пылевой туман на 25 сек после выхода из поста наблюдения
      if (block4.sirenStage >= 3 && !postBlastFogState.triggered && playerPos) {
        const outsideBunker = (
          playerPos.x > bX + bW * 0.5 + 0.35 ||
          Math.abs(playerPos.z - bZ) > bL * 0.5 + 0.5 ||
          playerPos.x < bX - bW * 0.5 - 0.5
        );
        if (outsideBunker) {
          startPostBlastDustFog();
        }
      }
      if (postBlastFogState.triggered && !postBlastFogState.finished) {
        postBlastFogState.timer += dt;
        const t = postBlastFogState.timer;
        const dur = postBlastFogState.duration;
        const heightFade = playerPos ? (1.0 - smoothstep(18, 55, playerPos.y)) : 1.0;
        const rampIn = Math.min(1.0, t / 1.4);
        const fadeOut = 1.0 - smoothstep(dur * 0.38, dur, t);
        const dustAmount = Math.max(0, rampIn * fadeOut * heightFade);

        if (scene.fog) {
          scene.fog.density = 0.00205 + dustAmount * 0.00945;
          scene.fog.color.lerpColors(baseFogColor, dustFogColor, dustAmount * 0.82);
        }

        for (const p of postBlastFogState.particles) {
          p.spr.position.x += p.vx * dt;
          p.spr.position.z += p.vz * dt;
          p.spr.position.y = Math.max(p.floorY, p.spr.position.y + p.vy * dt);
          p.mat.opacity = p.maxOpacity * dustAmount;
          p.spr.visible = p.mat.opacity > 0.01;
        }

        if (t >= dur) {
          postBlastFogState.finished = true;
          if (scene.fog) {
            scene.fog.density = 0.00205;
            scene.fog.color.copy(baseFogColor);
          }
          for (const p of postBlastFogState.particles) {
            scene.remove(p.spr);
            p.mat.dispose();
          }
          postBlastFogState.particles = [];
        }
      }

      // Мысль при подходе к пустой бытовке или ЭКГ после отбойки
      if (block4.postBlastEmpty && !block4.emptyThoughtShown && playerPos) {
        const dCab = Math.hypot(playerPos.x - cabX, playerPos.z - cabZ);
        const dEkg = Math.hypot(playerPos.x - ekgX, playerPos.z - ekgZ);
        if (dCab < 10.5 || dEkg < 12.5) {
          block4.emptyThoughtShown = true;
          interaction.dialogue.showThought('Никого. Даже куртку не забрал. Надо подниматься наверх', 5.8);
        }
      }
    });

    levelState.bunkerConsole = {
      group: conGroup,
      startBlock4Blast,
      activatePostBlastEmptyQuarry
    };

    // Нацарапанная на южной внутренней стене бункера фраза (осмотр E)
    const grafMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.95),
      applyPS1Shader(new THREE.MeshLambertMaterial({ map: localTex.bunkerGraffiti }))
    );
    grafMesh.position.set(bX - 0.15, bFloorTopY + 1.52, bZ + bL * 0.5 - bT - 0.015);
    grafMesh.rotation.y = Math.PI;
    scene.add(grafMesh);

    interaction.register({
      type: 'inspect',
      label: 'НАДПИСЬ НА СТЕНЕ',
      mesh: grafMesh,
      hitMeshes: [grafMesh],
      inspectText: 'Нацарапано чем-то острым прямо по бетону: «Когда загремит — не закрывай глаза, так красивее».'
    });
  }

  // === 11. ТРИ ОРГАНИЧНЫХ PS1-NPC (В ТЯЖЕЛЫХ БУШЛАТАХ И КАСКАХ, С ДЫХАНИЕМ И ПОВОРОТОМ ГОЛОВЫ) ===
  function createWorkerNPC(cfg) {
    const {
      x, z, rotY,
      label,
    dialogueNodes,
    onDialogueClose = null,
    coatTint = 0xffffff,
      pantsTint = 0x7e878f,
      helmetTint = 0xffffff,
      idleLookPitch = 0.10,
      idleLookYawAmp = 0.12,
      phaseOffset = 0
    } = cfg;

    const groundY = getQuarryHeight(x, z);
    const npcGroup = new THREE.Group();
    npcGroup.position.set(x, groundY, z);
    npcGroup.rotation.y = rotY;
    scene.add(npcGroup);

    const parkaMat = makeMat(TEXTURES.parkaCloth, 1, 1, coatTint);
    const pantsMat = makeMat(TEXTURES.parkaCloth, 1, 1, pantsTint);
    const furMat = makeMat(TEXTURES.furCollar, 2, 1);
    const bootMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x26292b);
    const gloveMat = makeMat(TEXTURES.canvasGlove, 1, 1);
    const helmetMat = makeMat(TEXTURES.hardHat, 1, 1, helmetTint);
    const faceMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x78746d }));
    const shadowEyeMat = applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0x16191b }));
    const respMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x3b4042);

    const hitMeshes = [];

    function buildLeg(side) {
      const leg = new THREE.Group();
      leg.position.set(side * 0.145, 0, 0);
      leg.rotation.y = side * 0.14;

      const bootShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.088, 0.30, 8), bootMat);
      bootShaft.position.set(0, 0.16, -0.01);
      bootShaft.castShadow = true;

      const bootFootGeo = deformGeometry(new THREE.SphereGeometry(0.09, 8, 5), (v) => {
        v.x *= 0.92;
        v.y *= 0.62;
        v.z *= 1.55;
        if (v.y < -0.03) v.y = -0.048;
      });
      const bootFoot = new THREE.Mesh(bootFootGeo, bootMat);
      bootFoot.position.set(0, 0.05, 0.055);
      bootFoot.castShadow = true;

      const trouserGeo = deformGeometry(new THREE.CylinderGeometry(0.118, 0.095, 0.56, 8, 4), (v) => {
        const fold = Math.sin(v.y * 18 + side * 2.0) * 0.009;
        v.x += fold;
        v.z += Math.cos(v.y * 14) * 0.012;
        if (v.y > -0.1 && v.y < 0.15) v.z += 0.015;
      });
      const trouser = new THREE.Mesh(trouserGeo, pantsMat);
      trouser.position.set(0, 0.56, 0);
      trouser.castShadow = true;

      leg.add(bootShaft, bootFoot, trouser);
      hitMeshes.push(trouser, bootShaft);
      return leg;
    }

    npcGroup.add(buildLeg(-1), buildLeg(1));

    const upperBody = new THREE.Group();
    upperBody.position.set(0, 0.72, 0);
    npcGroup.add(upperBody);

    const coatPoints = [
      new THREE.Vector2(0.285, 0.00),
      new THREE.Vector2(0.275, 0.18),
      new THREE.Vector2(0.255, 0.36),
      new THREE.Vector2(0.278, 0.56),
      new THREE.Vector2(0.265, 0.72),
      new THREE.Vector2(0.160, 0.80)
    ];
    const coatGeo = deformGeometry(new THREE.LatheGeometry(coatPoints, 9), (v) => {
      v.z *= 0.76;
      v.x *= 1.06;
      if (v.y > 0.35) {
        const hunch = (v.y - 0.35) * 0.16;
        v.z += hunch * 0.65;
      }
      v.x += Math.sin(v.y * 16 + v.z * 8) * 0.008;
      v.z += Math.cos(v.y * 12 + v.x * 9) * 0.008;
    });
    const coatMesh = new THREE.Mesh(coatGeo, parkaMat);
    coatMesh.position.set(0, -0.06, 0);
    coatMesh.castShadow = true;
    coatMesh.receiveShadow = true;
    upperBody.add(coatMesh);
    hitMeshes.push(coatMesh);

    const beltGeo = deformGeometry(new THREE.CylinderGeometry(0.262, 0.264, 0.055, 9), (v) => {
      v.z *= 0.78;
      v.x *= 1.06;
    });
    const belt = new THREE.Mesh(beltGeo, bootMat);
    belt.position.set(0, 0.29, 0.01);
    upperBody.add(belt);

    const collarGeo = deformGeometry(new THREE.CylinderGeometry(0.185, 0.205, 0.16, 9, 2), (v) => {
      v.z *= 0.92;
      if (v.z < 0 && v.y > 0) v.y += 0.045;
      v.x += Math.sin(v.y * 22 + v.z * 12) * 0.007;
    });
    const collarMesh = new THREE.Mesh(collarGeo, furMat);
    collarMesh.position.set(0, 0.75, 0.035);
    collarMesh.rotation.x = 0.14;
    collarMesh.castShadow = true;
    upperBody.add(collarMesh);

    function buildNpcArm(side) {
      const shoulderGroup = new THREE.Group();
      shoulderGroup.position.set(side * 0.275, 0.67, 0.025);

      const shoulderCap = new THREE.Mesh(
        deformGeometry(new THREE.SphereGeometry(0.115, 7, 5), (v) => {
          v.y *= 0.88;
          v.z *= 0.92;
        }),
        parkaMat
      );
      shoulderCap.castShadow = true;
      shoulderGroup.add(shoulderCap);

      const upperArmGeo = deformGeometry(new THREE.CylinderGeometry(0.088, 0.078, 0.34, 7, 2), (v) => {
        v.x += Math.sin(v.y * 14) * 0.006;
      });
      const upperArm = new THREE.Mesh(upperArmGeo, parkaMat);
      upperArm.position.set(side * 0.035, -0.17, 0.02);
      upperArm.rotation.z = side * 0.14;
      upperArm.rotation.x = -0.10;
      upperArm.castShadow = true;
      shoulderGroup.add(upperArm);

      const elbowGroup = new THREE.Group();
      elbowGroup.position.set(side * 0.062, -0.33, 0.045);
      elbowGroup.rotation.x = -0.44;
      elbowGroup.rotation.z = -side * 0.14;

      const elbowCap = new THREE.Mesh(new THREE.SphereGeometry(0.076, 7, 5), parkaMat);
      elbowGroup.add(elbowCap);

      const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.076, 0.068, 0.30, 7), parkaMat);
      forearm.position.set(0, -0.145, 0);
      forearm.castShadow = true;
      elbowGroup.add(forearm);

      const mittenGeo = deformGeometry(new THREE.SphereGeometry(0.062, 7, 5), (v) => {
        v.y *= 1.35;
        v.x *= 0.78;
        v.z *= 1.05;
      });
      const mitten = new THREE.Mesh(mittenGeo, gloveMat);
      mitten.position.set(0, -0.32, 0.01);
      mitten.castShadow = true;
      elbowGroup.add(mitten);

      const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.065, 6), gloveMat);
      thumb.position.set(-side * 0.042, -0.295, 0.032);
      thumb.rotation.z = side * 0.55;
      elbowGroup.add(thumb);

      shoulderGroup.add(elbowGroup);
      hitMeshes.push(upperArm, forearm);
      return { shoulderGroup, elbowGroup };
    }

    const armL = buildNpcArm(-1);
    const armR = buildNpcArm(1);
    upperBody.add(armL.shoulderGroup, armR.shoulderGroup);

    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.85, 0.06);
    upperBody.add(headGroup);

    const skullGeo = deformGeometry(new THREE.SphereGeometry(0.125, 8, 6), (v) => {
      v.y *= 1.12;
      v.z *= 1.05;
      if (v.y < -0.02) {
        v.x *= 0.84;
        v.z *= 0.92;
      }
    });
    const skull = new THREE.Mesh(skullGeo, faceMat);
    skull.position.set(0, 0.08, 0);
    skull.rotation.x = 0.12;
    skull.castShadow = true;
    headGroup.add(skull);
    hitMeshes.push(skull);

    const eyeShadowGeo = deformGeometry(new THREE.CylinderGeometry(0.118, 0.114, 0.052, 8, 1, false, -0.95, 1.9), (v) => {
      v.z *= 1.06;
    });
    const eyeShadow = new THREE.Mesh(eyeShadowGeo, shadowEyeMat);
    eyeShadow.position.set(0, 0.105, 0.012);
    headGroup.add(eyeShadow);

    const maskDome = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.062, 0.075, 7), respMat);
    maskDome.rotation.x = Math.PI / 2 + 0.18;
    maskDome.position.set(0, 0.022, 0.115);
    headGroup.add(maskDome);

    for (const side of [-1, 1]) {
      const filterCan = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.044, 7), bootMat);
      filterCan.rotation.z = Math.PI / 2;
      filterCan.rotation.y = -side * 0.45;
      filterCan.position.set(side * 0.068, 0.015, 0.105);
      headGroup.add(filterCan);
    }

    const helmetGroup = new THREE.Group();
    helmetGroup.position.set(0, 0.125, 0.005);
    helmetGroup.rotation.x = 0.08;

    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(0.148, 9, 6, 0, Math.PI * 2, 0, Math.PI * 0.56),
      helmetMat
    );
    dome.scale.set(0.98, 0.94, 1.08);
    dome.castShadow = true;
    helmetGroup.add(dome);

    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.146, 0.165, 0.024, 9, 1, true), helmetMat);
    brim.scale.set(0.98, 1.0, 1.08);
    brim.position.set(0, -0.008, 0);
    helmetGroup.add(brim);

    const visorGeo = deformGeometry(new THREE.CylinderGeometry(0.138, 0.172, 0.018, 8, 1, false, -0.78, 1.56), (v) => {
      v.z *= 1.38;
    });
    const visor = new THREE.Mesh(visorGeo, helmetMat);
    visor.position.set(0, -0.012, 0.045);
    visor.rotation.x = 0.14;
    helmetGroup.add(visor);

    const ridgeGeo = new THREE.CylinderGeometry(0.022, 0.028, 0.22, 6);
    ridgeGeo.rotateX(Math.PI / 2);
    const ridge = new THREE.Mesh(ridgeGeo, helmetMat);
    ridge.position.set(0, 0.128, 0);
    helmetGroup.add(ridge);

    headGroup.add(helmetGroup);
    hitMeshes.push(dome);

    const npcCollider = world.addBoxFromCenter(x, groundY + 0.9, z, 0.58, 1.8, 0.52, 'concrete');

    let tNpc = phaseOffset;
    let curYaw = 0;
    let curPitch = idleLookPitch;
    const toPlayer = new THREE.Vector3();

    levelUpdaters.push((dt, playerPos) => {
      if (!npcGroup.visible) return;
      tNpc += dt;
      const breath = Math.sin(tNpc * 1.9);
      const lift = breath * 0.5 + 0.5;
      upperBody.position.y = 0.72 + lift * 0.016;
      upperBody.rotation.x = 0.04 + breath * 0.014;
      armL.shoulderGroup.position.y = 0.67 + lift * 0.012;
      armR.shoulderGroup.position.y = 0.67 + lift * 0.012;
      armL.elbowGroup.rotation.x = -0.44 - breath * 0.022;
      armR.elbowGroup.rotation.x = -0.44 - breath * 0.022;

      toPlayer.subVectors(playerPos, npcGroup.position);
      const dist = toPlayer.length();
      let desiredYaw = Math.sin(tNpc * 0.28) * idleLookYawAmp;
      let desiredPitch = idleLookPitch;

      if (dist < 6.0) {
        const worldAngle = Math.atan2(toPlayer.x, toPlayer.z);
        let rel = worldAngle - npcGroup.rotation.y;
        while (rel > Math.PI) rel -= Math.PI * 2;
        while (rel < -Math.PI) rel += Math.PI * 2;
        desiredYaw = Math.max(-0.85, Math.min(0.85, rel));
        desiredPitch = 0.04;
      }

      curYaw = THREE.MathUtils.lerp(curYaw, desiredYaw, Math.min(1, dt * 1.8));
      curPitch = THREE.MathUtils.lerp(curPitch, desiredPitch, Math.min(1, dt * 1.6));
      headGroup.rotation.y = curYaw;
      headGroup.rotation.x = curPitch;
    });

    const npcEntry = interaction.register({
      type: 'npc',
      label,
      mesh: npcGroup,
      hitMeshes,
      dialogueNodes,
      onDialogueClose
    });

    return { group: npcGroup, collider: npcCollider, entry: npcEntry };
  }

  // NPC 1: Мастер смены (у входа в бытовку, строго без личных имён)
  const npcMaster = createWorkerNPC({
    x: cabX + 3.65,
    z: cabZ + 2.35,
    rotY: 1.05,
    label: 'МАСТЕР СМЕНЫ · ТАБ. №084',
    coatTint: 0x9aa4ac,
    helmetTint: 0xd9dce0, // выцветшая белая каска мастера
    phaseOffset: 0.0,
    dialogueNodes: {
      start: {
        text: 'Опять сапоги насквозь, а до конца смены ещё тянуть. Насос у ямы третий раз за утро автомат выбивает — барабан с кабелем туда же, в зумпф, утащило. Слушай, тебе чай в столовой сегодня железом не отдавал? Держи глубиномер.',
        choices: [
          { label: 'Отдавал, будто из ржавого бака налили. Что по наряду?', next: 'work' },
          { label: 'Я не пил. По зумпфу и блоку что делать?', next: 'work' }
        ]
      },
      work: {
        text: 'Откачай зумпф, следи, чтобы щиток опять не выбило, и забирай со дна кабель. На стене в бытовке висит регламент по четвёртому блоку — сверься, если подзабыл. Добьём четвёртый блок — и вместе поднимемся, перекусим нормально.',
        choices: [
          { label: 'Принято. А старый насос долго ещё протянет?', next: 'pump' },
          { label: 'Понял, иду к щитку и на блок.', next: 'bye' }
        ]
      },
      pump: {
        text: 'С ним надо аккуратно: вентиль подклинивает, а автомат через минуту-полторы от перегрузки срывает. Замигает красная лампа — возвращайся, взводи заново. Главное, чтобы кабель не залило.',
        choices: [
          { label: 'Хорошо, буду поглядывать на лампу.', next: 'bye' },
          { label: 'Ладно, пошёл работать.', next: 'bye' }
        ]
      },
      bye: {
        text: 'Давай, табельный. И под колёса самосвалам на серпантине не лезь — они там идут впритирку.',
        choices: []
      }
    },
    onDialogueClose: () => {
      if (!levelState.shiftState.briefed) {
        levelState.shiftState.briefed = true;
        if (!interaction.inventory.hasItem('depth_gauge')) {
          const slot = interaction.inventory.storeItem({
            id: 'depth_gauge',
            type: 'tool',
            label: 'ГЛУБИНОМЕР'
          });
          if (slot === -1) {
            interaction.inventory.slots[3] = { id: 'depth_gauge', type: 'tool', label: 'ГЛУБИНОМЕР' };
            interaction.inventory.showHUD(2.5);
          }
          if (callbacks.onProgressChanged) callbacks.onProgressChanged();
        }
        levelState.shiftState.stage = Math.max(levelState.shiftState.stage, 1);
        setObjective('ПОДГОТОВИТЬ БЛОК №4 ПО РЕГЛАМЕНТУ');
      }
    }
  });

  // NPC 2: Бурильщик СБШ (у станка рядом со скважиной №3)
  const npcDriller = createWorkerNPC({
    x: -13.25,
    z: -13.15,
    rotY: 0.55,
    label: 'БУРИЛЬЩИК СБШ · ТАБ. №118',
    coatTint: 0x8ea0b2,
    helmetTint: 0xc89a48,
    phaseOffset: 1.7,
    dialogueNodes: {
      start: {
        text: 'Кварцит тут как литой — две коронки с утра сжёг, руки до сих пор гудят. И грунтовка в третью скважину прёт без остановки. Я шланг продувки прямо в устье №3 завёл, если снова заилит — дёргай рычаг на стойке.',
        choices: [
          { label: 'Спасибо за шланг. А что у тебя за приёмник хрипит?', next: 'radio' },
          { label: 'Остальные пять скважин сухие?', next: 'holes' }
        ]
      },
      radio: {
        text: 'Да старый приёмник на ящике, с позапрошлой вахты остался. Ни новостей, ни погоды не ловит — только помехи и какой-то зацикленный хор на три четверти. Надоест — щёлкни тумблер, выключи его к чёрту.',
        choices: [
          { label: 'Странная волна. А по скважинам всё готово?', next: 'holes' },
          { label: 'Ладно, пойду замерять блок.', next: 'bye' }
        ]
      },
      holes: {
        text: 'Шесть штук пробито, вешки стоят. Только в третью вода лезет, а в пятой сквозняк снизу тянет — может, трещина в пласте. Сверь порядок по регламенту, чтобы потом не перевязывать.',
        choices: [
          { label: 'Понял. А радио это откуда вообще поймалось?', next: 'radio' },
          { label: 'Спасибо, разберусь.', next: 'bye' }
        ]
      },
      bye: {
        text: 'Удачи там. Если воздух пропадёт — крикни, я клапан подкручу.',
        choices: []
      }
    }
  });

  // NPC 3: Машинист ЭКГ (у гусениц экскаватора — монолог про 10-секундные пустые БелАЗы и предупреждение об отбойке)
  const npcEkg = createWorkerNPC({
    x: ekgX - 4.35,
    z: ekgZ - 2.55,
    rotY: -0.95,
    label: 'МАШИНИСТ ЭКГ · ТАБ. №209',
    coatTint: 0x9b9e96,
    helmetTint: 0xc27b3a,
    idleLookPitch: -0.26,
    idleLookYawAmp: 0.12,
    phaseOffset: 3.1,
    dialogueNodes: {
      start: {
        text: 'Вышел на пять минут спину размять да перекурить. Знаешь, о чём думаю? Вот закроют нам вахту — возьму отпуск и уеду на юг, к лесам, где трава нормальная и сосны пахнут, а не эта серая пыль.',
        choices: [
          { label: 'Почему экскаватор стоит? БелАЗы же подъезжают.', next: 'trucks' },
          {
            label: 'Мы скоро даём отбойку на четвёртом блоке — уходи в укрытие.',
            next: 'blast_warn',
            onSelect: () => { block4.ekgWarned = true; }
          }
        ]
      },
      trucks: {
        text: 'Видел этих на БелАЗах? Подъезжают сюда на площадку, постоят ровно десять секунд — и уходят наверх с тем же пустым кузовом. Даже не ждут, пока ковш подведу. Будто по таймеру катаются. Я уже и стрелу не кручу, толку...',
        choices: [
          {
            label: 'Скоро отбойка на четвёртом блоке — лучше отойди в укрытие.',
            next: 'blast_warn',
            onSelect: () => { block4.ekgWarned = true; }
          },
          { label: 'Жутковато. Пора мне возвращаться к блоку.', next: 'bye' }
        ]
      },
      blast_warn: {
        text: 'Четвёртый блок отсюда далеко, за уступом. Я пережду прямо в кабине ЭКГ — там стекло толстое, не первый год сижу. Давай, табельный, работай спокойно.',
        choices: [
          { label: 'Хорошо, только из кабины не выходи до третьего сигнала.', next: 'bye' }
        ]
      },
      bye: {
        text: 'Бывай, табельный. Осторожнее под откосом.',
        choices: []
      }
    }
  });

  levelState.npcs = [npcMaster, npcDriller, npcEkg];

  // === 12. ДАЛЕКАЯ ПЛАНОВАЯ ОТБОЙКА ПОРОДЫ НА ВЕРХНИХ УСТУПАХ (КАЖДЫЕ 40–70 СЕК) ===
  {
    // Процедурная PS1-текстура тусклой оранжевой вспышки
    const flashTex = makeLocalTexture((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const g = ctx.createRadialGradient(s * 0.5, s * 0.5, 2, s * 0.5, s * 0.5, s * 0.48);
      g.addColorStop(0.0, 'rgba(255, 224, 150, 0.96)');
      g.addColorStop(0.32, 'rgba(235, 132, 46, 0.76)');
      g.addColorStop(0.70, 'rgba(166, 72, 24, 0.28)');
      g.addColorStop(1.0, 'rgba(110, 42, 16, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }, 64);

    // Процедурная PS1-текстура серо-бурой каменной пыли
    const dustTex = makeLocalTexture((ctx, s) => {
      ctx.clearRect(0, 0, s, s);
      const cx = s * 0.5;
      const cy = s * 0.5;
      const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, s * 0.46);
      g.addColorStop(0.0, 'rgba(114, 108, 99, 0.88)');
      g.addColorStop(0.55, 'rgba(92, 88, 82, 0.62)');
      g.addColorStop(1.0, 'rgba(78, 76, 74, 0.0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
      // Грязная зернистость породы в облаке
      for (let i = 0; i < 160; i++) {
        const ang = (i * 2.39996) % TWO_PI;
        const rad = Math.sqrt((i + 0.5) / 160) * (s * 0.36);
        const px = Math.floor(cx + Math.cos(ang) * rad);
        const py = Math.floor(cy + Math.sin(ang) * rad);
        ctx.fillStyle = i % 2 ? 'rgba(62, 56, 48, 0.34)' : 'rgba(138, 128, 114, 0.25)';
        ctx.fillRect(px, py, 3, 3);
      }
    }, 64);

    const activeBlasts = [];
    const blastPointLight = new THREE.PointLight(0xe88a38, 0, 170, 1.4);
    scene.add(blastPointLight);

    // Первая отбойка — через ~22 сек после запуска (чтобы сразу заметить), далее каждые 40–70 сек
    let nextBlastTimer = 22.0 + Math.random() * 8.0;

    function pickDistantUpperBenchPoint(playerPos) {
      let bestPos = null;
      let bestDist = 0;

      for (let attempt = 0; attempt < 36; attempt++) {
        const angle = Math.random() * TWO_PI;
        // Верхние ярусы карьера (180..235 м от кромки дна, высота ~185..235 м)
        const dFromFloor = 180 + Math.random() * 58;
        const r = getFloorEdgeRadius(angle) + dFromFloor;
        const x = Math.cos(angle) * r;
        const z = Math.sin(angle) * r;
        if (Math.abs(x) > 405 || Math.abs(z) > 405) continue;
        const y = getQuarryHeight(x, z) + 3.5;
        const candidate = new THREE.Vector3(x, y, z);
        const dist = candidate.distanceTo(playerPos);

        if (dist >= 350 && dist <= 700) {
          return { pos: candidate, angle, dist };
        }
        if (dist > bestDist) {
          bestDist = dist;
          bestPos = { pos: candidate, angle, dist: Math.max(350, dist) };
        }
      }

      return bestPos || {
        pos: new THREE.Vector3(285, 222, -210),
        angle: -0.63,
        dist: 410
      };
    }

    function triggerDistantBlast(playerPos) {
      const picked = pickDistantUpperBenchPoint(playerPos);
      const center = picked.pos;
      const dist = picked.dist;
      const soundDelay = dist / 340.0; // реальная задержка по скорости звука (~1.1–2.1 сек)

      // Касательное направление вдоль уступа для цепочки вспышек
      const tanX = -Math.sin(picked.angle);
      const tanZ = Math.cos(picked.angle);
      const dirSign = Math.random() > 0.5 ? 1 : -1;

      const flashes = [];
      const dustParticles = [];
      const chainCount = 5;

      for (let i = 0; i < chainCount; i++) {
        const offset = (i - (chainCount - 1) * 0.5) * 11.5 * dirSign;
        const fx = center.x + tanX * offset;
        const fz = center.z + tanZ * offset;
        const fy = getQuarryHeight(fx, fz) + 4.0;
        const igniteAt = i * (0.11 + Math.random() * 0.05);

        const fMat = new THREE.SpriteMaterial({
          map: flashTex,
          color: 0xffa042,
          transparent: true,
          opacity: 0,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          fog: false
        });
        const fSprite = new THREE.Sprite(fMat);
        fSprite.position.set(fx, fy, fz);
        fSprite.scale.set(1, 1, 1);
        fSprite.visible = false;
        scene.add(fSprite);

        flashes.push({
          sprite: fSprite,
          mat: fMat,
          igniteAt,
          duration: 0.34 + Math.random() * 0.14,
          maxScale: 24 + Math.random() * 14
        });

        // Облако серо-бурой каменной пыли из каждой точки цепочки
        const puffCount = 5;
        for (let p = 0; p < puffCount; p++) {
          const shade = 0.78 + Math.random() * 0.32;
          const dMat = new THREE.SpriteMaterial({
            map: dustTex,
            color: new THREE.Color(0.56 * shade, 0.52 * shade, 0.47 * shade),
            transparent: true,
            opacity: 0,
            depthWrite: false,
            fog: true
          });
          const dSprite = new THREE.Sprite(dMat);
          dSprite.position.set(
            fx + (Math.random() - 0.5) * 10,
            fy - 1.5 + Math.random() * 5,
            fz + (Math.random() - 0.5) * 10
          );
          dSprite.scale.set(8, 8, 1);
          dSprite.visible = false;
          scene.add(dSprite);

          dustParticles.push({
            sprite: dSprite,
            mat: dMat,
            spawnAt: igniteAt + 0.05 + p * 0.08,
            life: 13.5 + Math.random() * 5.5,
            vx: (Math.random() - 0.5) * 5.2 + 1.8, // легкий снос северным ветром
            vy: 10.5 + Math.random() * 9.5,
            vz: (Math.random() - 0.5) * 5.2 - 1.1,
            baseScale: 16 + Math.random() * 14,
            growScale: 34 + Math.random() * 24,
            maxOpacity: 0.52 + Math.random() * 0.24
          });
        }
      }

      activeBlasts.push({
        elapsed: 0,
        center,
        dist,
        seismicDelay: 0.25,
        seismicPlayed: false,
        soundDelay,
        soundPlayed: false,
        flashes,
        dustParticles
      });
    }

    let firstBlastThoughtShown = false;
    levelState.triggerDistantBlast = triggerDistantBlast;

    levelUpdaters.push((dt, playerPos) => {
      nextBlastTimer -= dt;
      if (nextBlastTimer <= 0 && playerPos) {
        triggerDistantBlast(playerPos);
        nextBlastTimer = 40.0 + Math.random() * 30.0;
      }

      let maxLightIntensity = 0;
      let lightPos = null;

      for (let bIdx = activeBlasts.length - 1; bIdx >= 0; bIdx--) {
        const b = activeBlasts[bIdx];
        b.elapsed += dt;

        // 1. Цепочка тусклых оранжевых вспышек в момент t = 0
        let anyAlive = false;
        for (const f of b.flashes) {
          const localT = b.elapsed - f.igniteAt;
          if (localT < 0) {
            anyAlive = true;
            continue;
          }
          if (localT <= f.duration) {
            anyAlive = true;
            f.sprite.visible = true;
            const k = localT / f.duration;
            const pulse = Math.sin(k * Math.PI);
            f.mat.opacity = pulse * 0.85;
            const sc = f.maxScale * (0.45 + 0.65 * Math.sin(k * Math.PI * 0.75));
            f.sprite.scale.set(sc, sc * 0.82, 1);
            if (pulse * 95 > maxLightIntensity) {
              maxLightIntensity = pulse * 95;
              lightPos = f.sprite.position;
            }
          } else {
            f.sprite.visible = false;
          }
        }

        // 2. Поднимающееся, расползающееся и медленно оседающее облако каменной пыли
        for (const p of b.dustParticles) {
          const localT = b.elapsed - p.spawnAt;
          if (localT < 0) {
            anyAlive = true;
            continue;
          }
          if (localT <= p.life) {
            anyAlive = true;
            p.sprite.visible = true;
            const k = localT / p.life;

            // Быстрый подъем в начале, затем торможение и медленное оседание
            p.sprite.position.x += p.vx * dt;
            p.sprite.position.y += p.vy * dt;
            p.sprite.position.z += p.vz * dt;
            p.vx *= Math.exp(-0.22 * dt);
            p.vz *= Math.exp(-0.22 * dt);
            p.vy = THREE.MathUtils.lerp(p.vy, -1.6, Math.min(1, dt * 0.55));

            const sc = p.baseScale + p.growScale * Math.pow(k, 0.55);
            p.sprite.scale.set(sc * 1.18, sc * 0.92, 1);

            const fadeIn = Math.min(1, localT / 0.65);
            const fadeOut = 1.0 - smoothstep(0.48, 1.0, k);
            p.mat.opacity = fadeIn * fadeOut * p.maxOpacity;
          } else {
            p.sprite.visible = false;
          }
        }

        // 3а. Быстрая лёгкая сейсмическая дрожь по породе через 0.25 с после вспышек
        if (!b.seismicPlayed) {
          anyAlive = true;
          if (b.elapsed >= b.seismicDelay) {
            b.seismicPlayed = true;
            AUDIO.seismicTremor(b.dist);
            if (callbacks.onCameraShake) {
              callbacks.onCameraShake(0.010, 0.45);
            }
          }
        }

        // 3б. Приход основной звуковой волны с эхом и дрожи камеры через distance / 340 секунд
        if (!b.soundPlayed) {
          anyAlive = true;
          if (b.elapsed >= b.soundDelay) {
            b.soundPlayed = true;
            AUDIO.distantBlast(b.dist);
            const shakePower = Math.max(0.018, Math.min(0.038, (1.25 - b.dist / 780) * 0.036));
            if (callbacks.onCameraShake) {
              callbacks.onCameraShake(shakePower, 1.42);
            }
            if (!firstBlastThoughtShown) {
              firstBlastThoughtShown = true;
              interaction.dialogue.showThought(
                'По регламенту на верхних горизонтах работают только в пересменку. Либо про наш горизонт забыли, либо график сбился',
                6.2
              );
            }
          }
        }

        if (!anyAlive) {
          for (const f of b.flashes) {
            scene.remove(f.sprite);
            f.mat.dispose();
          }
          for (const p of b.dustParticles) {
            scene.remove(p.sprite);
            p.mat.dispose();
          }
          activeBlasts.splice(bIdx, 1);
        }
      }

      blastPointLight.intensity = maxLightIntensity;
      if (lightPos) {
        blastPointLight.position.copy(lightPos);
      }
    });
  }

  // === 13. ТРИ НАХОДКИ НА СЕРПАНТИНЕ (~70м, ~130м, ~185м) И ФИНАЛЬНЫЙ УКАЗАТЕЛЬ НА КРОМКЕ ===
  {
    function findRoadPointAtHeight(targetY, lateralOffset = 4.6, towardOuter = true) {
      let bestU = 0.5;
      let bestDiff = Infinity;
      for (let i = 0; i <= 240; i++) {
        const u = 0.05 + (i / 240) * 0.93;
        const pt = haulRoadCurve.getPointAt(u);
        const diff = Math.abs(pt.y - targetY);
        if (diff < bestDiff) {
          bestDiff = diff;
          bestU = u;
        }
      }
      const pt = haulRoadCurve.getPointAt(bestU);
      const tan = haulRoadCurve.getTangentAt(bestU);
      const tLen = Math.hypot(tan.x, tan.z) || 1;
      const nx = -tan.z / tLen;
      const nz = tan.x / tLen;
      // Выбираем сторону (к внешней скале или к внутреннему обрыву чаши)
      const radialDot = nx * pt.x + nz * pt.z;
      const sign = (radialDot >= 0 ? 1 : -1) * (towardOuter ? 1 : -1);
      const x = pt.x + nx * lateralOffset * sign;
      const z = pt.z + nz * lateralOffset * sign;
      const y = getQuarryHeight(x, z);
      const faceRoadYaw = Math.atan2(-nx * sign, -nz * sign);
      return { x, y, z, roadPt: pt, yaw: Math.atan2(tan.x, tan.z), faceRoadYaw };
    }

    // Находка 1 (~70 м): Меловая схема на скальной стене («человек -> шарик -> печь»)
    {
      const loc = findRoadPointAtHeight(70, 5.2, true);
      const chalkTex = makeLocalTexture((ctx, s) => {
        ctx.fillStyle = '#363b3e';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 120; i++) {
          ctx.fillStyle = i % 2 ? 'rgba(25,28,30,0.4)' : 'rgba(72,78,82,0.35)';
          ctx.fillRect((i * 19) % s, (i * 29) % s, 5, 4);
        }
        ctx.strokeStyle = '#dde0da';
        ctx.fillStyle = '#dde0da';
        ctx.lineWidth = 3;
        // Фигурка человека слева
        ctx.beginPath();
        ctx.arc(24, 34, 7, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(24, 41); ctx.lineTo(24, 68);
        ctx.moveTo(14, 52); ctx.lineTo(34, 52);
        ctx.moveTo(24, 68); ctx.lineTo(15, 86);
        ctx.moveTo(24, 68); ctx.lineTo(33, 86);
        ctx.stroke();
        // Стрелка 1
        ctx.beginPath();
        ctx.moveTo(40, 56); ctx.lineTo(54, 56);
        ctx.moveTo(49, 51); ctx.lineTo(54, 56); ctx.lineTo(49, 61);
        ctx.stroke();
        // Шарик-окатыш в центре
        ctx.beginPath();
        ctx.arc(68, 56, 10, 0, Math.PI * 2);
        ctx.fill();
        // Стрелка 2
        ctx.beginPath();
        ctx.moveTo(82, 56); ctx.lineTo(95, 56);
        ctx.moveTo(90, 51); ctx.lineTo(95, 56); ctx.lineTo(90, 61);
        ctx.stroke();
        // Печь с пламенем справа
        ctx.strokeRect(100, 42, 22, 34);
        ctx.beginPath();
        ctx.moveTo(104, 42); ctx.lineTo(111, 24); ctx.lineTo(118, 42);
        ctx.stroke();
      }, 128);

      const slabGrp = new THREE.Group();
      slabGrp.position.set(loc.x, loc.y + 1.15, loc.z);
      slabGrp.rotation.y = loc.faceRoadYaw;
      scene.add(slabGrp);

      const slab = new THREE.Mesh(
        new THREE.BoxGeometry(2.1, 1.45, 0.35),
        makeMat(TEXTURES.quarryRock, 1, 1, 0x4b5054)
      );
      const chalkPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.75, 1.15),
        applyPS1Shader(new THREE.MeshLambertMaterial({ map: chalkTex }))
      );
      chalkPlane.position.z = 0.19;
      slabGrp.add(slab, chalkPlane);

      interaction.register({
        type: 'inspect',
        label: 'МЕЛОВАЯ СХЕМА НА СКАЛЕ',
        mesh: slabGrp,
        hitMeshes: [slab, chalkPlane],
        inspectText: 'На сыром кварците белым мелом начерчена схема: фигурка человека → стрелка к ровному шарику-окатышу → стрелка в обжиговую печь.',
        onInspect: () => {
          if (callbacks.onClueFound) {
            callbacks.onClueFound('chalkDrawing', 'Схема мелом: человек → окатыш → обжиговая печь');
          }
        }
      });
    }

    // Находка 2 (~130 м): Брошенная каска и помятый судок с запиской на обочине
    {
      const loc = findRoadPointAtHeight(130, 4.1, false);
      const findGrp = new THREE.Group();
      findGrp.position.set(loc.x, loc.y, loc.z);
      findGrp.rotation.y = loc.faceRoadYaw + 0.4;
      scene.add(findGrp);

      const hatDome = new THREE.Mesh(
        new THREE.SphereGeometry(0.16, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.56),
        makeMat(TEXTURES.hardHat, 1, 1, 0xd88836)
      );
      hatDome.position.set(-0.22, 0.08, 0.05);
      hatDome.rotation.z = 0.28;
      const lunchbox = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.14, 0.18),
        makeMat(TEXTURES.rustMetal, 1, 1, 0x727c7a)
      );
      lunchbox.position.set(0.18, 0.07, -0.06);
      lunchbox.rotation.y = -0.35;
      const paperNote = new THREE.Mesh(
        new THREE.PlaneGeometry(0.16, 0.11),
        applyPS1Shader(new THREE.MeshLambertMaterial({ color: 0xc8c0a8, side: THREE.DoubleSide }))
      );
      paperNote.rotation.x = -Math.PI / 2;
      paperNote.position.set(0.18, 0.146, -0.06);
      findGrp.add(hatDome, lunchbox, paperNote);

      interaction.register({
        type: 'inspect',
        label: 'КАСКА И ПОМЯТЫЙ СУДОК',
        mesh: findGrp,
        hitMeshes: [hatDome, lunchbox, paperNote],
        inspectText: 'Брошенная рабочая каска и помятый алюминиевый судок. Под крышкой мокрая записка карандашом: «Не пейте в столовой второго цеха. Там вода с отстойника».',
        onInspect: () => {
          if (callbacks.onClueFound) {
            callbacks.onClueFound('settlingPondNote', 'Не пейте в столовой второго цеха. Там вода с отстойника');
          }
        }
      });
    }

    // Находка 3 (~185 м): Пустая покосившаяся будка стрелочника с видом на всю чашу карьера
    {
      const loc = findRoadPointAtHeight(185, 4.9, false);
      const shackGrp = new THREE.Group();
      shackGrp.position.set(loc.x, loc.y, loc.z);
      shackGrp.rotation.y = loc.faceRoadYaw;
      shackGrp.rotation.z = 0.075; // характерный крен старой будки к обрыву
      scene.add(shackGrp);

      const shackWallMat = makeMat(TEXTURES.rustMetal, 2, 2, 0x626b6e);
      const shackRoofMat = makeMat(TEXTURES.rustMetal, 1, 1, 0x454a4d);
      const floorBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.65, 2.0), makeMat(localTex.wood, 1, 1, 0x5c5347));
      floorBox.position.y = -0.15;
      const backW = new THREE.Mesh(new THREE.BoxGeometry(2.0, 2.25, 0.12), shackWallMat);
      backW.position.set(0, 1.12, -0.92);
      const sideL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.25, 1.9), shackWallMat);
      sideL.position.set(-0.96, 1.12, 0);
      const sideR = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.25, 1.9), shackWallMat);
      sideR.position.set(0.96, 1.12, 0);
      const roof = new THREE.Mesh(new THREE.BoxGeometry(2.35, 0.14, 2.25), shackRoofMat);
      roof.position.set(0, 2.30, 0);
      roof.rotation.x = 0.09;
      shackGrp.add(floorBox, backW, sideL, sideR, roof);

      interaction.register({
        type: 'inspect',
        label: 'БУДКА СТРЕЛОЧНИКА',
        mesh: shackGrp,
        hitMeshes: [backW, sideL, sideR, roof],
        inspectText: 'Пустая покосившаяся будка стрелочника на самом краю откоса. Внизу под белой дымкой лежит вся чаша карьера — как пустая серая воронка.'
      });
    }

    // Финальный указатель на кромке карьера (рядом с точкой высадки БелАЗа у вершины u=0.975)
    {
      const rimPt = haulRoadCurve.getPointAt(0.978);
      const rimTan = haulRoadCurve.getTangentAt(0.978);
      const rLen = Math.hypot(rimTan.x, rimTan.z) || 1;
      const rx = rimPt.x + (-rimTan.z / rLen) * 4.2;
      const rz = rimPt.z + (rimTan.x / rLen) * 4.2;
      const ry = getQuarryHeight(rx, rz);

      const signGrp = new THREE.Group();
      signGrp.position.set(rx, ry, rz);
      signGrp.rotation.y = Math.atan2(-rimTan.x, -rimTan.z);
      scene.add(signGrp);

      const postSteel = makeMat(TEXTURES.rustMetal, 1, 2, 0x454a4d);
      const postL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 3.8, 6), postSteel);
      postL.position.set(-1.15, 1.65, 0);
      const postR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.10, 3.8, 6), postSteel);
      postR.position.set(1.15, 1.65, 0);
      const boardTex = TEXTURES.makeSignTexture(
        ['→ К ДРОБИЛЬНОЙ ФАБРИКЕ', 'ЦЕХ №1 · ГОРИЗОНТ 0'],
        '#25292b',
        '#d99848'
      );
      const board = new THREE.Mesh(
        new THREE.BoxGeometry(2.9, 1.15, 0.12),
        applyPS1Shader(new THREE.MeshLambertMaterial({ map: boardTex }))
      );
      board.position.set(0, 2.75, 0);
      const rimBeaconMat = applyPS1Shader(new THREE.MeshBasicMaterial({ color: 0xe8a438 }));
      const rimBeacon = new THREE.Mesh(new THREE.SphereGeometry(0.11, 6, 5), rimBeaconMat);
      rimBeacon.position.set(0, 3.45, 0);
      const rimBeaconLight = new THREE.PointLight(0xe8a438, 4.5, 18, 1.5);
      rimBeaconLight.position.set(0, 3.55, 0.2);
      signGrp.add(postL, postR, board, rimBeacon, rimBeaconLight);

      levelState.rimSignpostPos = new THREE.Vector3(rx, ry, rz);

      interaction.register({
        type: 'trigger',
        label: 'К ДРОБИЛЬНОЙ ФАБРИКЕ · ЦЕХ №1',
        mesh: signGrp,
        hitMeshes: [board, postL, postR, rimBeacon],
        onTrigger: () => {
          block4.actEnded = true;
          if (callbacks.onActEnd) {
            callbacks.onActEnd();
          }
        }
      });

      let rimBlink = 0;
      levelUpdaters.push((dt) => {
        rimBlink += dt * 2.8;
        const on = Math.sin(rimBlink) > 0;
        rimBeaconMat.color.setHex(on ? 0xf0aa3a : 0x5c3c18);
        rimBeaconLight.intensity = on ? 4.8 : 0.6;
      });
    }
  }

  // Точка появления игрока — у бытовки под западной скалой, лицом к чаше карьера и серпантину
  const spawnX = cabX + 7.2;
  const spawnZ = cabZ + 2.8;
  const spawnY = getQuarryHeight(spawnX, spawnZ) + 0.02;

  return {
    spawnPos: new THREE.Vector3(spawnX, spawnY, spawnZ),
    spawnYaw: -1.35,
    spawnPitch: -0.02,
    state: levelState,
    update(dt, playerPos) {
      for (const fn of levelUpdaters) fn(dt, playerPos);
    }
  };
}
