// =========================================================================
// === MODULE: ACT1_RULES (ЧИСТАЯ ЛОГИКА ЗУМПФА, БЛОКА №4 И ОТБОЙКИ) ===
// =========================================================================

export const SUMP_WATER_MIN_Y = -3.45;
export const SUMP_WATER_MAX_Y = -1.55;
export const SUMP_CRITICAL_Y = -2.05;
export const WIRING_ORDER = [3, 4, 2, 5, 1, 6];

export function isSumpCriticallyFlooded(waterY) {
  return waterY > SUMP_CRITICAL_Y;
}

export function evaluateWaterPenalty(playerY, waterY, inSumpFootprint) {
  if (!inSumpFootprint || waterY <= SUMP_WATER_MIN_Y + 0.05) {
    return { wading: false, waistDeep: false, speedScale: 1.0, staminaDrain: 0.0 };
  }
  const depth = waterY - playerY;
  if (depth > 0.85) {
    return { wading: true, waistDeep: true, speedScale: 0.45, staminaDrain: 0.36 };
  }
  if (depth > 0.15) {
    return { wading: true, waistDeep: false, speedScale: 0.5, staminaDrain: 0.24 };
  }
  return { wading: false, waistDeep: false, speedScale: 1.0, staminaDrain: 0.0 };
}

export function validateWiringOrder(sequence) {
  if (!Array.isArray(sequence) || sequence.length !== WIRING_ORDER.length) {
    return false;
  }
  for (let i = 0; i < WIRING_ORDER.length; i++) {
    if (sequence[i] !== WIRING_ORDER[i]) return false;
  }
  return true;
}

export function evaluateBunkerCheck({
  sumpFlooded,
  allBackfilled,
  wiredSequence,
  trunkConnected,
  cableBreakTriggered,
  cableBreakFixed
}) {
  if (sumpFlooded) {
    return {
      ok: false,
      code: 'flooded',
      message: 'Омметр: УТЕЧКА НА ЗЕМЛЮ — ЗАТОПЛЕН ЗУМПФ. Сначала откачай воду в яме.'
    };
  }
  if (!allBackfilled || !Array.isArray(wiredSequence) || wiredSequence.length < WIRING_ORDER.length) {
    return {
      ok: false,
      code: 'incomplete',
      message: 'Цепь блока №4 не собрана. Сверься с регламентом на стене бытовки.'
    };
  }
  if (!trunkConnected) {
    return {
      ok: false,
      code: 'no_trunk',
      message: 'Магистраль от скважины №6 ещё не выведена к посту наблюдения.'
    };
  }
  if (!validateWiringOrder(wiredSequence)) {
    return {
      ok: false,
      code: 'wrong_order',
      message: 'Омметр: ОШИБКА ЗАМЕДЛЕНИЯ — СВЕРЬТЕСЬ С РЕГЛАМЕНТОМ. Сбрось схему и перекоммутируй 3-4-2-5-1-6.'
    };
  }
  if (!cableBreakTriggered) {
    return {
      ok: false,
      code: 'break_triggered',
      message: 'Омметр: ОБРЫВ МАГИСТРАЛИ — СЕКТОР СКВАЖИНЫ №4. Надо выйти на блок и скрутить провод.'
    };
  }
  if (!cableBreakFixed) {
    return {
      ok: false,
      code: 'break_unfixed',
      message: 'Омметр: ОБРЫВ МАГИСТРАЛИ — СЕКТОР СКВАЖИНЫ №4. Разрыв ещё не устранён.'
    };
  }
  return {
    ok: true,
    code: 'ready',
    message: 'Омметр: СОПРОТИВЛЕНИЕ В НОРМЕ. Цепь блока №4 готова к отбойке.'
  };
}
