// Screens and navigation: library → recipe (list, map) → one step per screen. State lives in localStorage.
import { parseRecipe } from './parser.js';
import { layoutMap } from './map.js';
import { formatAmount, formatOven, formatDuration, clock } from './units.js';
import { libraryView } from './library.js';
import { formatText } from './recipe-text.js';

const app = document.getElementById('app');
const MAP_FONT_PX = [11, 18]; // the map shrinks to fit the screen, never grows past a comfortable size
const STEP_SCALE = [0.6, 1.15]; // same for the step text, as a multiple of its base size
const HOUR = 3600000;
const store = {
  get(key, fallback) { const raw = localStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw); },
  set(key, value) { localStorage.setItem(key, JSON.stringify(value)); },
  remove(key) { localStorage.removeItem(key); },
};
const library = [];
let refreshSequence = 0;
let timers = store.get('timers', []);
let audio = null;
let stepNav = null; // set while a step is shown: direction → move to the neighbouring step
let shownStep = null; // last step shown, to animate movement between steps of the same recipe
let touchStart = null;

const ICON = {
  back: '<svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  map: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><rect x="3" y="4" width="7" height="6" rx="1.5"/><rect x="3" y="14" width="7" height="6" rx="1.5"/><rect x="14" y="4" width="7" height="16" rx="1.5"/></svg>',
  play: '<svg viewBox="0 0 24 24" width="0.9em" height="0.9em" fill="currentColor"><path d="M7 4.5v15l12-7.5z"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
};
const portionsLabel = n => `${n} ${n === 1 ? 'portion' : 'portions'}`;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Amount and name as two aligned columns; the name spans both when there is no amount.
const quantityHtml = (ingredient, factor, system, withPrep = false) => {
  const amount = formatAmount(ingredient, factor, system);
  const name = esc(ingredient.name) + (withPrep && ingredient.prep ? `<i>, ${esc(formatText(ingredient.prep, factor, system))}</i>` : '');
  return amount ? `<b>${esc(amount)}</b><span>${name}</span>` : `<span class="only">${name}</span>`;
};
const settings = ({ id, recipe }) => {
  const portions = store.get(`portions/${id}`, recipe.portions);
  return { portions, factor: portions / recipe.portions, system: store.get('units', 'metric') };
};

function recipeRoute(hash) {
  const [, view, id, step] = hash.split('/');
  return view === 'r' ? { id, step } : {};
}

async function fetchRecipeSource(id, cache) {
  const response = await fetch(`recipes/${id}.txt`, { cache });
  if (!response.ok) throw new Error(`Could not load ${id} (HTTP ${response.status})`);
  return response.text();
}

async function loadLibrary() {
  const index = await (await fetch('recipes/index.txt')).text();
  const ids = index.split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('#'));
  const open = recipeRoute(location.hash || store.get('last', ''));
  const entries = await Promise.all(ids.map(async id => {
    try {
      const source = await fetchRecipeSource(id, id === open.id ? 'no-cache' : 'default');
      return { id, source, recipe: parseRecipe(source) };
    } catch (e) { return { id, error: e.message }; }
  }));
  const title = e => e.recipe ? e.recipe.title : e.id;
  library.push(...entries.sort((a, b) => title(a).localeCompare(title(b))));
}

async function refreshOpenRecipe() {
  const { id } = recipeRoute(location.hash);
  const entry = library.find(e => e.id === id);
  if (!entry?.recipe) return;
  const sequence = ++refreshSequence;
  try {
    const source = await fetchRecipeSource(id, 'no-cache');
    if (sequence !== refreshSequence || recipeRoute(location.hash).id !== id || source === entry.source) return;
    entry.recipe = parseRecipe(source);
    entry.source = source;
  } catch (error) {
    console.warn(`Could not refresh ${id}`, error);
    return;
  }
  const scrollArea = () => document.getElementById('step') || app.querySelector('.page');
  const scrollTop = scrollArea().scrollTop;
  route();
  scrollArea().scrollTop = scrollTop;
}

function route() {
  const { id, step } = recipeRoute(location.hash);
  const entry = library.find(e => e.id === id);
  stepNav = null;
  touchStart = null;
  if (entry && entry.recipe) {
    store.set('last', location.hash);
    const recent = store.get('recent', []);
    if (recent[0] !== entry.id) store.set('recent', [entry.id, ...recent.filter(id => id !== entry.id)]);
    if (step && step !== 'map') return showStep(entry, Number(step));
    showRecipe(entry);
    if (step === 'map') document.getElementById('map').scrollIntoView();
    return;
  }
  store.remove('last');
  showLibrary();
}

