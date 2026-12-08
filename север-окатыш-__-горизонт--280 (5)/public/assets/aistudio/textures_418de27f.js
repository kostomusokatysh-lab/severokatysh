import * as THREE from 'three';

// =========================================================================
// === MODULE: TEXTURES ===
// =========================================================================
export const TEXTURES = (() => {
  function mulberry32(seed) {
    let a = seed;
    return () => {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function makeTexture(drawFn, size = 128, repeatX = 1, repeatY = 1) {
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
    tex.repeat.set(repeatX, repeatY);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function makeSignTexture(lines, bgColor = '#282d2e', accent = '#c9864c') {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const rng = mulberry32(lines.join('').length * 913 + 7);

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, 128, 64);

    for (let i = 0; i < 650; i++) {
      const x = Math.floor(rng() * 128);
      const y = Math.floor(rng() * 64);
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.18)';
      ctx.fillRect(x, y, 2, 2);
    }

    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, 122, 58);

    ctx.fillStyle = 'rgba(110, 58, 28, 0.45)';
    ctx.fillRect(0, 0, 14, 10);
    ctx.fillRect(112, 50, 16, 14);

    ctx.fillStyle = '#e2e5df';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (lines.length === 1) {
      ctx.font = 'bold 20px sans-serif';
      ctx.fillText(lines[0], 64, 34);
    } else {
      ctx.font = 'bold 16px sans-serif';
      ctx.fillStyle = accent;
      ctx.fillText(lines[0], 64, 22);
      ctx.font = 'bold 11px sans-serif';
      ctx.fillStyle = '#d6dad4';
      ctx.fillText(lines[1], 64, 44);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // 1. Шумный сырой бетон
  const concrete = makeTexture((ctx, s) => {
    const rng = mulberry32(101);
    ctx.fillStyle = '#6c7273';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const n = (rng() - 0.5) * 34;
        const c = Math.max(45, Math.min(155, Math.floor(108 + n)));
        ctx.fillStyle = `rgb(${c},${c + 2},${c + 3})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    for (let i = 0; i < 16; i++) {
      ctx.fillStyle = `rgba(38,44,44,${0.12 + rng() * 0.22})`;
      ctx.fillRect(rng() * s, rng() * s, 10 + rng() * 28, 12 + rng() * 44);
    }
    ctx.fillStyle = 'rgba(26, 30, 30, 0.55)';
    ctx.fillRect(0, 62, s, 2);
    ctx.fillRect(63, 0, 2, s);
    for (const [bx, by] of [[18, 18], [108, 18], [18, 108], [108, 108]]) {
      ctx.fillStyle = '#252929';
      ctx.fillRect(bx, by, 4, 4);
      ctx.fillStyle = 'rgba(55,40,28,0.45)';
      ctx.fillRect(bx + 1, by + 4, 2, 16);
    }
  });

  // 2. Грубый пол
  const floor = makeTexture((ctx, s) => {
    const rng = mulberry32(202);
    ctx.fillStyle = '#4e5354';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const d = (rng() - 0.5) * 38;
        ctx.fillStyle = `rgb(${Math.floor(74 + d)},${Math.floor(78 + d)},${Math.floor(79 + d)})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.strokeStyle = 'rgba(22, 24, 25, 0.55)';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, s - 2, s - 2);
    for (let i = 0; i < 12; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(30, 34, 36, 0.35)' : 'rgba(84, 52, 34, 0.22)';
      ctx.fillRect(rng() * s, rng() * s, 8 + rng() * 24, 8 + rng() * 24);
    }
  });

  // 3. Ржавое железо
  const rustMetal = makeTexture((ctx, s) => {
    const rng = mulberry32(303);
    ctx.fillStyle = '#4f514f';
    ctx.fillRect(0, 0, s, s);
    for (let x = 0; x < s; x += 8) {
      ctx.fillStyle = 'rgba(20, 22, 24, 0.35)';
      ctx.fillRect(x, 0, 2, s);
      ctx.fillStyle = 'rgba(180, 190, 190, 0.12)';
      ctx.fillRect(x + 2, 0, 2, s);
    }
    for (let i = 0; i < 420; i++) {
      const x = Math.floor(rng() * s);
      const y = Math.floor(rng() * s);
      ctx.fillStyle = rng() > 0.42
        ? `rgba(${105 + Math.floor(rng() * 55)}, ${48 + Math.floor(rng() * 28)}, 24, ${0.28 + rng() * 0.45})`
        : `rgba(42, 46, 48, ${0.25 + rng() * 0.35})`;
      ctx.fillRect(x, y, 2 + Math.floor(rng() * 5), 4 + Math.floor(rng() * 14));
    }
    ctx.fillStyle = '#252322';
    for (let x = 6; x < s; x += 16) {
      ctx.fillRect(x, 6, 3, 3);
      ctx.fillRect(x, s - 10, 3, 3);
    }
  });

  // 4. Металлическая решетка эстакады
  const grating = makeTexture((ctx, s) => {
    const rng = mulberry32(404);
    ctx.fillStyle = '#2c3133';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 8) {
      for (let x = 0; x < s; x += 8) {
        ctx.fillStyle = '#181b1c';
        ctx.fillRect(x + 2, y + 2, 5, 5);
        ctx.fillStyle = rng() > 0.72 ? '#6e472d' : '#586063';
        ctx.fillRect(x, y, 8, 2);
        ctx.fillRect(x, y, 2, 8);
      }
    }
    ctx.fillStyle = 'rgba(165, 130, 50, 0.25)';
    ctx.fillRect(0, 0, s, 6);
    ctx.fillRect(0, s - 6, s, 6);
  });

  // 5. Желто-черная разметка
  const hazard = makeTexture((ctx, s) => {
    const rng = mulberry32(505);
    ctx.fillStyle = '#c4962b';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#1d1f20';
    for (let i = -s; i < s * 2; i += 32) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i + 16, 0);
      ctx.lineTo(i + 16 - s, s);
      ctx.lineTo(i - s, s);
      ctx.closePath();
      ctx.fill();
    }
    for (let i = 0; i < 550; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(65, 68, 66, 0.55)' : 'rgba(20, 20, 20, 0.35)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 5, 2 + rng() * 5);
    }
  });

  // 6. Выцветший плакат
  const poster = makeTexture((ctx, s) => {
    const rng = mulberry32(606);
    ctx.fillStyle = '#b9b49d';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#8b3730';
    ctx.fillRect(6, 6, s - 12, 26);
    ctx.fillStyle = '#2d3133';
    ctx.fillRect(10, 38, s - 20, 52);
    ctx.fillStyle = '#b96935';
    ctx.beginPath();
    ctx.arc(64, 62, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#1b1d1e';
    ctx.fillRect(22, 56, 12, 34);
    ctx.fillRect(38, 66, 18, 24);
    ctx.fillRect(88, 52, 14, 38);
    ctx.fillStyle = '#e2dcc8';
    ctx.font = 'bold 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('СЕВЕР-ОКАТЫШ', 64, 22);
    ctx.fillStyle = '#232422';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('ТВОЯ СМЕНА', 64, 104);
    ctx.fillText('НЕ КОНЧАЕТСЯ', 64, 117);
    for (let i = 0; i < 480; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(45,42,35,0.28)' : 'rgba(210,205,185,0.22)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 4, 2 + rng() * 4);
    }
    ctx.fillStyle = '#5d6364';
    ctx.beginPath();
    ctx.moveTo(s, 0);
    ctx.lineTo(s - 18, 0);
    ctx.lineTo(s, 18);
    ctx.fill();
  });

  // 7. Руда
  const ore = makeTexture((ctx, s) => {
    const rng = mulberry32(707);
    ctx.fillStyle = '#38383c';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 3) {
      for (let x = 0; x < s; x += 3) {
        const v = rng();
        if (v > 0.86) ctx.fillStyle = '#8b684f';
        else if (v > 0.72) ctx.fillStyle = '#6c747a';
        else ctx.fillStyle = `rgb(${40 + Math.floor(v * 35)},${42 + Math.floor(v * 35)},${46 + Math.floor(v * 35)})`;
        ctx.fillRect(x, y, 3, 3);
      }
    }
  });

  // 8. Потертый термос
  const thermos = makeTexture((ctx, s) => {
    const rng = mulberry32(808);
    ctx.fillStyle = '#3b5749';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#8e9694';
    ctx.fillRect(0, 0, s, 24);
    ctx.fillStyle = '#1e2422';
    ctx.fillRect(0, 24, s, 6);
    for (let i = 0; i < 250; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(200,208,204,0.28)' : 'rgba(20,25,22,0.32)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 6, 2);
    }
  });

  // 9. Ткань зимнего бушлата
  const parkaCloth = makeTexture((ctx, s) => {
    const rng = mulberry32(909);
    ctx.fillStyle = '#29323a';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const n = (rng() - 0.5) * 20;
        const c = Math.max(20, Math.min(72, Math.floor(42 + n)));
        ctx.fillStyle = `rgb(${c - 4},${c + 3},${c + 10})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.fillStyle = 'rgba(155, 162, 146, 0.72)';
    ctx.fillRect(0, 56, s, 8);
    ctx.fillRect(0, 102, s, 7);
    for (let i = 0; i < 260; i++) {
      ctx.fillStyle = rng() > 0.45 ? 'rgba(18, 20, 22, 0.35)' : 'rgba(116, 86, 62, 0.25)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 6, 2 + rng() * 8);
    }
  });

  // 10. Темная ткань рукава робы (руки от 1-го лица)
  const robeSleeve = makeTexture((ctx, s) => {
    const rng = mulberry32(1010);
    ctx.fillStyle = '#242b31';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const n = (rng() - 0.5) * 22;
        const v = Math.floor(38 + n);
        ctx.fillStyle = `rgb(${v - 2},${v + 2},${v + 6})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    ctx.fillStyle = 'rgba(148, 154, 142, 0.55)';
    ctx.fillRect(0, 18, s, 7);
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = 'rgba(92, 68, 48, 0.22)';
      ctx.fillRect(rng() * s, rng() * s, 3 + rng() * 6, 2 + rng() * 5);
    }
  });

  // 11. Брезентовые рабочие рукавицы
  const canvasGlove = makeTexture((ctx, s) => {
    const rng = mulberry32(1111);
    ctx.fillStyle = '#6f6753';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const weave = ((x + y) % 4 === 0) ? 7 : -6;
        const n = (rng() - 0.5) * 26 + weave;
        const r = Math.max(40, Math.min(155, Math.floor(108 + n)));
        const g = Math.max(36, Math.min(145, Math.floor(100 + n)));
        const b = Math.max(28, Math.min(125, Math.floor(80 + n)));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    for (let i = 0; i < 240; i++) {
      ctx.fillStyle = rng() > 0.4 ? 'rgba(34, 30, 24, 0.36)' : 'rgba(110, 62, 34, 0.28)';
      ctx.fillRect(rng() * s, rng() * s, 3 + rng() * 9, 2 + rng() * 8);
    }
    ctx.strokeStyle = 'rgba(35, 30, 22, 0.7)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(8, 8, s - 16, s - 16);
  });

  // 12. Меховой воротник
  const furCollar = makeTexture((ctx, s) => {
    const rng = mulberry32(1212);
    ctx.fillStyle = '#403c38';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const x = rng() * s;
      const y = rng() * s;
      const c = 42 + Math.floor(rng() * 52);
      ctx.fillStyle = `rgb(${c + 5},${c + 2},${c - 2})`;
      ctx.fillRect(x, y, 2, 4 + rng() * 4);
    }
  });

  // 13. Потертая строительная каска
  const hardHat = makeTexture((ctx, s) => {
    const rng = mulberry32(1313);
    ctx.fillStyle = '#b98932';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const n = (rng() - 0.5) * 24;
        ctx.fillStyle = `rgb(${Math.floor(178 + n)},${Math.floor(132 + n * 0.8)},${Math.floor(48 + n * 0.4)})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    for (let i = 0; i < 180; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(42, 38, 32, 0.35)' : 'rgba(220, 200, 145, 0.3)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 8, 2);
    }
  });

  // 14. Старый металлический корпус фонарика
  const flashlightMetal = makeTexture((ctx, s) => {
    const rng = mulberry32(1414);
    ctx.fillStyle = '#303638';
    ctx.fillRect(0, 0, s, s);
    for (let y = 26; y < 96; y += 6) {
      ctx.fillStyle = 'rgba(18, 20, 22, 0.55)';
      ctx.fillRect(0, y, s, 2);
      ctx.fillStyle = 'rgba(145, 155, 158, 0.2)';
      ctx.fillRect(0, y + 2, s, 2);
    }
    for (let i = 0; i < 240; i++) {
      ctx.fillStyle = rng() > 0.6 ? 'rgba(155, 165, 168, 0.28)' : 'rgba(115, 62, 32, 0.28)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 5, 2 + rng() * 4);
    }
    ctx.fillStyle = '#b48236';
    ctx.fillRect(0, 14, s, 6);
  });

  // 15. Старый пропуск рабочего
  const passCard = makeTexture((ctx, s) => {
    const rng = mulberry32(1515);
    ctx.fillStyle = '#c5bfb0';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = '#7e362e';
    ctx.fillRect(6, 8, s - 12, 20);
    ctx.fillStyle = '#33383b';
    ctx.fillRect(10, 36, 40, 52);
    ctx.fillStyle = '#5a5f60';
    ctx.beginPath();
    ctx.arc(30, 54, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2a2c2b';
    ctx.fillRect(58, 42, 56, 5);
    ctx.fillRect(58, 54, 48, 4);
    ctx.fillRect(58, 66, 52, 4);
    ctx.fillStyle = '#7e362e';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('№ 412', 58, 88);
    ctx.fillStyle = '#e8e2d0';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('ПРОПУСК', 36, 22);
    for (let i = 0; i < 320; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(52,46,38,0.22)' : 'rgba(215,210,198,0.2)';
      ctx.fillRect(rng() * s, rng() * s, 2 + rng() * 4, 2 + rng() * 3);
    }
  });

  // 16. Смятая записка
  const notePaper = makeTexture((ctx, s) => {
    const rng = mulberry32(1616);
    ctx.fillStyle = '#cfc9b8';
    ctx.fillRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(42, 44, 46, 0.72)';
    for (let y = 18; y < 108; y += 12) {
      ctx.fillRect(14, y, 64 + Math.floor(rng() * 36), 3);
    }
    for (let i = 0; i < 300; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(55,48,38,0.2)' : 'rgba(130,90,58,0.16)';
      ctx.fillRect(rng() * s, rng() * s, 3, 3);
    }
  });

  // 17. Темная слоистая порода карьера (железистый кварцит с ржавыми прожилками)
  const quarryRock = makeTexture((ctx, s) => {
    const rng = mulberry32(1717);
    ctx.fillStyle = '#363b3f';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      const band = Math.sin(y * 0.22) * 14 + Math.sin(y * 0.65) * 7;
      const isRustBand = (y > 28 && y < 40) || (y > 88 && y < 98);
      for (let x = 0; x < s; x += 2) {
        const wave = Math.sin((x + y * 0.6) * 0.14) * 5;
        const n = (rng() - 0.5) * 28 + band + wave;
        const r = Math.max(22, Math.min(115, Math.floor((isRustBand ? 66 : 52) + n)));
        const g = Math.max(24, Math.min(108, Math.floor((isRustBand ? 52 : 55) + n * 0.92)));
        const b = Math.max(26, Math.min(112, Math.floor((isRustBand ? 44 : 59) + n * 0.95)));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    for (let i = 0; i < 42; i++) {
      const x = Math.floor(rng() * s);
      const y = Math.floor(rng() * s);
      ctx.fillStyle = rng() > 0.35 ? 'rgba(15, 17, 20, 0.55)' : 'rgba(104, 62, 36, 0.35)';
      ctx.fillRect(x, y, 2 + Math.floor(rng() * 14), 2 + Math.floor(rng() * 5));
    }
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = 'rgba(18, 21, 24, 0.45)';
      ctx.fillRect(Math.floor(rng() * s), Math.floor(rng() * s), 2, 10 + Math.floor(rng() * 22));
    }
  });

  // 18. Темный грязный щебень и дробленая порода дна карьера
  const quarryGravel = makeTexture((ctx, s) => {
    const rng = mulberry32(1818);
    ctx.fillStyle = '#313639';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const grain = (rng() - 0.5) * 34;
        const base = 48 + grain;
        const r = Math.max(20, Math.min(108, Math.floor(base + (rng() > 0.88 ? 14 : 0))));
        const g = Math.max(22, Math.min(108, Math.floor(base + 2)));
        const b = Math.max(24, Math.min(112, Math.floor(base + 5)));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    for (let i = 0; i < 160; i++) {
      const x = Math.floor(rng() * s);
      const y = Math.floor(rng() * s);
      const v = rng();
      if (v > 0.72) ctx.fillStyle = 'rgba(92, 98, 102, 0.42)';
      else if (v > 0.32) ctx.fillStyle = 'rgba(20, 23, 26, 0.48)';
      else ctx.fillStyle = 'rgba(84, 54, 34, 0.28)';
      ctx.fillRect(x, y, 2 + Math.floor(rng() * 5), 2 + Math.floor(rng() * 4));
    }
  });

  // 19. Укатанный грязный гравий технологической дороги с колеями самосвалов
  const haulRoad = makeTexture((ctx, s) => {
    const rng = mulberry32(1919);
    ctx.fillStyle = '#3d4143';
    ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 2) {
      for (let x = 0; x < s; x += 2) {
        const grain = (rng() - 0.5) * 28;
        // Две полосы укатанного гравия и колеи от тяжелых шин
        const rutL = Math.exp(-Math.pow((x - 34) / 11, 2));
        const rutR = Math.exp(-Math.pow((x - 94) / 11, 2));
        const centerCrown = Math.exp(-Math.pow((x - 64) / 14, 2)) * 8;
        const rutDark = (rutL + rutR) * 22;
        const base = 64 + grain + centerCrown - rutDark;
        const r = Math.max(20, Math.min(118, Math.floor(base + 3)));
        const g = Math.max(22, Math.min(116, Math.floor(base + 2)));
        const b = Math.max(24, Math.min(118, Math.floor(base + 1)));
        ctx.fillStyle = `rgb(${r},${g},${b})`;
        ctx.fillRect(x, y, 2, 2);
      }
    }
    // Поперечные следы протектора карьерных шин
    ctx.fillStyle = 'rgba(18, 20, 22, 0.36)';
    for (let y = 0; y < s; y += 10) {
      ctx.fillRect(24, y, 20, 3);
      ctx.fillRect(84, (y + 5) % s, 20, 3);
    }
    // Мелкие камни и пятна мазута
    for (let i = 0; i < 120; i++) {
      const x = Math.floor(rng() * s);
      const y = Math.floor(rng() * s);
      ctx.fillStyle = rng() > 0.65 ? 'rgba(104, 108, 110, 0.42)' : 'rgba(20, 22, 24, 0.42)';
      ctx.fillRect(x, y, 2 + Math.floor(rng() * 4), 2 + Math.floor(rng() * 3));
    }
  });

  function cloneWithRepeat(baseTex, rx, ry) {
    const t = baseTex.clone();
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    return t;
  }

  return {
    concrete,
    floor,
    rustMetal,
    grating,
    hazard,
    poster,
    ore,
    thermos,
    parkaCloth,
    robeSleeve,
    canvasGlove,
    furCollar,
    hardHat,
    flashlightMetal,
    passCard,
    notePaper,
    quarryRock,
    quarryGravel,
    haulRoad,
    cloneWithRepeat,
    makeSignTexture
  };
})();
