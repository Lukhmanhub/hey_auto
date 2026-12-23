// The title screen: a plain menu over the town. Arrow keys or the mouse pick an item, Enter opens it,
// and the line under the menu says what the item is. How to play opens a panel beside the menu.
const $ = (id) => document.getElementById(id);
const title = $('title');
const items = [...title.querySelectorAll('.tm-item')];
const desc = $('tm-desc'), panel = $('tm-how-panel');
let at = 0;

function focus(i) {
  at = (i + items.length) % items.length;
  items.forEach((b, k) => b.classList.toggle('on', k === at));
  desc.textContent = items[at].dataset.desc ?? '';
}
function howTo(on) {
  panel.hidden = !on;
  title.classList.toggle('how-open', on);
  if (on) focus(items.indexOf($('tm-how')));
}
items.forEach((b, k) => {
  b.addEventListener('mouseenter', () => focus(k));
  b.addEventListener('focus', () => focus(k));
});
$('tm-how').addEventListener('click', () => howTo(panel.hidden));
$('tm-back').addEventListener('click', () => howTo(false));

window.addEventListener('keydown', (e) => {
  if (title.hidden || !$('lobby').hidden || /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.code === 'ArrowDown' || e.code === 'ArrowUp') {
    e.preventDefault();
    focus(at + (e.code === 'ArrowDown' ? 1 : -1));
    items[at].focus({ preventScroll: true });
  } else if (e.code === 'Enter' || e.code === 'NumpadEnter') {
    e.preventDefault();
    if (!items[at].disabled) items[at].click();
  } else if (e.code === 'Escape' && !panel.hidden) howTo(false);
});
focus(0);
