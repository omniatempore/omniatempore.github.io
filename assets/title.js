// Browser-tab title: Latin letters shuffle, then lock in one by one to read "Omnia Tempore".
// Every 60 s: 48 s shuffling → 2 s resolving (left to right) → 10 s still.
// Uses the classical Latin alphabet (no J, U or W).

const TARGET = 'Omnia Tempore';
const LETTERS = 'ABCDEFGHIKLMNOPQRSTVXYZ';
const SHUFFLE = 48000, RESOLVE = 2000, STILL = 10000;
const CYCLE = SHUFFLE + RESOLVE + STILL;

const pick = (upper) => {
  const c = LETTERS[(Math.random() * LETTERS.length) | 0];
  return upper ? c : c.toLowerCase();
};

function frame(locked) {
  let s = '';
  for (let i = 0; i < TARGET.length; i++) {
    const ch = TARGET[i];
    if (ch === ' ' || i < locked) s += ch;
    else s += pick(ch === ch.toUpperCase());
  }
  return s;
}

let timer = 0;

// Once the story is unlocked the tab simply carries its name.
export function stopTitle(name) {
  clearInterval(timer);
  timer = -1;   // also stops a start that hasn't happened yet
  if (name) document.title = name;
}

export function startTitle() {
  if (timer) return;
  // begin just before a resolve, so the name appears within a couple of seconds of arriving
  const t0 = performance.now() - (SHUFFLE - 600);
  let last = '';
  const tick = () => {
    const t = (performance.now() - t0) % CYCLE;
    let title;
    if (t < SHUFFLE) title = frame(0);
    else if (t < SHUFFLE + RESOLVE) title = frame(Math.floor(((t - SHUFFLE) / RESOLVE) * (TARGET.length + 1)));
    else title = TARGET;
    if (title !== last) { document.title = title; last = title; }
  };
  tick();
  timer = setInterval(tick, 90);
}
