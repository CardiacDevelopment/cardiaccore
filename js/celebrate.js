// A small burst of confetti when a to-do is completed, and a bigger one when
// it was the last open one of the day. Skipped when reduced motion is set.

const COLORS = ['#F2C12E', '#3DBE5C', '#2F5BD8', '#D6336C', '#38C7A0'];

export function celebrate(fromEl, { big = false, accent = '#E0301E' } = {}) {
  if (!fromEl?.isConnected) return;
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const r = fromEl.getBoundingClientRect();
  const x = r.left + Math.min(r.width / 2, 120);
  const y = r.top + r.height / 2;
  const count = big ? 70 : 18;
  const palette = [accent, ...COLORS];

  for (let i = 0; i < count; i++) {
    const bit = document.createElement('span');
    bit.className = 'spark';
    bit.style.left = `${x}px`;
    bit.style.top = `${y}px`;
    bit.style.background = palette[i % palette.length];
    document.body.appendChild(bit);
    const angle = Math.random() * Math.PI * 2;
    const dist = (big ? 120 : 40) + Math.random() * (big ? 260 : 90);
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - (big ? 80 : 30);
    const spin = (Math.random() - 0.5) * 720;
    const anim = bit.animate([
      { transform: 'translate(-50%, -50%) rotate(0deg)', opacity: 1 },
      { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy + 90}px)) rotate(${spin}deg)`, opacity: 0 },
    ], { duration: 700 + Math.random() * (big ? 900 : 400), easing: 'cubic-bezier(.15,.7,.3,1)' });
    anim.onfinish = () => bit.remove();
  }
}
