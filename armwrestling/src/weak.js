/**
 * The "weak link" sheet: torque on every joint against the athlete's maximum
 * for that action, live through the rep. The athlete's own maxima are entered
 * on the maxima sheet (maxima.js). The maths is in data/mechanics.js; this
 * file only draws it.
 */

import { scrubbing } from './drawer.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => (n < 10 ? n.toFixed(1) : Math.round(n).toString()).replace('.', ',');

export function createWeakPanel({ on }) {
  const el = {
    card: $('weak-card'),
    context: $('weak-context'),
    verdict: $('weak-verdict'),
    force: $('weak-force'),
    forceLabel: $('weak-force-label'),
    forceOut: $('weak-force-out'),
    list: $('weak-list'),
    source: $('weak-source'),
  };

  // The most loaded links, one row each, reused between updates.
  const ROWS = 6;
  const rows = Array.from({ length: ROWS }, () => {
    const li = document.createElement('li');
    li.className = 'weak__row';
    li.innerHTML = '<span class="weak__name"></span><span class="weak__val"></span><span class="weak__bar"><i></i></span>';
    el.list.append(li);
    return li;
  });

  el.force.addEventListener('input', () => on.force(Number(el.force.value)));
  scrubbing(el.card, el.force, el.force.closest('label'));
  $('weak-close').addEventListener('click', () => on.close());
  $('weak-edit').addEventListener('click', () => on.edit());

  return {
    get open() {
      return !el.card.hidden;
    },
    show() {
      el.card.hidden = false;
    },
    hide() {
      el.card.hidden = true;
    },

    setCapacities(own) {
      el.source.textContent = own
        ? 'Максимумы — твои. Изменить можно в «Мои веса и максимумы».'
        : 'Максимумы — порядок величин для нетренированного мужчины. Впиши свои веса из зала — и расчёт станет твоим.';
    },

    setForce(kg, cable) {
      el.force.value = String(kg);
      el.forceLabel.textContent = cable ? 'Вес на тросе' : 'Сила соперника';
      el.forceOut.textContent = `${kg} кг`;
    },

    /** `demands` from jointDemands(), weakest first. */
    render(context, demands) {
      el.context.textContent = context;
      const top = demands[0];
      el.verdict.textContent =
        top.share >= 1
          ? `Не держится: ${top.action.name.toLowerCase()} — ${Math.round(top.share * 100)}% от максимума`
          : `Сейчас решает: ${top.action.name.toLowerCase()} — ${Math.round(top.share * 100)}% от максимума`;
      el.verdict.classList.toggle('is-over', top.share >= 1);
      rows.forEach((li, i) => {
        const d = demands[i];
        li.hidden = !d;
        if (!d) return;
        const pct = Math.round(d.share * 100);
        li.classList.toggle('is-top', i === 0);
        li.classList.toggle('is-over', d.share >= 1);
        li.querySelector('.weak__name').textContent = d.action.name;
        li.querySelector('.weak__val').textContent = `${fmt(d.torque)} из ${fmt(d.max)} ${d.action.unit ?? 'Н·м'} · ${pct}%`;
        li.querySelector('i').style.width = `${Math.min(pct, 100)}%`;
      });
    },
  };
}
