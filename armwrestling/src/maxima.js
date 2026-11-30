/**
 * The maxima sheet: what the athlete lifts in simple tests — or what an
 * opponent does — turned into the model's maxima (data/tests.js). One row per
 * action: kg × reps on a lever for the arm, a reading in kg for the grip and
 * the trunk, N·m for the shoulder's swing. Each row shows the maximum it gives.
 * Above them, the athlete's lengths: upper arm, forearm and hand, in cm —
 * they set the levers the statics works with (render/rig.js, setSize).
 */

import { BASE_SIZE } from './render/rig.js';
import { defaultLevers, entryFromMax, maxFromEntry, oneRepMax, testOf } from './data/tests.js';

const SIZES = [
  ['upper', 'Плечо', 'от центра плечевого сустава (выступ сбоку) до локтевого сгиба'],
  ['forearm', 'Предплечье', 'от локтевого сгиба до запястной складки'],
  ['hand', 'Кисть', 'от запястной складки до кончика среднего пальца'],
];

const $ = (id) => document.getElementById(id);
const fmt = (n, digits = 1) => (Math.round(n * 10 ** digits) / 10 ** digits).toString().replace('.', ',');
const num = (input) => {
  const v = Number(String(input.value).replace(',', '.'));
  return Number.isFinite(v) && v > 0 ? v : null;
};
const GROUPS = { arm: 'Рука и кисть', shoulder: 'Плечо', body: 'Корпус — держит плечо' };