function showLibrary() {
  keepAwake(false);
  app.innerHTML = `
    <div class="page library">
      <h1 class="title">Recipes</h1>
      <input id="search" type="search" placeholder="Search" autocomplete="off">
      <ul class="list" id="list"></ul>
    </div>`;
  const input = document.getElementById('search'), list = document.getElementById('list');
  const row = e => `<li><a href="#/r/${e.id}"><span class="name">${esc(e.recipe.title)}</span><span class="meta">${e.recipe.steps.length} steps · ${e.recipe.ingredients.length} ingredients</span></a></li>`;
  const header = (key, count, open) => `<li class="section"><button${open === undefined ? '' : ` data-toggle="${esc(key)}"`}><span>${esc(key)}</span><small>${count}</small>${open === undefined ? '' : `<i class="chev${open ? ' open' : ''}">${ICON.chevron}</i>`}</button></li>`;
  const broken = library.filter(e => !e.recipe).map(e => `<li class="broken">${esc(e.id)}.txt<small>${esc(e.error)}</small></li>`).join('');
  const render = () => {
    const q = input.value.trim();
    const { recent, groups } = libraryView(library, q, store.get('recent', []));
    const open = store.get('open', {}); // categories start folded; what you unfold stays unfolded
    list.innerHTML = broken + ((recent.length ? header('Recently opened', recent.length) + recent.map(row).join('') : '') +
      groups.map(({ name, entries }) => header(name, entries.length, q ? undefined : Boolean(open[name])) +
        (q || open[name] ? entries.map(row).join('') : '')).join('') || (q ? '<li class="empty">Nothing found</li>' : ''));
  };
  input.addEventListener('input', render);
  list.addEventListener('click', e => {
    const button = e.target.closest('[data-toggle]');
    if (!button || input.value.trim()) return;
    const open = store.get('open', {});
    open[button.dataset.toggle] = !open[button.dataset.toggle];
    store.set('open', open);
    render();
  });
  render();
}

function showRecipe(entry) {
  const { id, recipe } = entry;
  const { portions, factor, system } = settings(entry);
  const current = store.get(`step/${id}`, 0);
  const oven = recipe.steps.map(s => s.oven).find(Boolean);
  const shopping = store.get('shopping', false); // the sectioned list is for the shop; the map already lists everything
  keepAwake(true);
  app.innerHTML = `
    <header class="bar"><a class="back" href="#/" aria-label="back">${ICON.back}</a></header>
    <div class="page">
      <h1 class="title">${esc(recipe.title)}</h1>
      ${oven ? `<p class="oven">Oven ${formatOven(oven)}</p>` : ''}
      <div class="controls">
        <div class="seg stepper"><button data-portions="-1">−</button><button class="portions">${portionsLabel(portions)}</button><button data-portions="1">+</button></div>
        <div class="seg"><button data-units="metric" class="${system === 'metric' ? 'on' : ''}">metric</button><button data-units="imperial" class="${system === 'imperial' ? 'on' : ''}">US</button></div>
      </div>
      <button class="disclosure" id="shopping"><span>Shopping list</span><small>${recipe.ingredients.length}</small><i class="chev${shopping ? ' open' : ''}">${ICON.chevron}</i></button>
      ${shopping ? `<ul class="ingredients">${recipe.ingredients.map((i, k) =>
        (i.section && i.section !== (k ? recipe.ingredients[k - 1].section : null) ? `<li class="section">${esc(i.section)}</li>` : '') +
        `<li>${quantityHtml(i, factor, system)}</li>`).join('')}</ul>` : ''}
      <div class="map" id="map">${mapHtml(entry, factor, system, current)}</div>
    </div>
    <footer class="bar"><a class="big start" href="#/r/${id}/${current || 1}">${current > 1 ? `Continue at step ${current}` : 'Start cooking'}</a></footer>`;
  // Portions: tap − or + once, hold to keep going, tap the number to type one.
  const label = app.querySelector('.portions');
  let value = portions, hold = null;
  const stop = () => {
    document.removeEventListener('pointerup', stop);
    document.removeEventListener('pointercancel', stop);
    clearTimeout(hold);
    clearInterval(hold);
    if (value !== portions) { store.set(`portions/${id}`, value); route(); }
  };
  app.querySelectorAll('[data-portions]').forEach(b => b.addEventListener('pointerdown', e => {
    e.preventDefault();
    const bump = () => { value = Math.max(1, value + Number(b.dataset.portions)); label.textContent = portionsLabel(value); };
    bump();
    hold = setTimeout(() => { hold = setInterval(bump, 120); }, 450);
    document.addEventListener('pointerup', stop);
    document.addEventListener('pointercancel', stop);
  }));
  label.addEventListener('click', () => {
    const input = Object.assign(document.createElement('input'), { type: 'number', inputMode: 'numeric', min: 1, value: portions, className: 'portions' });
    let done = false;
    const commit = () => { if (done) return; done = true; store.set(`portions/${id}`, Math.max(1, Math.round(Number(input.value)) || portions)); route(); };
    input.addEventListener('change', commit);
    input.addEventListener('blur', commit);
    label.replaceWith(input);
    input.focus();
    input.select();
  });
  app.querySelectorAll('[data-units]').forEach(b => b.addEventListener('click', () => { store.set('units', b.dataset.units); route(); }));
  document.getElementById('shopping').addEventListener('click', () => { store.set('shopping', !shopping); route(); });
  fitMap();
}

