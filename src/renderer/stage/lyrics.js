// Synced lyrics: "rise" (word by word), "karaoke" (fill sweep) and "stack" (scrolling list).
import { S, positionNow } from '../shared/core.js';

const root = document.getElementById('lyrics');
const inner = root.querySelector('.lyr-inner');
let built = null, curIdx = -2, lines = [], style = 'rise';

function wordTimes(i) {
  const L = lines[i];
  const end = (lines[i + 1]?.t ?? L.t + 4);
  const words = L.words && L.words.every(w => w.t != null) ? L.words.map(w => ({ w: w.w, t: w.t }))
    : (() => {
      const ws = L.text.split(/\s+/).filter(Boolean);
      const span = Math.max(0.6, Math.min(end - L.t, 8) * 0.82);
      const total = ws.reduce((a, w) => a + w.length + 2, 0) || 1;
      let acc = 0;
      return ws.map(w => { const t = L.t + span * acc / total; acc += w.length + 2; return { w, t }; });
    })();
  return { words, end };
}

function lineEl(i, cls) {
  const el = document.createElement('div');
  el.className = 'lyr-line ' + cls;
  if (i < 0 || i >= lines.length) return el;
  const { words } = wordTimes(i);
  if (style === 'karaoke') {
    const s = document.createElement('span'); s.className = 'kara'; s.textContent = lines[i].text; el.appendChild(s);
  } else {
    for (const w of words) { const s = document.createElement('span'); s.className = 'lyr-word'; s.textContent = w.w; s.dataset.t = w.t; el.appendChild(s); }
  }
  el.dataset.i = i;
  return el;
}

function rebuild() {
  inner.innerHTML = ''; curIdx = -2; built = S.lyrics?.key || null;
  lines = (S.lyrics?.lines || []).filter(l => l.text && l.text.trim());
  root.className = 'movable pos-' + (S.settings.lyrics.position || 'center') + ' style-' + style;
  if (!S.lyrics || !lines.length) return;
  if (!S.lyrics.synced) {
    inner.innerHTML = `<div class="lyr-plain"></div>`;
    inner.firstChild.textContent = lines.slice(0, 4).map(l => l.text).join(' · ');
    return;
  }
  if (style === 'stack') {
    inner.innerHTML = '<div class="lyr-stack"><div class="lyr-stack-inner"></div></div>';
    const box = inner.querySelector('.lyr-stack-inner');
    lines.forEach((l, i) => { const p = document.createElement('p'); p.textContent = l.text; p.dataset.i = i; box.appendChild(p); });
  }
}

function indexAt(t) {
  let lo = 0, hi = lines.length - 1, ans = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (lines[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
  return ans;
}

export function tick() {
  const L = S.settings?.lyrics;
  const show = L?.enabled && S.lyrics?.lines?.length && (S.media.status === 'Playing' || S.media.status === 'Paused');
  root.style.opacity = show ? (S.media.status === 'Paused' ? 0.35 : 1) : 0;
  if (!L) return;
  if ((S.lyrics?.key || null) !== built || style !== (L.style || 'rise')) { style = L.style || 'rise'; rebuild(); }
  if (!show || !S.lyrics.synced) return;
  root.style.setProperty('--lyr-size', (L.size || 64) + 'px');
  root.style.setProperty('--lyr-font', `'${L.font || 'Fraunces'}', var(--serif)`);
  const t = positionNow() + (L.offset || 0) / 1000 + 0.15;
  const i = indexAt(t);

  if (style === 'stack') {
    if (i !== curIdx) {
      curIdx = i;
      const box = inner.querySelector('.lyr-stack-inner'); if (!box) return;
      [...box.children].forEach((p, k) => p.classList.toggle('cur', k === i));
      const cur = box.children[Math.max(0, i)];
      if (cur) box.style.transform = `translateY(${-(cur.offsetTop - box.parentElement.clientHeight / 2 + cur.offsetHeight / 2)}px)`;
    }
    return;
  }

  if (i !== curIdx) {
    // previous current → past; next → current; add new next
    for (const el of [...inner.children]) {
      if (el.classList.contains('cur')) { el.classList.replace('cur', 'past'); setTimeout(() => el.remove(), 1000); }
      else if (el.classList.contains('next')) el.remove();
    }
    if (i >= 0) {
      const cur = lineEl(i, 'cur');
      inner.appendChild(cur);
    }
    if (i + 1 < lines.length) {
      const nx = lineEl(i + 1, 'next');
      inner.appendChild(nx);
      // sit the preview right under the current line, however many rows it wraps to
      const c = inner.querySelector('.lyr-line.cur');
      nx.style.top = (c ? c.offsetHeight : 0) + 'px';
    }
    curIdx = i;
  }
  const cur = inner.querySelector('.lyr-line.cur');
  if (!cur) return;
  if (style === 'karaoke') {
    const { words, end } = wordTimes(i);
    const span = Math.max(0.5, (words.length ? words[words.length - 1].t + 0.5 : end) - lines[i].t);
    const p = Math.max(0, Math.min(1, (t - lines[i].t) / span));
    cur.firstChild?.style.setProperty('--p', (p * 100).toFixed(1) + '%');
  } else {
    for (const w of cur.children) {
      const wt = +w.dataset.t;
      if (t >= wt - 0.25) w.classList.add('in');
      if (t >= wt + 0.05) w.classList.add('sung');
    }
  }
}
