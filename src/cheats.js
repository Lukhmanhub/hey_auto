// Cheat codes, the old way: type the word while you drive (nothing to press first), or, on a phone,
// write it in the pause menu's "Cheat code" box.
//   leavemealone — the police drop the chase and leave you alone for a while
//   aspirine     — the auto is repaired on the spot
//   unstick      — Open World: the auto is put back on the nearest road (also: hold R)
export const CHEATS = ['leavemealone', 'aspirine', 'unstick'];

const typing = (t) => t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);

// run(code, 'keys') is called when the last letters typed spell a code (not while typing in a text box: chat,
// names). The letters also reach the game's own keys on the way (the P in "aspirine" pauses, the M in
// "leavemealone" opens the map): the mode undoes those when the code lands.
export function cheatKeys(run) {
  let buf = '';
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || typing(e.target)) return;
    buf = (buf + e.key.toLowerCase()).slice(-24);
    const code = CHEATS.find((c) => buf.endsWith(c));
    if (code) { buf = ''; run(code, 'keys'); }
  }, true);
}

// a text box (with its Enter button): run(code) for a known code, bad() otherwise
export function cheatField(input, button, run, bad) {
  const go = () => {
    const v = input.value.toLowerCase().replace(/[^a-z]/g, '');
    if (!v) return;
    input.value = '';
    if (CHEATS.includes(v)) run(v, 'box'); else bad?.();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } e.stopPropagation(); });
  input.addEventListener('keyup', (e) => e.stopPropagation());
  button?.addEventListener('click', go);
}
