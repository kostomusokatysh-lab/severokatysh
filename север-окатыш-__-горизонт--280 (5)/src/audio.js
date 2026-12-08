import { CONFIG } from './config.js';

// =========================================================================
// === MODULE: AUDIO (ПРОЦЕДУРНЫЙ ЗВУК НА ЧИСТОМ WEB AUDIO API) ===
// =========================================================================
export const AUDIO = (() => {
  let ctx = null;
  let masterGain = null;
  let ambientStarted = false;
  let noiseBuffer = null;
  let pinkNoiseBuffer = null;
  let pumpGain = null;
  let dieselGain = null;
  let dieselOsc1 = null;
  let dieselOsc2 = null;
  let trainGain = null;
  let trainClackTimer = 0;
  let radioGain = null;
  let radioStaticGain = null;
  let radioBus = null;
  let radioBeatTimer = 0;
  let radioStepIdx = 0;

  // Переключатель звуковой среды между Актом I ('quarry') и Актом II ('crushing')
  let activeEnv = 'quarry';
  let quarryEnvGain = null;
  let act2WindGain = null;
  let act2TrainGain = null;
  let act2TrainClackTimer = 0;
  let crusherGain = null;
  let crusherLP = null;
  let crusherOsc1 = null;
  let crusherOsc2 = null;
  let conveyorGain = null;
  let screenRattleGain = null;
  let fluorescentGain = null;
  let fluorescentCrackleTimer = 0;
  let forbiddenPulseTimer = 0;
  let forbiddenPulseSubBeat = false;

  function createNoiseBuffers(c) {
    if (!noiseBuffer) {
      const len = c.sampleRate * 3;
      noiseBuffer = c.createBuffer(1, len, c.sampleRate);
      const d = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        d[i] = Math.random() * 2 - 1;
      }
    }
    if (!pinkNoiseBuffer) {
      const len = c.sampleRate * 4;
      pinkNoiseBuffer = c.createBuffer(1, len, c.sampleRate);
      const d = pinkNoiseBuffer.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        d[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11));
        b6 = white * 0.115926;
      }
    }
  }

  function ensureContext() {
    try {
      if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = CONFIG.audioVolume;
        masterGain.connect(ctx.destination);
        createNoiseBuffers(ctx);
      }
      if (ctx.state === 'suspended') {
        ctx.resume().then(() => {
          if (!ambientStarted && ctx.state === 'running') startAmbientLayers();
        }).catch(() => {});
      }
      if (!ambientStarted && ctx.state === 'running') {
        startAmbientLayers();
      }
      return ctx;
    } catch {
      return null;
    }
  }

  function setVolume(vol) {
    const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
    if (masterGain && ctx) {
      try {
        masterGain.gain.setTargetAtTime(clamped, ctx.currentTime, 0.04);
      } catch {
        masterGain.gain.value = clamped;
      }
    }
  }

  function startAmbientLayers() {
    if (ambientStarted || !ctx || !masterGain) return;
    ambientStarted = true;
    try {
      createNoiseBuffers(ctx);

      // Общая шина фонового ветра и рокота карьера (глушится при переходе в Акт II)
      quarryEnvGain = ctx.createGain();
      quarryEnvGain.gain.value = activeEnv === 'quarry' ? 1.0 : 0.0;
      quarryEnvGain.connect(masterGain);

      // 1. Постоянный тихий гул северного ветра в каменной чаше
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = pinkNoiseBuffer;
      windSrc.loop = true;

      const windBP = ctx.createBiquadFilter();
      windBP.type = 'bandpass';
      windBP.frequency.value = 230;
      windBP.Q.value = 1.45;

      const windLP = ctx.createBiquadFilter();
      windLP.type = 'lowpass';
      windLP.frequency.value = 540;

      const windGain = ctx.createGain();
      windGain.gain.value = 0.095;

      // Медленные порывы ветра (LFO на частоту и амплитуду)
      const windLfoFreq = ctx.createOscillator();
      windLfoFreq.type = 'sine';
      windLfoFreq.frequency.value = 0.085;
      const windLfoFreqAmt = ctx.createGain();
      windLfoFreqAmt.gain.value = 95;
      windLfoFreq.connect(windLfoFreqAmt);
      windLfoFreqAmt.connect(windBP.frequency);

      const windLfoGain = ctx.createOscillator();
      windLfoGain.type = 'sine';
      windLfoGain.frequency.value = 0.14;
      const windLfoGainAmt = ctx.createGain();
      windLfoGainAmt.gain.value = 0.032;
      windLfoGain.connect(windLfoGainAmt);
      windLfoGainAmt.connect(windGain.gain);

      windSrc.connect(windBP);
      windBP.connect(windLP);
      windLP.connect(windGain);
      windGain.connect(quarryEnvGain);

      windSrc.start();
      windLfoFreq.start();
      windLfoGain.start();

      // 2. Еле слышный далекий промышленный рокот (дробилки / конвейеры наверху)
      const droneOsc1 = ctx.createOscillator();
      droneOsc1.type = 'sawtooth';
      droneOsc1.frequency.value = 41.5;

      const droneOsc2 = ctx.createOscillator();
      droneOsc2.type = 'triangle';
      droneOsc2.frequency.value = 62.0;

      const droneLP = ctx.createBiquadFilter();
      droneLP.type = 'lowpass';
      droneLP.frequency.value = 88;

      const droneGain = ctx.createGain();
      droneGain.gain.value = 0.026;

      const droneLfo = ctx.createOscillator();
      droneLfo.type = 'sine';
      droneLfo.frequency.value = 0.06;
      const droneLfoAmt = ctx.createGain();
      droneLfoAmt.gain.value = 0.008;
      droneLfo.connect(droneLfoAmt);
      droneLfoAmt.connect(droneGain.gain);

      droneOsc1.connect(droneLP);
      droneOsc2.connect(droneLP);
      droneLP.connect(droneGain);
      droneGain.connect(quarryEnvGain);

      droneOsc1.start();
      droneOsc2.start();
      droneLfo.start();

      // 3. Пространственный глухой гул насосной установки рядом с зумпфом
      const pumpOsc1 = ctx.createOscillator();
      pumpOsc1.type = 'sawtooth';
      pumpOsc1.frequency.value = 53.0;

      const pumpOsc2 = ctx.createOscillator();
      pumpOsc2.type = 'triangle';
      pumpOsc2.frequency.value = 106.5;

      const pumpLP = ctx.createBiquadFilter();
      pumpLP.type = 'lowpass';
      pumpLP.frequency.value = 155;

      const pumpPulseGain = ctx.createGain();
      pumpPulseGain.gain.value = 0.85;

      const pumpPulseLfo = ctx.createOscillator();
      pumpPulseLfo.type = 'sine';
      pumpPulseLfo.frequency.value = 6.8;
      const pumpPulseAmt = ctx.createGain();
      pumpPulseAmt.gain.value = 0.14;
      pumpPulseLfo.connect(pumpPulseAmt);
      pumpPulseAmt.connect(pumpPulseGain.gain);

      pumpGain = ctx.createGain();
      pumpGain.gain.value = 0.0;

      pumpOsc1.connect(pumpLP);
      pumpOsc2.connect(pumpLP);
      pumpLP.connect(pumpPulseGain);
      pumpPulseGain.connect(pumpGain);
      pumpGain.connect(masterGain);

      pumpOsc1.start();
      pumpOsc2.start();
      pumpPulseLfo.start();

      // 4. Пространственный приёмник у СБШ: советский транзисторный фильтр (HP 240 Гц + LP 2200 Гц)
      radioGain = ctx.createGain();
      radioGain.gain.value = 0.0;

      const radioHP = ctx.createBiquadFilter();
      radioHP.type = 'highpass';
      radioHP.frequency.value = 240;
      radioHP.Q.value = 0.7;

      const radioLP = ctx.createBiquadFilter();
      radioLP.type = 'lowpass';
      radioLP.frequency.value = 2200;
      radioLP.Q.value = 0.8;

      radioBus = radioHP;
      radioHP.connect(radioLP);
      radioLP.connect(radioGain);
      radioGain.connect(masterGain);

      const staticSrc = ctx.createBufferSource();
      staticSrc.buffer = noiseBuffer;
      staticSrc.loop = true;

      const staticBP = ctx.createBiquadFilter();
      staticBP.type = 'bandpass';
      staticBP.frequency.value = 1520;
      staticBP.Q.value = 0.9;

      // Лёгкий эфирный треск (в 3–4 раза тише хоровой мелодии)
      radioStaticGain = ctx.createGain();
      radioStaticGain.gain.value = 0.022;

      const crackleLfo = ctx.createOscillator();
      crackleLfo.type = 'sawtooth';
      crackleLfo.frequency.value = 3.4;
      const crackleAmt = ctx.createGain();
      crackleAmt.gain.value = 0.008;
      crackleLfo.connect(crackleAmt);
      crackleAmt.connect(radioStaticGain.gain);

      staticSrc.connect(staticBP);
      staticBP.connect(radioStaticGain);
      radioStaticGain.connect(radioBus);

      staticSrc.start();
      crackleLfo.start();

      // 5. Ровный приглушённый гул дизеля БелАЗа (холостой ход на площадке и в кабине)
      dieselOsc1 = ctx.createOscillator();
      dieselOsc1.type = 'sawtooth';
      dieselOsc1.frequency.value = 36.5;

      dieselOsc2 = ctx.createOscillator();
      dieselOsc2.type = 'triangle';
      dieselOsc2.frequency.value = 73.0;

      const dieselLP = ctx.createBiquadFilter();
      dieselLP.type = 'lowpass';
      dieselLP.frequency.value = 138;

      const dieselPulseGain = ctx.createGain();
      dieselPulseGain.gain.value = 0.85;

      const dieselLfo = ctx.createOscillator();
      dieselLfo.type = 'sine';
      dieselLfo.frequency.value = 6.2;
      const dieselLfoAmt = ctx.createGain();
      dieselLfoAmt.gain.value = 0.14;
      dieselLfo.connect(dieselLfoAmt);
      dieselLfoAmt.connect(dieselPulseGain.gain);

      dieselGain = ctx.createGain();
      dieselGain.gain.value = 0.0;

      dieselOsc1.connect(dieselLP);
      dieselOsc2.connect(dieselLP);
      dieselLP.connect(dieselPulseGain);
      dieselPulseGain.connect(dieselGain);
      dieselGain.connect(masterGain);

      dieselOsc1.start();
      dieselOsc2.start();
      dieselLfo.start();

      // 6. Гул рельсов и думпкаров на верхней кромке карьера
      const trainSrc = ctx.createBufferSource();
      trainSrc.buffer = pinkNoiseBuffer;
      trainSrc.loop = true;

      const trainLP = ctx.createBiquadFilter();
      trainLP.type = 'lowpass';
      trainLP.frequency.value = 260;

      trainGain = ctx.createGain();
      trainGain.gain.value = 0.0;

      trainSrc.connect(trainLP);
      trainLP.connect(trainGain);
      trainGain.connect(masterGain);
      trainSrc.start();

      // === СЛОИ АКТА II: ПОВЕРХНОСТЬ (ГОРИЗОНТ 0) И ЦЕХ ДРОБЛЕНИЯ ККД/КСД ===
      // 7. Холодный ветер на открытой верхней кромке карьера
      const a2WindSrc = ctx.createBufferSource();
      a2WindSrc.buffer = pinkNoiseBuffer;
      a2WindSrc.loop = true;

      const a2WindBP = ctx.createBiquadFilter();
      a2WindBP.type = 'bandpass';
      a2WindBP.frequency.value = 340;
      a2WindBP.Q.value = 1.65;

      const a2WindLfo = ctx.createOscillator();
      a2WindLfo.type = 'sine';
      a2WindLfo.frequency.value = 0.12;
      const a2WindLfoAmt = ctx.createGain();
      a2WindLfoAmt.gain.value = 135;
      a2WindLfo.connect(a2WindLfoAmt);
      a2WindLfoAmt.connect(a2WindBP.frequency);

      act2WindGain = ctx.createGain();
      act2WindGain.gain.value = 0.0;

      a2WindSrc.connect(a2WindBP);
      a2WindBP.connect(act2WindGain);
      act2WindGain.connect(masterGain);
      a2WindSrc.start();
      a2WindLfo.start();

      // 8. Тяжёлый гул колёс и рельсов составов думпкаров Акта II
      const a2TrainSrc = ctx.createBufferSource();
      a2TrainSrc.buffer = pinkNoiseBuffer;
      a2TrainSrc.loop = true;
      const a2TrainLP = ctx.createBiquadFilter();
      a2TrainLP.type = 'lowpass';
      a2TrainLP.frequency.value = 290;
      act2TrainGain = ctx.createGain();
      act2TrainGain.gain.value = 0.0;
      a2TrainSrc.connect(a2TrainLP);
      a2TrainLP.connect(act2TrainGain);
      act2TrainGain.connect(masterGain);
      a2TrainSrc.start();

      // 9. Давящий низкочастотный грохот и вибрация конусной дробилки ККД-1500
      crusherOsc1 = ctx.createOscillator();
      crusherOsc1.type = 'sawtooth';
      crusherOsc1.frequency.value = 33.5;

      crusherOsc2 = ctx.createOscillator();
      crusherOsc2.type = 'triangle';
      crusherOsc2.frequency.value = 50.2;

      const crusherNoiseSrc = ctx.createBufferSource();
      crusherNoiseSrc.buffer = pinkNoiseBuffer;
      crusherNoiseSrc.loop = true;
      const crusherNoiseGain = ctx.createGain();
      crusherNoiseGain.gain.value = 0.55;

      const crusherGrindLfo = ctx.createOscillator();
      crusherGrindLfo.type = 'sine';
      crusherGrindLfo.frequency.value = 1.65;
      const crusherGrindAmt = ctx.createGain();
      crusherGrindAmt.gain.value = 7.5;
      crusherGrindLfo.connect(crusherGrindAmt);
      crusherGrindAmt.connect(crusherOsc1.frequency);

      crusherLP = ctx.createBiquadFilter();
      crusherLP.type = 'lowpass';
      crusherLP.frequency.value = 260;
      crusherLP.Q.value = 1.3;

      crusherGain = ctx.createGain();
      crusherGain.gain.value = 0.0;

      crusherOsc1.connect(crusherLP);
      crusherOsc2.connect(crusherLP);
      crusherNoiseSrc.connect(crusherNoiseGain);
      crusherNoiseGain.connect(crusherLP);
      crusherLP.connect(crusherGain);
      crusherGain.connect(masterGain);

      crusherOsc1.start();
      crusherOsc2.start();
      crusherNoiseSrc.start();
      crusherGrindLfo.start();

      // 10. Монотонный гул конвейерной ленты и дребезг виброгрохота
      const convOsc = ctx.createOscillator();
      convOsc.type = 'sawtooth';
      convOsc.frequency.value = 76.0;
      const convLP = ctx.createBiquadFilter();
      convLP.type = 'bandpass';
      convLP.frequency.value = 165;
      convLP.Q.value = 1.1;
      const convNoise = ctx.createBufferSource();
      convNoise.buffer = pinkNoiseBuffer;
      convNoise.loop = true;
      const convNoiseG = ctx.createGain();
      convNoiseG.gain.value = 0.4;

      conveyorGain = ctx.createGain();
      conveyorGain.gain.value = 0.0;

      convOsc.connect(convLP);
      convNoise.connect(convNoiseG);
      convNoiseG.connect(convLP);
      convLP.connect(conveyorGain);
      conveyorGain.connect(masterGain);
      convOsc.start();
      convNoise.start();

      const rattleSrc = ctx.createBufferSource();
      rattleSrc.buffer = noiseBuffer;
      rattleSrc.loop = true;
      const rattleBP = ctx.createBiquadFilter();
      rattleBP.type = 'bandpass';
      rattleBP.frequency.value = 740;
      rattleBP.Q.value = 2.6;
      const rattleMod = ctx.createGain();
      rattleMod.gain.value = 0.6;
      const rattleLfo = ctx.createOscillator();
      rattleLfo.type = 'square';
      rattleLfo.frequency.value = 14.5;
      const rattleLfoAmt = ctx.createGain();
      rattleLfoAmt.gain.value = 0.35;
      rattleLfo.connect(rattleLfoAmt);
      rattleLfoAmt.connect(rattleMod.gain);

      screenRattleGain = ctx.createGain();
      screenRattleGain.gain.value = 0.0;
      rattleSrc.connect(rattleBP);
      rattleBP.connect(rattleMod);
      rattleMod.connect(screenRattleGain);
      screenRattleGain.connect(masterGain);
      rattleSrc.start();
      rattleLfo.start();

      // 11. Гудение люминесцентной лампы в столовой ЦД-1 (100 Гц дроссель)
      const flOsc1 = ctx.createOscillator();
      flOsc1.type = 'sawtooth';
      flOsc1.frequency.value = 100.0;
      const flOsc2 = ctx.createOscillator();
      flOsc2.type = 'triangle';
      flOsc2.frequency.value = 200.5;
      const flBP = ctx.createBiquadFilter();
      flBP.type = 'bandpass';
      flBP.frequency.value = 320;
      flBP.Q.value = 2.2;

      fluorescentGain = ctx.createGain();
      fluorescentGain.gain.value = 0.0;
      flOsc1.connect(flBP);
      flOsc2.connect(flBP);
      flBP.connect(fluorescentGain);
      fluorescentGain.connect(masterGain);
      flOsc1.start();
      flOsc2.start();
    } catch {}
  }

  function setEnvironment(envName = 'quarry') {
    activeEnv = envName === 'crushing' ? 'crushing' : 'quarry';
    if (!ctx) return;
    try {
      const t = ctx.currentTime;
      const isQuarry = activeEnv === 'quarry';
      if (quarryEnvGain) quarryEnvGain.gain.setTargetAtTime(isQuarry ? 1.0 : 0.0, t, 0.14);
      if (!isQuarry) {
        if (pumpGain) pumpGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (radioGain) radioGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (dieselGain) dieselGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (trainGain) trainGain.gain.setTargetAtTime(0.0, t, 0.10);
      } else {
        if (act2WindGain) act2WindGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (act2TrainGain) act2TrainGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (crusherGain) crusherGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (conveyorGain) conveyorGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (screenRattleGain) screenRattleGain.gain.setTargetAtTime(0.0, t, 0.10);
        if (fluorescentGain) fluorescentGain.gain.setTargetAtTime(0.0, t, 0.10);
      }
    } catch {}
  }

  function updateAct2Environment(dt, opts = {}) {
    if (!ctx || activeEnv !== 'crushing') return;
    try {
      const t = ctx.currentTime;
      const {
        surfaceWind = 0,
        trainProximity = 0,
        trainSpeedRatio = 1,
        inTunnel = false,
        crusherLevel = 0,
        crusherMuffle = 0,
        crusherLoad = 0.5,
        conveyorLevel = 0,
        screenLevel = 0,
        fluorescentLevel = 0,
        fluorescentFlickering = false,
        forbiddenDoorProx = 0
      } = opts;

      if (act2WindGain) {
        act2WindGain.gain.setTargetAtTime(Math.max(0, Math.min(0.14, surfaceWind * 0.115)), t, 0.15);
      }

      if (act2TrainGain) {
        const rumble = Math.max(0, Math.min(0.32, trainProximity * (inTunnel ? 0.28 : 0.18) * (0.35 + 0.65 * trainSpeedRatio)));
        act2TrainGain.gain.setTargetAtTime(rumble, t, 0.12);
      }

      if (trainProximity > 0.04 && trainSpeedRatio > 0.08) {
        act2TrainClackTimer -= dt;
        if (act2TrainClackTimer <= 0) {
          const baseInt = Math.max(0.24, 0.85 / Math.max(0.25, trainSpeedRatio));
          act2TrainClackTimer = baseInt + Math.random() * 0.06;
          const v = Math.min(0.22, trainProximity * (inTunnel ? 0.19 : 0.13));
          playNoiseBurst(0.055, inTunnel ? 520 : 720, v, 2.2, 0.0);
          playTone(inTunnel ? 105 : 132, 54, 0.065, 'triangle', v * 0.7, 0.0);
          playNoiseBurst(0.05, inTunnel ? 580 : 790, v * 0.88, 2.5, 0.12);
          playTone(inTunnel ? 112 : 140, 60, 0.058, 'triangle', v * 0.6, 0.12);
        }
      }

      if (crusherGain && crusherLP) {
        const muffledAtten = 1.0 - crusherMuffle * 0.62;
        const cGain = Math.max(0, Math.min(0.26, crusherLevel * muffledAtten * (0.12 + 0.09 * crusherLoad)));
        crusherGain.gain.setTargetAtTime(cGain, t, 0.14);
        const cutoff = 350 - crusherMuffle * 245 + crusherLoad * 75;
        crusherLP.frequency.setTargetAtTime(Math.max(75, cutoff), t, 0.14);
        if (crusherOsc1 && crusherOsc2) {
          const baseF = 30.0 + crusherLoad * 11.0;
          crusherOsc1.frequency.setTargetAtTime(baseF, t, 0.25);
          crusherOsc2.frequency.setTargetAtTime(baseF * 1.5, t, 0.25);
        }
      }

      if (conveyorGain) {
        conveyorGain.gain.setTargetAtTime(Math.max(0, Math.min(0.14, conveyorLevel * 0.095)), t, 0.14);
      }

      if (screenRattleGain) {
        screenRattleGain.gain.setTargetAtTime(Math.max(0, Math.min(0.11, screenLevel * 0.078)), t, 0.12);
      }

      if (fluorescentGain) {
        const flTarget = Math.max(0, Math.min(0.075, fluorescentLevel * (fluorescentFlickering ? 0.058 : 0.036)));
        fluorescentGain.gain.setTargetAtTime(flTarget, t, 0.06);
        if (fluorescentLevel > 0.18 && fluorescentFlickering) {
          fluorescentCrackleTimer -= dt;
          if (fluorescentCrackleTimer <= 0) {
            fluorescentCrackleTimer = 0.09 + Math.random() * 0.34;
            playNoiseBurst(0.028, 2400 + Math.random() * 900, fluorescentLevel * 0.045, 3.8);
          }
        }
      }

      // Глухой ритмичный пульс за заклёпанной дверью «ПОСТОРОННИМ ВХОД ЗАПРЕЩЁН»
      if (forbiddenDoorProx > 0.05) {
        forbiddenPulseTimer -= dt;
        if (forbiddenPulseTimer <= 0) {
          const vol = Math.min(0.26, forbiddenDoorProx * forbiddenDoorProx * 0.25);
          if (!forbiddenPulseSubBeat) {
            // 1-й тяжёлый глухой удар
            playTone(54, 27, 0.34, 'sine', vol);
            playNoiseBurst(0.18, 92, vol * 0.45, 1.1, 0, 'lowpass');
            forbiddenPulseSubBeat = true;
            forbiddenPulseTimer = 0.26;
          } else {
            // 2-й чуть более тихий ответный толчок
            playTone(46, 24, 0.28, 'sine', vol * 0.72);
            playNoiseBurst(0.14, 78, vol * 0.32, 1.2, 0, 'lowpass');
            forbiddenPulseSubBeat = false;
            forbiddenPulseTimer = 0.86;
          }
        }
      }
    } catch {}
  }

  function updatePumpHum(playerPos, pumpPos, isRunning, boost = 1.0) {
    if (!ctx || !pumpGain || !playerPos || !pumpPos) return;
    try {
      let target = 0.0;
      if (isRunning) {
        const dist = playerPos.distanceTo(pumpPos);
        const maxDist = boost > 1.2 ? 48.0 : 34.0;
        if (dist < maxDist) {
          const atten = 1.0 - dist / maxDist;
          target = Math.min(0.42, atten * atten * 0.125 * boost);
        }
      }
      pumpGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
    } catch {}
  }

  // Узнаваемое мрачное минорное остинато на 3/4: 4 такта по 3 доли (Dm → C → Bb → Am)
  const RADIO_OSTINATO_BARS = [
    { bass: 146.83, chord: [293.66, 349.23, 440.00] }, // Dm
    { bass: 130.81, chord: [261.63, 329.63, 392.00] }, // C
    { bass: 116.54, chord: [233.08, 293.66, 349.23] }, // Bb
    { bass: 110.00, chord: [220.00, 261.63, 329.63] }  // Am
  ];

  function playRadioChoralStep(bar, beatIdx) {
    if (!ctx || !radioBus) return;
    try {
      const t0 = ctx.currentTime;
      const isAccent = (beatIdx === 0);
      const dur = isAccent ? 0.62 : 0.46;

      // Глухой акцентированный удар на 1-й доле каждого такта
      if (isAccent) {
        const thump = ctx.createOscillator();
        const tg = ctx.createGain();
        thump.type = 'triangle';
        thump.frequency.setValueAtTime(bar.bass * 1.12, t0);
        thump.frequency.exponentialRampToValueAtTime(bar.bass * 0.5, t0 + 0.16);
        tg.gain.setValueAtTime(0.001, t0);
        tg.gain.linearRampToValueAtTime(0.16, t0 + 0.015);
        tg.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.28);
        thump.connect(tg);
        tg.connect(radioBus);
        thump.start(t0);
        thump.stop(t0 + 0.30);
      }

      // Тянущийся 3-голосный хоровой / органный аккорд с лёгкой расстройкой старой плёнки
      const chordVol = isAccent ? 0.145 : 0.095;
      for (let i = 0; i < bar.chord.length; i++) {
        const oscA = ctx.createOscillator();
        const oscB = ctx.createOscillator();
        const g = ctx.createGain();

        oscA.type = i === 0 ? 'triangle' : 'sawtooth';
        oscB.type = 'triangle';

        const baseFreq = isAccent ? bar.chord[i] : bar.chord[i] * (i === 2 ? 1.0 : 1.0);
        const drift = (Math.random() - 0.5) * 10;
        oscA.frequency.setValueAtTime(baseFreq, t0);
        oscA.detune.setValueAtTime(drift - 6, t0);
        oscB.frequency.setValueAtTime(baseFreq, t0);
        oscB.detune.setValueAtTime(drift + 7, t0);

        const voiceGain = chordVol / bar.chord.length;
        g.gain.setValueAtTime(0.0008, t0);
        g.gain.linearRampToValueAtTime(voiceGain, t0 + 0.045);
        g.gain.setValueAtTime(voiceGain * 0.82, t0 + dur * 0.65);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

        oscA.connect(g);
        oscB.connect(g);
        g.connect(radioBus);

        oscA.start(t0);
        oscB.start(t0);
        oscA.stop(t0 + dur + 0.03);
        oscB.stop(t0 + dur + 0.03);
      }
    } catch {}
  }

  function updateRadio(dt, playerPos, radioPos, isOn) {
    if (!ctx || !radioGain || !playerPos || !radioPos) return;
    try {
      let target = 0.0;
      const dist = playerPos.distanceTo(radioPos);
      const maxDist = 25.0;
      if (isOn && dist < maxDist) {
        const atten = Math.max(0, 1.0 - dist / maxDist);
        // Отчётливая слышимость в радиусе 22 м
        target = Math.min(0.46, Math.pow(atten, 1.45) * 0.44);
      }
      radioGain.gain.setTargetAtTime(target, ctx.currentTime, 0.08);

      if (isOn && dist < maxDist) {
        radioBeatTimer -= dt;
        if (radioBeatTimer <= 0) {
          const barIdx = Math.floor(radioStepIdx / 3) % RADIO_OSTINATO_BARS.length;
          const beatIdx = radioStepIdx % 3;
          playRadioChoralStep(RADIO_OSTINATO_BARS[barIdx], beatIdx);
          radioStepIdx = (radioStepIdx + 1) % (RADIO_OSTINATO_BARS.length * 3);
          radioBeatTimer = 0.54; // ~111 BPM, 3/4
        }
      }
    } catch {}
  }

  function updateTruckDiesel(dt, playerPos, truckPos, isDriving = false, inCab = false) {
    if (!ctx || !dieselGain || !dieselOsc1 || !dieselOsc2) return;
    try {
      let target = 0.0;
      if (inCab) {
        target = isDriving ? 0.165 : 0.12;
      } else if (playerPos && truckPos) {
        const dist = playerPos.distanceTo(truckPos);
        const maxDist = 36.0;
        if (dist < maxDist) {
          const atten = 1.0 - dist / maxDist;
          target = atten * atten * (isDriving ? 0.13 : 0.105);
        }
      }
      dieselGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
      const baseF = inCab ? (isDriving ? 45.5 : 35.0) : (isDriving ? 42.0 : 34.5);
      dieselOsc1.frequency.setTargetAtTime(baseF, ctx.currentTime, 0.18);
      dieselOsc2.frequency.setTargetAtTime(baseF * 2.0, ctx.currentTime, 0.18);
    } catch {}
  }

  function updateRimTrainAudio(dt, playerPos, nearestCarPos) {
    if (!ctx || !trainGain || !playerPos || !nearestCarPos) return;
    try {
      const dist = playerPos.distanceTo(nearestCarPos);
      const maxDist = 145.0;
      let target = 0.0;
      if (dist < maxDist && playerPos.y > 120) {
        const atten = Math.max(0, 1.0 - dist / maxDist);
        target = atten * atten * 0.22;
        trainClackTimer -= dt;
        if (trainClackTimer <= 0) {
          trainClackTimer = 0.68 + Math.random() * 0.12;
          const v = atten * atten * 0.14;
          playNoiseBurst(0.055, 680, v, 2.4, 0.0);
          playTone(125, 62, 0.06, 'triangle', v * 0.65, 0.0);
          playNoiseBurst(0.05, 760, v * 0.85, 2.6, 0.14);
          playTone(132, 68, 0.055, 'triangle', v * 0.55, 0.14);
        }
      }
      trainGain.gain.setTargetAtTime(target, ctx.currentTime, 0.15);
    } catch {}
  }

  function playNoiseBurst(duration, freq, gainVal, q = 1.2, delay = 0, filterType = 'bandpass') {
    const c = ensureContext();
    if (!c || !masterGain) return;
    try {
      const sampleCount = Math.max(64, Math.floor(c.sampleRate * duration));
      const buf = c.createBuffer(1, sampleCount, c.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.35));
      }
      const src = c.createBufferSource();
      src.buffer = buf;

      const filter = c.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.value = freq;
      filter.Q.value = q;

      const t0 = c.currentTime + delay;
      const g = c.createGain();
      g.gain.setValueAtTime(Math.max(0.0005, gainVal), t0);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + duration);

      src.connect(filter);
      filter.connect(g);
      g.connect(masterGain);
      src.start(t0);
    } catch {}
  }

  function playTone(freq, endFreq, duration, type = 'square', gainVal = 0.04, delay = 0) {
    const c = ensureContext();
    if (!c || !masterGain) return;
    try {
      const t0 = c.currentTime + delay;
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t0);
      osc.frequency.exponentialRampToValueAtTime(Math.max(18, endFreq), t0 + duration);
      g.gain.setValueAtTime(Math.max(0.0005, gainVal), t0);
      g.gain.exponentialRampToValueAtTime(0.0005, t0 + duration);
      osc.connect(g);
      g.connect(masterGain);
      osc.start(t0);
      osc.stop(t0 + duration + 0.01);
    } catch {}
  }

  return {
    unlock: ensureContext,
    setVolume,
    setEnvironment,
    updateAct2Environment,
    updatePumpHum,
    updateRadio,
    updateTruckDiesel,
    updateRimTrainAudio,
    // Хлюпающие шаги по ледяной воде в затопленном зумпфе
    stepWater(heavy = false) {
      const v = heavy ? 1.25 : 1.0;
      playNoiseBurst(0.19, 440 + Math.random() * 140, 0.095 * v, 1.15);
      playNoiseBurst(0.13, 1220 + Math.random() * 320, 0.048 * v, 1.8, 0.028);
      playTone(190 + Math.random() * 45, 78, 0.13, 'sine', 0.055 * v, 0.01);
    },
    // Глухие шаги по гравию / металлу в ритм покачиванию камеры
    step(heavy = false, metal = false) {
      if (metal) {
        playNoiseBurst(0.09, 620 + Math.random() * 140, heavy ? 0.085 : 0.055, 3.0);
        playTone(145, 68, 0.085, 'triangle', heavy ? 0.055 : 0.035);
      } else {
        // Гравий: глухой удар ботинка + хруст мелкого щебня под подошвой
        const v = heavy ? 1.35 : 1.0;
        playTone(84 + Math.random() * 12, 36, 0.09, 'sine', 0.048 * v);
        playNoiseBurst(0.095, 240 + Math.random() * 75, 0.068 * v, 1.0);
        playNoiseBurst(0.065, 920 + Math.random() * 340, 0.034 * v, 1.8, 0.018);
        playNoiseBurst(0.05, 1480 + Math.random() * 420, 0.022 * v, 2.2, 0.038);
      }
    },
    // Металлический скрип при открытии/закрытии дверей бытовки и поста
    doorCreak(opening = true) {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        // Щелчок стальной защелки
        playNoiseBurst(0.045, 1180, 0.075, 2.8);
        playTone(230, 105, 0.065, 'triangle', 0.045);

        // Протяжный ржавый скрип петель
        const dur = opening ? 0.56 : 0.46;
        const oscA = c.createOscillator();
        const oscB = c.createOscillator();
        oscA.type = 'sawtooth';
        oscB.type = 'triangle';

        if (opening) {
          oscA.frequency.setValueAtTime(185, t0 + 0.03);
          oscA.frequency.exponentialRampToValueAtTime(325, t0 + 0.24);
          oscA.frequency.exponentialRampToValueAtTime(248, t0 + dur);
          oscB.frequency.setValueAtTime(274, t0 + 0.03);
          oscB.frequency.exponentialRampToValueAtTime(482, t0 + 0.28);
          oscB.frequency.exponentialRampToValueAtTime(355, t0 + dur);
        } else {
          oscA.frequency.setValueAtTime(295, t0 + 0.02);
          oscA.frequency.exponentialRampToValueAtTime(168, t0 + 0.28);
          oscA.frequency.exponentialRampToValueAtTime(195, t0 + dur);
          oscB.frequency.setValueAtTime(438, t0 + 0.02);
          oscB.frequency.exponentialRampToValueAtTime(242, t0 + 0.30);
          oscB.frequency.exponentialRampToValueAtTime(280, t0 + dur);
        }

        const bp = c.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(opening ? 680 : 540, t0 + 0.02);
        bp.frequency.linearRampToValueAtTime(opening ? 940 : 420, t0 + dur);
        bp.Q.value = 5.2;

        const g = c.createGain();
        g.gain.setValueAtTime(0.0008, t0 + 0.02);
        g.gain.linearRampToValueAtTime(0.065, t0 + 0.11);
        g.gain.linearRampToValueAtTime(0.038, t0 + dur * 0.65);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

        oscA.connect(bp);
        oscB.connect(bp);
        bp.connect(g);
        g.connect(masterGain);

        oscA.start(t0 + 0.02);
        oscB.start(t0 + 0.02);
        oscA.stop(t0 + dur + 0.02);
        oscB.stop(t0 + dur + 0.02);

        if (!opening) {
          // Глухой металлический удар при закрытии двери
          playNoiseBurst(0.11, 240, 0.095, 1.3, dur - 0.05);
          playTone(92, 38, 0.12, 'sine', 0.075, dur - 0.05);
        }
      } catch {}
    },
    // Тяжелый низкочастотный раскатистый грохот далекой отбойки с эхом от стен карьера
    distantBlast(distance = 450) {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        createNoiseBuffers(c);
        const t0 = c.currentTime;
        const norm = Math.max(0.45, Math.min(1.0, 1.28 - distance / 820));

        // 1. Основная низкочастотная ударная волна
        const sub = c.createOscillator();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(62, t0);
        sub.frequency.exponentialRampToValueAtTime(21, t0 + 1.85);
        const subG = c.createGain();
        subG.gain.setValueAtTime(0.001, t0);
        subG.gain.linearRampToValueAtTime(0.42 * norm, t0 + 0.055);
        subG.gain.exponentialRampToValueAtTime(0.001, t0 + 2.1);
        sub.connect(subG);
        subG.connect(masterGain);
        sub.start(t0);
        sub.stop(t0 + 2.15);

        // 2. Раскатистый низкий грохот + 3 затухающих эха от каменных уступов
        const taps = [
          { delay: 0.00, dur: 2.6, lpStart: 210, lpEnd: 58, gain: 0.44 * norm },
          { delay: 0.58, dur: 2.3, lpStart: 155, lpEnd: 50, gain: 0.25 * norm },
          { delay: 1.28, dur: 2.2, lpStart: 118, lpEnd: 44, gain: 0.15 * norm },
          { delay: 2.12, dur: 2.0, lpStart: 88,  lpEnd: 38, gain: 0.085 * norm }
        ];

        for (const tap of taps) {
          const src = c.createBufferSource();
          src.buffer = pinkNoiseBuffer;
          src.loop = true;

          const lp = c.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(tap.lpStart, t0 + tap.delay);
          lp.frequency.exponentialRampToValueAtTime(tap.lpEnd, t0 + tap.delay + tap.dur);

          const g = c.createGain();
          g.gain.setValueAtTime(0.0008, t0 + tap.delay);
          g.gain.linearRampToValueAtTime(tap.gain, t0 + tap.delay + 0.08);
          g.gain.exponentialRampToValueAtTime(0.0008, t0 + tap.delay + tap.dur);

          src.connect(lp);
          lp.connect(g);
          g.connect(masterGain);

          src.start(t0 + tap.delay, Math.random() * 1.5);
          src.stop(t0 + tap.delay + tap.dur + 0.05);
        }
      } catch {}
    },
    land(impact = 1.0) {
      const v = Math.min(1.5, Math.max(0.4, impact));
      playNoiseBurst(0.14, 175, 0.10 * v, 0.9);
      playNoiseBurst(0.09, 860, 0.045 * v, 1.5, 0.015);
      playTone(75, 34, 0.14, 'sine', 0.085 * v);
    },
    mantle() {
      playNoiseBurst(0.22, 300, 0.075, 1.4);
      playTone(95, 55, 0.18, 'triangle', 0.05);
    },
    lever() {
      playNoiseBurst(0.08, 900, 0.08, 2.5);
      playTone(220, 95, 0.12, 'sawtooth', 0.05);
    },
    // Тяжелый скрип и срыв заклинившего вентиля
    valveTurn() {
      playNoiseBurst(0.18, 420, 0.09, 2.8);
      playTone(170, 295, 0.24, 'sawtooth', 0.055);
      playTone(295, 195, 0.28, 'triangle', 0.05, 0.22);
      playNoiseBurst(0.12, 760, 0.06, 3.2, 0.24);
    },
    // Глухой срыв автомата (перегрузка старого насоса)
    breakerTrip() {
      playNoiseBurst(0.055, 1150, 0.12, 2.2);
      playTone(165, 52, 0.14, 'square', 0.075);
      playTone(68, 32, 0.22, 'sine', 0.09, 0.02);
    },
    // Низкий пневматический клаксон карьерного БелАЗа
    truckHorn(distance = 12) {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        const atten = Math.max(0.14, Math.min(1.0, 1.0 - distance / 52.0));
        const dur = 0.88;

        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(520, t0);
        lp.frequency.exponentialRampToValueAtTime(340, t0 + dur);

        const g = c.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.20 * atten, t0 + 0.06);
        g.gain.setValueAtTime(0.18 * atten, t0 + dur - 0.18);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);

        for (const [fStart, fMain, type] of [[104, 112, 'sawtooth'], [134, 141.5, 'sawtooth'], [56, 56, 'triangle']]) {
          const osc = c.createOscillator();
          osc.type = type;
          osc.frequency.setValueAtTime(fStart, t0);
          osc.frequency.linearRampToValueAtTime(fMain, t0 + 0.07);
          osc.frequency.setValueAtTime(fMain, t0 + dur - 0.15);
          osc.frequency.linearRampToValueAtTime(fMain * 0.96, t0 + dur);
          osc.connect(lp);
          osc.start(t0);
          osc.stop(t0 + dur + 0.03);
        }

        lp.connect(g);
        g.connect(masterGain);
      } catch {}
    },
    // Быстрая лёгкая сейсмическая дрожь по породе (через 0.25 с после вспышек отбойки)
    seismicTremor(distance = 450) {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        const norm = Math.max(0.35, Math.min(0.95, 1.15 - distance / 900));
        const osc = c.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(46, t0);
        osc.frequency.exponentialRampToValueAtTime(28, t0 + 0.45);
        const g = c.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.16 * norm, t0 + 0.04);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.48);
        osc.connect(g);
        g.connect(masterGain);
        osc.start(t0);
        osc.stop(t0 + 0.52);
        playNoiseBurst(0.36, 95, 0.08 * norm, 0.9, 0, 'lowpass');
      } catch {}
    },
    // Щелчок тумблера радиоприёмника у СБШ
    radioToggle(on = true) {
      ensureContext();
      playNoiseBurst(0.04, on ? 1600 : 1100, 0.075, 3.2);
      playTone(on ? 380 : 280, on ? 560 : 180, 0.04, 'square', 0.032);
      if (on) {
        playNoiseBurst(0.14, 1650, 0.038, 1.3, 0.04);
      }
    },
    // Тактильный щелчок тумблера пульта бункера или замера
    switchClick() {
      ensureContext();
      playNoiseBurst(0.032, 1850, 0.07, 3.6);
      playTone(460, 290, 0.036, 'square', 0.032);
    },
    // Мощная продувка сжатым воздухом по шлангу СБШ в скважину №3
    airPurge() {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        createNoiseBuffers(c);
        const t0 = c.currentTime;
        const src = c.createBufferSource();
        src.buffer = noiseBuffer;
        src.loop = true;
        const bp = c.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1450, t0);
        bp.frequency.exponentialRampToValueAtTime(620, t0 + 2.0);
        bp.Q.value = 1.1;
        const g = c.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.24, t0 + 0.08);
        g.gain.setValueAtTime(0.18, t0 + 1.45);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 2.15);
        src.connect(bp);
        bp.connect(g);
        g.connect(masterGain);
        src.start(t0);
        src.stop(t0 + 2.2);
        playTone(165, 95, 0.35, 'sawtooth', 0.05);
      } catch {}
    },
    // Глухой металлический звон на глубине 16 м в скважине №5 (лот ударился о пустое железо)
    metalHollowRing() {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        for (const [f, vol, dur] of [[196, 0.11, 1.35], [311, 0.065, 1.05], [488, 0.035, 0.72]]) {
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t0);
          osc.frequency.exponentialRampToValueAtTime(f * 0.985, t0 + dur);
          g.gain.setValueAtTime(0.001, t0);
          g.gain.linearRampToValueAtTime(vol, t0 + 0.015);
          g.gain.exponentialRampToValueAtTime(0.0005, t0 + dur);
          osc.connect(g);
          g.connect(masterGain);
          osc.start(t0);
          osc.stop(t0 + dur + 0.04);
        }
        playNoiseBurst(0.07, 460, 0.08, 3.2);
      } catch {}
    },
    // Бульканье при заливке эмульсионного геля в скважину
    gelPourTick() {
      const base = 185 + Math.random() * 95;
      playTone(base, base * 1.48, 0.11, 'sine', 0.048);
      playNoiseBurst(0.09, 520 + Math.random() * 240, 0.035, 2.2, 0.02);
    },
    // Скрежет и засыпка буровой крошки лопатой
    shovelDig() {
      playNoiseBurst(0.16, 480 + Math.random() * 180, 0.085, 1.3);
      playNoiseBurst(0.12, 1320 + Math.random() * 380, 0.045, 2.0, 0.05);
      playTone(118, 62, 0.11, 'triangle', 0.04);
    },
    // Тихий сухой звук скрутки обесточенного провода (без искр)
    wireSplice() {
      playNoiseBurst(0.06, 1280 + Math.random() * 240, 0.045, 3.4);
      playTone(260 + Math.random() * 50, 190, 0.065, 'triangle', 0.026);
    },
    // Протяжные карьерные сирены с эхом от стен (alarm / warn1 / combat2 / allclear3)
    sirenSignal(kind = 'warn1') {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        const playHorn = (delay, dur, fLow, fHigh, vol = 0.16) => {
          for (const [echoDelay, echoGain] of [[0, vol], [0.55, vol * 0.36], [1.22, vol * 0.15]]) {
            const st = t0 + delay + echoDelay;
            const lp = c.createBiquadFilter();
            lp.type = 'lowpass';
            lp.frequency.value = echoDelay === 0 ? 1350 : 780;

            const g = c.createGain();
            g.gain.setValueAtTime(0.0008, st);
            g.gain.linearRampToValueAtTime(echoGain, st + 0.18);
            g.gain.setValueAtTime(echoGain * 0.92, st + Math.max(0.2, dur - 0.25));
            g.gain.exponentialRampToValueAtTime(0.0008, st + dur);

            for (const det of [-5, 5]) {
              const osc = c.createOscillator();
              osc.type = 'sawtooth';
              osc.detune.value = det;
              osc.frequency.setValueAtTime(fLow, st);
              osc.frequency.linearRampToValueAtTime(fHigh, st + 0.32);
              osc.frequency.setValueAtTime(fHigh, st + Math.max(0.34, dur - 0.28));
              osc.frequency.linearRampToValueAtTime(fLow * 0.94, st + dur);
              osc.connect(lp);
              osc.start(st);
              osc.stop(st + dur + 0.04);
            }
            lp.connect(g);
            g.connect(masterGain);
          }
        };

        if (kind === 'alarm') {
          // Далёкая тревожная сирена на верхних уступах
          playHorn(0.0, 2.3, 330, 520, 0.085);
          playHorn(2.6, 2.3, 330, 520, 0.075);
        } else if (kind === 'warn1') {
          // 1-й сигнал: 1 длинный гудок
          playHorn(0.0, 2.4, 245, 295, 0.16);
        } else if (kind === 'combat2') {
          // 2-й сигнал: 2 длинных гудка
          playHorn(0.0, 1.9, 255, 315, 0.17);
          playHorn(2.35, 2.1, 255, 315, 0.17);
        } else {
          // 3-й сигнал (отбой): 3 коротких гудка
          playHorn(0.0, 0.65, 295, 330, 0.15);
          playHorn(0.95, 0.65, 295, 330, 0.15);
          playHorn(1.90, 0.85, 295, 330, 0.15);
        }
      } catch {}
    },
    // Близкий оглушительный каскад взрывов блока №4 (6 скважин) с мощным басом и эхом
    block4BlastCascade() {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        createNoiseBuffers(c);
        const t0 = c.currentTime;
        for (let i = 0; i < 6; i++) {
          const delay = i * 0.16;
          const st = t0 + delay;

          const sub = c.createOscillator();
          sub.type = 'sine';
          sub.frequency.setValueAtTime(76 - i * 3, st);
          sub.frequency.exponentialRampToValueAtTime(22, st + 1.35);
          const sg = c.createGain();
          sg.gain.setValueAtTime(0.001, st);
          sg.gain.linearRampToValueAtTime(0.36, st + 0.03);
          sg.gain.exponentialRampToValueAtTime(0.001, st + 1.55);
          sub.connect(sg);
          sg.connect(masterGain);
          sub.start(st);
          sub.stop(st + 1.6);

          const src = c.createBufferSource();
          src.buffer = pinkNoiseBuffer;
          src.loop = true;
          const lp = c.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(420, st);
          lp.frequency.exponentialRampToValueAtTime(68, st + 2.4);
          const ng = c.createGain();
          ng.gain.setValueAtTime(0.001, st);
          ng.gain.linearRampToValueAtTime(0.38, st + 0.04);
          ng.gain.exponentialRampToValueAtTime(0.0008, st + 2.6);
          src.connect(lp);
          lp.connect(ng);
          ng.connect(masterGain);
          src.start(st, Math.random() * 1.4);
          src.stop(st + 2.65);
        }
      } catch {}
    },
    // Сухой стук мелких камешков по бетонной крыше поста наблюдения после взрыва
    roofPebbleClatter() {
      for (let i = 0; i < 16; i++) {
        const d = 0.08 + i * 0.14 + Math.random() * 0.18;
        const f = 540 + Math.random() * 1100;
        playNoiseBurst(0.045, f, 0.03 + Math.random() * 0.055, 2.6, d);
        playTone(180 + Math.random() * 140, 82, 0.04, 'triangle', 0.025, d);
      }
    },
    flashlightClick(on = true) {
      playNoiseBurst(0.035, on ? 1850 : 1350, 0.075, 4.0);
      playTone(on ? 520 : 390, on ? 740 : 240, 0.032, 'square', 0.032);
    },
    rustle() {
      playNoiseBurst(0.09, 480, 0.045, 1.6);
    },
    pickup(mass = 1) {
      const f = mass >= 5 ? 110 : 320;
      playTone(f, f * 0.7, 0.09, 'triangle', 0.05);
    },
    drop(mass = 1) {
      if (mass >= 5) {
        playNoiseBurst(0.16, 150, 0.11, 1.0);
        playTone(72, 32, 0.15, 'sine', 0.09);
      } else {
        playNoiseBurst(0.08, 950, 0.06, 3.5);
        playTone(460, 220, 0.08, 'triangle', 0.04);
      }
    },
    voiceBlip() {
      playTone(135 + Math.random() * 28, 110, 0.035, 'square', 0.015);
    },
    // Далёкий двутоновый гудок маневрового тепловоза на верхней кромке карьера
    trainHorn(distance = 45) {
      const c = ensureContext();
      if (!c || !masterGain) return;
      try {
        const t0 = c.currentTime;
        const atten = Math.max(0.12, Math.min(1.0, 1.0 - distance / 135.0));
        const dur = 1.65;
        const lp = c.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(640, t0);
        lp.frequency.exponentialRampToValueAtTime(420, t0 + dur);
        const g = c.createGain();
        g.gain.setValueAtTime(0.001, t0);
        g.gain.linearRampToValueAtTime(0.16 * atten, t0 + 0.14);
        g.gain.setValueAtTime(0.15 * atten, t0 + dur - 0.32);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
        for (const [f, type] of [[186, 'sawtooth'], [234, 'sawtooth'], [93, 'triangle']]) {
          const osc = c.createOscillator();
          osc.type = type;
          osc.frequency.setValueAtTime(f * 0.98, t0);
          osc.frequency.linearRampToValueAtTime(f, t0 + 0.15);
          osc.frequency.setValueAtTime(f, t0 + dur - 0.25);
          osc.frequency.linearRampToValueAtTime(f * 0.96, t0 + dur);
          osc.connect(lp);
          osc.start(t0);
          osc.stop(t0 + dur + 0.04);
        }
        lp.connect(g);
        g.connect(masterGain);
      } catch {}
    },
    // Тяжёлый щелчок и лязг рычага тормозного семафора
    semaphoreClank() {
      playNoiseBurst(0.11, 620, 0.13, 2.2);
      playTone(175, 72, 0.14, 'sawtooth', 0.08);
      playNoiseBurst(0.14, 1180, 0.08, 3.0, 0.09);
      playTone(260, 118, 0.16, 'triangle', 0.06, 0.11);
    },
    // Тиканье настенных часов в будке стрелочника
    clockTick(volume = 0.04) {
      playNoiseBurst(0.018, 2200, volume, 4.5);
      playTone(980, 520, 0.016, 'square', volume * 0.45);
    },
    // Глухое захлопывание стальных ворот приёмной галереи за поездом
    tunnelGateSlam() {
      playNoiseBurst(0.32, 160, 0.24, 0.9, 0, 'lowpass');
      playTone(68, 26, 0.42, 'sine', 0.22);
      playNoiseBurst(0.18, 540, 0.11, 2.0, 0.06);
    },
    // Удар гидромолота по негабаритному валуну в воронке ККД-1500
    hydroHammerStrike(finalBreak = false) {
      playTone(92, 34, 0.24, 'sine', 0.22);
      playNoiseBurst(0.14, 480, 0.18, 1.5);
      playNoiseBurst(0.11, 1380, 0.10, 2.8, 0.02);
      if (finalBreak) {
        // Раскалывание и обрушение камня в зёв дробилки
        playNoiseBurst(0.48, 240, 0.22, 0.9, 0.08, 'lowpass');
        playNoiseBurst(0.35, 920, 0.12, 1.6, 0.14);
        playTone(62, 24, 0.55, 'triangle', 0.16, 0.09);
      }
    },
    // Включение и рывок подвесного электромагнита над конвейером
    electromagnetPulse() {
      playTone(100, 100, 0.85, 'sawtooth', 0.075);
      playTone(200, 198, 0.75, 'triangle', 0.045, 0.04);
      // Лязг прилипшего металлического лома
      playNoiseBurst(0.09, 1450, 0.12, 3.2, 0.28);
      playTone(420, 210, 0.14, 'triangle', 0.07, 0.28);
      playNoiseBurst(0.08, 1680, 0.10, 3.5, 0.46);
      playTone(510, 240, 0.12, 'triangle', 0.06, 0.46);
    },
    // Капля воды из крана в раковине столовой ЦД-1
    waterDrip(volume = 0.035) {
      playTone(1120 + Math.random() * 220, 1780 + Math.random() * 240, 0.055, 'sine', volume);
    },
    // Разблокировка тяжёлой гермодвери в корпус обогащения
    airlockUnlock() {
      playNoiseBurst(0.28, 1280, 0.11, 1.4);
      playTone(210, 88, 0.24, 'sawtooth', 0.085, 0.12);
      playNoiseBurst(0.16, 520, 0.14, 2.0, 0.28);
      playTone(140, 62, 0.28, 'triangle', 0.10, 0.30);
    }
  };
})();
export const SoundFX = AUDIO;
