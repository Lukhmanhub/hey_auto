// Phone-style notices (AI camera e-challans, police, UPI payments, driving alerts), the same in every mode.
import iCamera from 'lucide-static/icons/camera.svg?raw';
import iRupee from 'lucide-static/icons/indian-rupee.svg?raw';
import iWarn from 'lucide-static/icons/triangle-alert.svg?raw';
import iAuto from 'lucide-static/icons/car-taxi-front.svg?raw';
import iPolice from 'lucide-static/icons/shield-alert.svg?raw';

const ICON = { camera: iCamera, cash: iRupee, warn: iWarn, info: iAuto, police: iPolice };
const APP = { camera: 'Traffic e-Challan · AI camera', cash: 'UPI · Payment received', warn: 'Driving alert', info: 'Hey Auto', police: 'Kerala Police' };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function notice(box, kind, title, detail = '', amount = '', app) {
  if (!box) return;
  const el = document.createElement('div');
  el.className = `note ${kind}`;
  el.innerHTML = `<span class="ic">${ICON[kind] ?? iAuto}</span><div class="nb"><small>${esc(app ?? APP[kind] ?? APP.info)}</small><b>${esc(title)}</b>${detail ? `<span>${esc(detail)}</span>` : ''}</div>${amount ? `<span class="amt">${esc(amount)}</span>` : ''}`;
  box.prepend(el);
  while (box.children.length > 3) box.lastChild.remove();
  setTimeout(() => el.classList.add('out'), 4000);
  setTimeout(() => el.remove(), 4500);
}