function mapHtml({ id, recipe }, factor, system, current) {
  const { colCount, cells } = layoutMap(recipe);
  const html = cells.map(c => {
    const style = `grid-row:${c.row + 1}/span ${c.rowSpan};grid-column:${c.col + 1}/span ${c.colSpan}`;
    const ingredientClass = ['cell', 'ingredient', c.endsGroup && 'ends', c.kind === 'ingredient' && c.colSpan > 1 && 'reaches'].filter(Boolean).join(' ');
    if (c.kind === 'blank') return `<div class="${ingredientClass}" style="${style}"></div>`;
    if (c.kind === 'ingredient') {
      const ingredient = recipe.ingredients[c.index], amount = formatAmount(ingredient, factor, system);
      return `<div class="${ingredientClass}" style="${style}"><span>${amount ? `<b>${esc(amount)}</b> ` : ''}${esc(ingredient.name)}</span></div>`;
    }
    const step = recipe.steps[c.index], n = c.index + 1;
    const classes = ['cell', 'step', n < current && 'done', n === current && 'current', c.merges && 'merges', c.continues && 'continues', c.continued && 'continued'].filter(Boolean).join(' ');
    return `<a class="${classes}" style="${style}" href="#/r/${id}/${n}"><span><i class="n">${n}</i>${esc(step.label)}</span>${step.minutes ? `<small>${formatDuration(step.minutes)}</small>` : ''}</a>`;
  }).join('');
  return `<div class="grid" style="grid-template-columns:fit-content(45%) repeat(${colCount - 1}, auto)">${html}</div>`;
}

// The largest font at which no word overflows its cell and the whole map fits the screen; below the minimum it scrolls.
function fitMap() {
  const grid = app.querySelector('.grid');
  const budget = app.querySelector('.page').clientHeight - 24; // the visible area between the bars, inside the phone's safe areas
  const fits = size => {
    grid.style.fontSize = `${size}px`;
    return grid.offsetHeight <= budget && [...grid.children].every(c => c.scrollWidth <= c.clientWidth + 1);
  };
  let [lo, hi] = MAP_FONT_PX;
  for (let i = 0; i < 6; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  fits(lo);
}

function showStep(entry, n) {
  const { id, recipe } = entry;
  const step = recipe.steps[n - 1];
  if (!step) { location.replace(`#/r/${id}`); return; }
  const { portions, factor, system } = settings(entry);
  const next = recipe.steps[n];
  const gear = [...step.equipment, step.oven && `oven ${formatOven(step.oven)}`].filter(Boolean).join(' · ');
  const ingredientRows = step.inputs
    .filter(input => input.kind === 'ingredient')
    .map(({ index }) => `<li>${quantityHtml(recipe.ingredients[index], factor, system, true)}</li>`).join('');
  const direction = shownStep && shownStep.id === id ? Math.sign(n - shownStep.n) : 0;
  shownStep = { id, n };
  store.set(`step/${id}`, n);
  keepAwake(true);
  stepNav = d => { const to = n + d; if (to >= 1 && to <= recipe.steps.length) location.hash = `#/r/${id}/${to}`; };
  app.innerHTML = `
    <div class="progress"><i style="width:${(n / recipe.steps.length) * 100}%"></i></div>
    <header class="bar step-header">
      <a class="back" href="#/r/${id}" aria-label="recipe">${ICON.back}</a>
      <span class="count">${n} of ${recipe.steps.length}</span>
      <div class="step-tools"><small>${portionsLabel(portions)}</small><a class="maplink" href="#/r/${id}/map" aria-label="map">${ICON.map}</a></div>
    </header>
    <div class="timers" id="timers"></div>
    <main class="stepview ${direction > 0 ? 'enter-next' : direction < 0 ? 'enter-back' : ''}" id="step">
      <p class="label">${esc(step.label)}</p>
      <p class="instruction">${esc(formatText(step.instruction, factor, system))}</p>
      ${ingredientRows ? `<ul class="inputs">${ingredientRows}</ul>` : ''}
      ${gear ? `<p class="gear">${esc(gear)}</p>` : ''}
      ${step.minutes ? `<button class="big timer" id="timer" data-timer-for="${id}/${n}" data-total="${step.minutes * 60}"></button>` : ''}
    </main>
    <footer class="bar next">${next
      ? `<a class="big" href="#/r/${id}/${n + 1}"><span class="muted">Next</span>${esc(next.label)}</a>`
      : `<a class="big done" id="done" href="#/r/${id}">Done</a>`}</footer>`;
  document.getElementById('step').addEventListener('click', e => {
    if (e.target.closest('button, a')) return;
    stepNav(e.clientX < window.innerWidth * 0.4 ? -1 : 1);
  });
  const done = document.getElementById('done');
  if (done) done.addEventListener('click', () => store.remove(`step/${id}`));
  const timer = document.getElementById('timer');
  if (timer) timer.addEventListener('click', () => {
    const key = timer.dataset.timerFor;
    if (timers.some(t => t.key === key)) dismissTimer(key);
    else startTimer(key, step);
    refit();
  });
  tick();
  fitStep();
}

// The largest text scale at which the step fits without scrolling.
function fitStep() {
  const main = document.getElementById('step');
  const fits = scale => { main.style.setProperty('--scale', scale); return main.scrollHeight <= main.clientHeight + 1; };
  let [lo, hi] = STEP_SCALE;
  for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (fits(mid)) lo = mid; else hi = mid; }
  fits(lo);
}

