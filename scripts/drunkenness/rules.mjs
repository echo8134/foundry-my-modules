export const HOUR = 3600;

export function soberState() {
  return {
    units: 0,
    level: 0,
    drinkId: null,
    nextRecovery: null,
    wakeAt: null,
    hangoverUntil: null,
    pendingHangover: null
  };
}

export function* drinkSaveDCs(previousUnits, drinkUnits, allowance) {
  for (let unit = Math.max(previousUnits, allowance) + 1; unit <= previousUnits + drinkUnits; unit++) {
    yield 10 + unit;
  }
}

export function failedDrinkSave(level, drinkUnits) {
  return Math.min(6, level + (level ? drinkUnits : 1));
}

export function nextDrinkState(state, units, level, now, sleepHours) {
  const recovering = level > 0 && level < 6;
  return {
    ...state,
    units,
    level,
    nextRecovery: recovering ? now + 2 * HOUR : null,
    wakeAt: level === 6 ? (state.wakeAt ?? now + sleepHours * HOUR) : null
  };
}

export function due(state, now) {
  return [state.nextRecovery, state.wakeAt, state.hangoverUntil, state.pendingHangover?.at].some(
    (time) => time != null && time <= now
  );
}

export function recover(state, now) {
  const next = { ...state };
  if (state.hangoverUntil != null && now >= state.hangoverUntil) next.hangoverUntil = null;
  const woke = state.wakeAt != null && now >= state.wakeAt;
  if (woke) {
    next.level = 0;
    next.wakeAt = null;
  } else if (state.nextRecovery != null && now >= state.nextRecovery) {
    const steps = 1 + Math.floor((now - state.nextRecovery) / (2 * HOUR));
    next.level = Math.max(0, state.level - steps);
    next.nextRecovery = next.level ? state.nextRecovery + steps * 2 * HOUR : null;
  }
  return { next, woke };
}

export function restedState(state, hangover, endTime) {
  return {
    ...soberState(),
    hangoverUntil: state.hangoverUntil,
    pendingHangover: hangover && state.level ? { dc: 4 * state.level, at: endTime } : null
  };
}