export function createMaximaPanel({ actions, typical, on }) {
  const el = {
    card: $('maxima-card'),
    title: $('maxima-title'),
    who: [...$('maxima-who').querySelectorAll('button')],
    list: $('maxima-list'),
    form: $('maxima-form'),
    note: $('maxima-note'),
  };
  const levers = defaultLevers();
  let who = 'me';
  const sets = { me: null, opp: null }; // { caps, entries, size } per athlete

  // The lengths first: they change every lever.
  const sizeHead = document.createElement('p');
  sizeHead.className = 'mx__group';
  sizeHead.textContent = 'Размеры руки, см';
  el.list.append(sizeHead);
  const sizes = new Map(
    SIZES.map(([key, name, how]) => {
      const row = document.createElement('div');
      row.className = 'mx__row';
      row.innerHTML =
        '<div class="mx__head"><span class="mx__name"></span><output class="mx__out"></output></div><p class="mx__how"></p>' +
        '<div class="mx__inputs"><label class="mx__in mx__kg"><input type="number" inputmode="decimal" min="0" step="any" /><span>см</span></label></div>';
      row.querySelector('.mx__name').textContent = name;
      row.querySelector('.mx__how').textContent = how;
      row.querySelector('.mx__out').textContent = `обычно ${String(BASE_SIZE[key]).replace('.', ',')}`;
      el.list.append(row);
      return [key, row.querySelector('input')];
    }),
  );

  // One row per action, under its group's heading.
  let group = null;
  const rows = new Map(
    actions.map((a) => {
      const g = a.group ?? 'arm';
      if (g !== group) {
        group = g;
        const head = document.createElement('p');
        head.className = 'mx__group';
        head.textContent = GROUPS[g];
        el.list.append(head);
      }
      const t = testOf(a.id);
      const row = document.createElement('div');
      row.className = 'mx__row';
      const field = (cls, unit, step = 'any') =>
        `<label class="mx__in ${cls}"><input type="number" inputmode="decimal" min="0" step="${step}" /><span>${unit}</span></label>`;
      const inputs =
        t.kind === 'lever'
          ? field('mx__kg', 'кг') + field('mx__reps', 'повт.', '1') + field('mx__lever', 'см рычаг')
          : t.kind === 'direct'
            ? field('mx__kg', t.newtons ? 'кг на безмене' : 'кг')
            : field('mx__value', a.unit ?? 'Н·м');
      row.innerHTML =
        '<div class="mx__head"><span class="mx__name"></span><output class="mx__out"></output></div>' +
        (t.how ? '<p class="mx__how"></p>' : '') +
        `<div class="mx__inputs">${inputs}</div>`;
      row.querySelector('.mx__name').textContent = a.field ?? a.name;
      if (t.how) row.querySelector('.mx__how').textContent = t.how;
      const q = (cls) => row.querySelector(`.${cls} input`);
      const r = { a, t, row, kg: q('mx__kg'), reps: q('mx__reps'), lever: q('mx__lever'), value: q('mx__value'), out: row.querySelector('.mx__out') };
      for (const input of [r.kg, r.reps, r.lever, r.value]) input?.addEventListener('input', () => show(r));
      el.list.append(row);
      return [a.id, r];
    }),
  );

  /** The entry a row holds now, or null if it is empty. */
  const read = (r) => {
    if (r.t.kind === 'lever') {
      const kg = num(r.kg);
      if (kg === null) return null;
      return { kg, reps: num(r.reps) ?? 1, lever: (num(r.lever) ?? levers[r.a.id] * 100) / 100 };
    }
    if (r.t.kind === 'direct') {
      const kg = num(r.kg);
      return kg === null ? null : { kg };
    }
    const value = num(r.value);
    return value === null ? null : { value };
  };

  const show = (r) => {
    const entry = read(r);
    const max = entry ? maxFromEntry(r.a.id, entry) : typical[r.a.id];
    const unit = r.a.unit ?? 'Н·м';
    let text = `${fmt(max, max < 10 ? 1 : 0)} ${unit}`;
    if (r.t.kind === 'lever' && entry && entry.reps > 1) text = `1ПМ ${fmt(oneRepMax(entry.kg, entry.reps))} кг · ${text}`;
    if (r.t.kind === 'direct' && r.t.newtons) text = `${fmt(max, 0)} Н`;
    if (!entry) text = `типичный · ${text}`;
    r.out.textContent = r.t.kind === 'direct' && !r.t.newtons ? (entry ? '' : 'типичный') : text;
  };

  const fill = (set) => {
    for (const [key, input] of sizes) input.value = String(set?.size?.[key] ?? BASE_SIZE[key]);
    for (const [id, r] of rows) {
      const entry = set?.entries?.[id] ?? entryFromMax(id, set?.caps?.[id] ?? typical[id]);
      if (r.kg) r.kg.value = entry.kg !== undefined ? fmt(entry.kg).replace(',', '.') : '';
      if (r.reps) r.reps.value = String(entry.reps ?? 1);
      if (r.lever) r.lever.value = fmt((entry.lever ?? levers[id]) * 100).replace(',', '.');
      if (r.value) r.value.value = entry.value !== undefined ? fmt(entry.value).replace(',', '.') : '';
      show(r);
    }
  };

  const pick = (w) => {
    who = w;
    for (const b of el.who) b.setAttribute('aria-checked', String(b.dataset.who === w));
    el.note.textContent =
      w === 'me'
        ? sets.me?.own
          ? 'Твои максимумы. Расчёт слабого звена и схватки идёт по ним.'
          : 'Сейчас стоят типичные значения для нетренированного мужчины. Впиши свои веса — и расчёт станет твоим.'
        : 'Максимумы соперника: в схватке выбери «Сила соперника → Мой соперник».';
    fill(sets[w]);
  };
  for (const b of el.who) b.addEventListener('click', () => pick(b.dataset.who));

  $('maxima-close').addEventListener('click', () => on.close());
  $('maxima-reset').addEventListener('click', () => fill(null));
  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const caps = {};
    const entries = {};
    for (const [id, r] of rows) {
      const entry = read(r);
      if (entry) entries[id] = entry;
      caps[id] = entry ? maxFromEntry(id, entry) : typical[id];
      if (!(caps[id] > 0)) caps[id] = typical[id];
    }
    const size = {};
    for (const [key, input] of sizes) {
      const v = num(input);
      // Lengths outside what a human arm has are a typo: keep the usual one.
      size[key] = v && v > BASE_SIZE[key] * 0.6 && v < BASE_SIZE[key] * 1.5 ? v : BASE_SIZE[key];
    }
    sets[who] = { caps, entries, size, own: true };
    on.save(who, caps, entries, size);
    pick(who);
  });

  return {
    get open() {
      return !el.card.hidden;
    },
    show(w = 'me') {
      el.card.hidden = false;
      pick(w);
    },
    hide() {
      el.card.hidden = true;
    },
    /** What is stored for an athlete: { caps, entries, size, own }. */
    set(w, set) {
      sets[w] = set;
      if (!el.card.hidden && who === w) pick(w);
    },
  };
}