function startTimer(key, step) {
  audio = audio || new (window.AudioContext || window.webkitAudioContext)();
  audio.resume();
  timers.push({ key, label: step.label, endsAt: Date.now() + step.minutes * 60000 });
  store.set('timers', timers);
  tick();
}

function dismissTimer(key) {
  timers = timers.filter(t => t.key !== key);
  store.set('timers', timers);
  tick();
}

// The timer bar above the step grows and shrinks with the timers, so the step text is refitted around it.
function refit() {
  if (document.getElementById('step')) fitStep();
  if (app.querySelector('.grid')) fitMap();
}

function tick() {
  const now = Date.now();
  const kept = timers.filter(t => t.endsAt > now - HOUR); // finished timers clear themselves after an hour
  if (kept.length !== timers.length) { timers = kept; store.set('timers', timers); }
  const box = document.getElementById('timers');
  if (box) box.innerHTML = timers.map(t => `<button class="timerbar${t.endsAt <= now ? ' rang' : ''}" data-timer="${esc(t.key)}">${esc(t.label)} · ${t.endsAt <= now ? 'done' : clock((t.endsAt - now) / 1000)}</button>`).join('');
  const button = document.getElementById('timer');
  if (button) {
    const running = timers.find(t => t.key === button.dataset.timerFor);
    button.classList.toggle('running', Boolean(running));
    button.innerHTML = running ? (running.endsAt <= now ? 'done' : clock((running.endsAt - now) / 1000)) : `${ICON.play} ${clock(Number(button.dataset.total))}`;
  }
  if (audio && timers.some(t => t.endsAt <= now)) beep();
}

function beep() {
  const osc = audio.createOscillator(), gain = audio.createGain();
  osc.frequency.value = 880;
  gain.gain.value = 0.3;
  osc.connect(gain).connect(audio.destination);
  osc.start();
  osc.stop(audio.currentTime + 0.25);
}

let wakeLock = null, wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  if (on && !wakeLock && navigator.wakeLock) {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => { wakeLock = null; });
    } catch { /* refused while hidden; requested again when visible */ }
  }
  if (!on && wakeLock) wakeLock.release();
}

app.addEventListener('touchstart', e => {
  touchStart = stepNav && e.touches.length === 1 ? e.touches[0] : null;
}, { passive: true });
app.addEventListener('touchcancel', () => { touchStart = null; }, { passive: true });
app.addEventListener('touchend', e => {
  const start = touchStart;
  touchStart = null;
  if (!start) return;
  const end = e.changedTouches[0];
  const dx = end.clientX - start.clientX;
  if (Math.abs(dx) <= 60 || Math.abs(dx) <= Math.abs(end.clientY - start.clientY)) return;
  if (e.cancelable) e.preventDefault(); // Keep a handled swipe from also triggering a tap.
  stepNav(Math.sign(dx));
}, { passive: false });
app.addEventListener('click', e => {
  const bar = e.target.closest('[data-timer]');
  if (!bar) return;
  const timer = timers.find(t => t.key === bar.dataset.timer);
  if (timer && timer.endsAt <= Date.now()) { dismissTimer(timer.key); refit(); } // a finished chip is dismissed; a running one leads to its step
  else location.hash = `#/r/${bar.dataset.timer}`;
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (wantAwake) keepAwake(true);
  return refreshOpenRecipe();
});
window.addEventListener('hashchange', route);
window.addEventListener('resize', refit);
setInterval(tick, 1000);

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
loadLibrary().then(() => {
  const last = store.get('last', null);
  if (!location.hash && last) location.replace(last);
  route();
}).catch(e => { app.innerHTML = `<p class="error">Could not load the recipes: ${esc(e.message)}</p>`; });
