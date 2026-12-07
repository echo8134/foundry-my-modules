import { MODULE_ID } from "../constants.mjs";

let audio;
export function clink(delaySeconds) {
  try {
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
    const start = audio.currentTime + delaySeconds;
    for (const [frequency, delay] of [
      [2637, 0],
      [3951, 0],
      [5588, 0],
      [2349, 0.11],
      [3520, 0.11]
    ]) {
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      const time = start + delay;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(0.08, time + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.42);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start(time);
      oscillator.stop(time + 0.43);
      oscillator.onended = () => {
        oscillator.disconnect();
        gain.disconnect();
      };
    }
  } catch (error) {
    console.debug(MODULE_ID, error);
  }
}

export function bindDrag(stage, toss, busy) {
  const token = stage.querySelector(".bribe-coin");
  const sack = stage.querySelector(".bribe-sack");
  let drag;
  token.addEventListener("pointerdown", (event) => {
    if (busy() || drag || event.button !== 0) return;
    for (const animation of token.getAnimations()) animation.cancel();
    const rect = token.getBoundingClientRect();
    drag = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      cx: rect.x + rect.width / 2,
      cy: rect.y + rect.height / 2
    };
    token.setPointerCapture(event.pointerId);
    token.classList.add("drag");
  });
  const inZone = (event) => {
    const rect = sack.getBoundingClientRect();
    const x = drag.cx + event.clientX - drag.x;
    const y = drag.cy + event.clientY - drag.y;
    return (
      x > rect.left + rect.width * 0.13 &&
      x < rect.right - rect.width * 0.05 &&
      y > rect.top + rect.height * 0.12 &&
      y < rect.bottom - rect.height * 0.2
    );
  };
  token.addEventListener("pointermove", (event) => {
    if (drag?.id !== event.pointerId) return;
    token.style.translate = `${event.clientX - drag.x}px ${event.clientY - drag.y}px`;
    sack.classList.toggle("over", inZone(event));
  });
  const end = (event) => {
    if (drag?.id !== event.pointerId) return;
    const lands = event.type === "pointerup" && inZone(event);
    drag = undefined;
    token.classList.remove("drag");
    sack.classList.remove("over");
    if (lands) toss();
    else token.style.translate = "";
  };
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) token.addEventListener(type, end);
}
