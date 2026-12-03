/**
 * The match sheet: both athletes' techniques and the opponent's strength,
 * the verdict, and two tabs — the grip (three sliders, each over a curve of
 * how the margin changes along it) and every athlete's weakest links. The
 * physics is in data/match.js; this only draws it and reports choices.
 */

import { scrubbing } from './drawer.js';

const $ = (id) => document.getElementById(id);
const pct = (x) => `${Math.round(x * 100)}%`;
const signed = (x) => {
  const p = Math.round(x * 100);
  return p === 0 ? '0%' : `${p > 0 ? '+' : '−'}${Math.abs(p)}%`;
};
const num = (x) => String(Math.round(x * 100) / 100).replace('.', ',');
const SVG = 'http://www.w3.org/2000/svg';

/**
 * What each trunk holds about the hips (data/match.js, trunk), mine/his, with
 * the upper body's weight. Sizes only: which way is in the export. A report,
 * not a link yet.
 */
function trunkText({ me, opp }) {
  const pair = (q) => `${Math.round(Math.abs(me.total[q]))}/${Math.round(Math.abs(opp.total[q]))}`;
  return `Корпус на тазу (с весом тела, в вердикт пока не входит): скрутка ${pair('turn')}, наклон вбок ${pair('bend')}, вперёд-назад ${pair('lean')} Н·м.`;
}

/**
 * The free hand on its peg (data/peg.js), a report like the trunk's: what
 * each one's hand does to his peg — the two largest parts, in kg — and the
 * grip force at which the trunk, helped by it, would give out (without it in
 * brackets). Which way the hand pulls depends on how the model holds the peg.
 */
function pegText({ me, opp }, kg) {
  const parts = (h) => {
    const list = [
      [h.back, 'к себе', 'от себя'],
      [h.left, 'влево', 'вправо'],
      [h.down, 'вниз', 'вверх'],
    ]
      .map(([v, plus, minus]) => [Math.abs(v) / 9.81, v > 0 ? plus : minus])
      .filter(([v]) => v >= 1)
      .sort((a, b) => b[0] - a[0])
      .slice(0, 2);
    return list.length ? list.map(([v, word]) => `${word} ${Math.round(v)}`).join(', ') + ' кг' : 'почти без усилия';
  };
  const k = (t) => Math.round(t.kg);
  return (
    `Свободная рука на рукоятке: ты — ${parts(me.peg.hand)}, он — ${parts(opp.peg.hand)}. ` +
    `С ней корпус выдержит ${k(me.peg.limit)}/${k(opp.peg.limit)} кг на захвате (без неё ${k(me.aloneLimit)}/${k(opp.aloneLimit)}), схватка — ${Math.round(kg)} кг.`
  );
}

/** A native select: compact on a phone, and Telegram shows the system picker. */
function picker(select, items, active, onPick) {
  select.replaceChildren(
    ...items.map((item) => {
      const option = document.createElement('option');
      option.value = item.id;
      option.textContent = item.label;
      option.selected = item.id === active;
      return option;
    }),
  );
  select.addEventListener('change', () => onPick(select.value));
}

/** What a grip value means, in words. */
const DEPTHS = [
  [0.15, 'на пальцах', 'хват на пальцах'],
  [0.4, 'мелкий', 'мелкий хват'],
  [0.65, 'средний', 'средний хват'],
  [0.9, 'глубокий', 'глубокий хват'],
  [Infinity, 'ладонь в ладонь', 'хват ладонь в ладонь'],
];
const depthWords = (d) => DEPTHS.find(([upTo]) => d < upTo);
const START_ORDER = ['even', 'me', 'opp'];
const START_LABEL = { even: 'Старт ровно', me: 'Ты быстрее', opp: 'Он быстрее' };
const DESCRIBE = {
  depth: (d) => depthWords(d)[1],
  height: (h) => (Math.abs(h) < 0.125 ? 'ровно' : h > 0 ? `ты выше ${num(h)} см` : `он выше ${num(-h)} см`),
  rotation: (r) => (Math.abs(r) < 3 ? 'ровно' : r < 0 ? `к крюку ${Math.round(-r)}°` : `к верху ${Math.round(r)}°`),
};

export function createMatchPanel({ techniques, profiles, params, initial, on }) {
  const el = {
    root: $('match'),
    verdict: $('m-verdict'),
    detail: $('m-detail'),
    play: $('m-play'),
    grip: $('m-grip'),
    links: $('m-links'),
    me: $('m-links-me'),
    opp: $('m-links-opp'),
    zones: $('m-zones'),
    need: $('m-need'),
    range: $('m-range'),
    muscles: $('m-muscles'),
    profile: $('m-profile'),
  };
  picker($('m-me'), techniques, initial.me, (id) => on.change({ me: id }));
  picker($('m-opp'), techniques, initial.opp, (id) => on.change({ opp: id }));
  picker($('m-profile'), profiles, initial.profile, (id) => on.change({ profile: id }));
  el.play.addEventListener('click', () => on.play());
  $('m-maxima').addEventListener('click', () => on.maxima());

  // Tabs: the grip or the links.
  const tabs = [...$('m-tabs').querySelectorAll('button')];
  for (const b of tabs) {
    b.addEventListener('click', () => {
      for (const t of tabs) t.setAttribute('aria-checked', String(t === b));
      el.grip.hidden = b.dataset.tab !== 'grip';
      el.links.hidden = b.dataset.tab !== 'links';
      on.tab();
    });
  }

  // One slider per grip parameter, drawn over its margin curve.
  const rows = new Map(
    params.map((p) => {
      const row = document.createElement('div');
      row.className = 'grip__row';
      row.innerHTML =
        '<span class="grip__name"></span>' +
        '<div class="grip__track"><svg class="grip__curve" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"></svg>' +
        '<input type="range" /></div>' +
        '<output class="grip__val"></output>';
      row.querySelector('.grip__name').textContent = p.label;
      const input = row.querySelector('input');
      Object.assign(input, { min: String(p.min), max: String(p.max), step: String(p.step) });
      input.setAttribute('aria-label', p.label);
      input.addEventListener('input', () => on.grip({ [p.key]: Number(input.value) }, false));
      input.addEventListener('change', () => on.grip({ [p.key]: Number(input.value) }, true));
      scrubbing($('sheet'), input, row);
      el.grip.append(row);
      return [p.key, { p, row, input, out: row.querySelector('output'), svg: row.querySelector('svg') }];
    }),
  );

  const foot = document.createElement('div');
  foot.className = 'grip__foot';
  foot.innerHTML =
    '<button class="chip grip__straps" type="button" aria-pressed="false">Ремни</button>' +
    '<button class="chip grip__start" type="button" title="Кто быстрее со старта: реакция на «Марш!» и набор силы">Старт ровно</button>' +
    '<p class="grip__hint"><span class="grip__sense"></span><span class="grip__best"></span></p>' +
    '<button class="chip chip--accent grip__set" type="button" hidden>Поставить</button>';
  el.grip.append(foot);
  const straps = foot.querySelector('.grip__straps');
  const sense = foot.querySelector('.grip__sense');
  const best = foot.querySelector('.grip__best');
  const setBest = foot.querySelector('.grip__set');
  straps.addEventListener('click', () => on.grip({ straps: straps.getAttribute('aria-pressed') !== 'true' }, true));
  const start = foot.querySelector('.grip__start');
  start.dataset.start = initial.start ?? 'even';
  start.addEventListener('click', () => {
    const next = START_ORDER[(START_ORDER.indexOf(start.dataset.start) + 1) % START_ORDER.length];
    start.dataset.start = next;
    start.textContent = START_LABEL[next];
    on.start(next);
  });
  let bestDepth = null;
  setBest.addEventListener('click', () => bestDepth !== null && on.grip({ depth: bestDepth }, true));

  const list = (ol, demands, broke) => {
    ol.replaceChildren(
      ...demands.slice(0, 3).map((d, i) => {
        const li = document.createElement('li');
        li.className = `m-link${i === 0 && broke ? ' is-broke' : ''}`;
        li.innerHTML = '<span></span><b></b><i><s></s></i>';
        li.querySelector('span').textContent = d.action.name;
        li.querySelector('b').textContent = pct(Math.min(d.share, 9.99));
        li.querySelector('s').style.width = pct(Math.min(d.share, 1));
        return li;
      }),
    );
  };
  const failure = (d) => d.action.failure ?? d.action.name.toLowerCase();

  /** A margin curve: green where you hold more, red where he does, on a shared scale. */
  const curve = (svg, margins, scale) => {
    const n = margins.length;
    const y = (m) => 12 - (11 * Math.max(-scale, Math.min(scale, m))) / scale;
    const line = margins.map((m, i) => `${((100 * i) / (n - 1)).toFixed(2)},${y(m).toFixed(2)}`).join(' L');
    const area = `M0,12 L${line} L100,12 Z`;
    const id = svg.dataset.id ?? (svg.dataset.id = `c${Math.random().toString(36).slice(2, 8)}`);
    svg.innerHTML =
      `<defs><clipPath id="${id}u"><rect x="0" y="0" width="100" height="12"/></clipPath>` +
      `<clipPath id="${id}d"><rect x="0" y="12" width="100" height="12"/></clipPath></defs>` +
      `<path d="${area}" class="grip__win" clip-path="url(#${id}u)"/>` +
      `<path d="${area}" class="grip__lose" clip-path="url(#${id}d)"/>` +
      `<path d="M0,12 L100,12" class="grip__zero"/>` +
      `<path d="M${line}" class="grip__line" fill="none"/>`;
    svg.setAttribute('xmlns', SVG);
  };

  return {
    set hidden(v) {
      el.root.hidden = v;
    },

    /** Put the sliders where the grip is (after a reset or "Поставить"). */
    setGrip(grip) {
      for (const [key, r] of rows) {
        r.input.value = String(grip[key]);
        r.out.textContent = DESCRIBE[key](grip[key]);
      }
      straps.setAttribute('aria-pressed', String(grip.straps));
      rows.get('depth').row.classList.toggle('is-off', grip.straps);
      rows.get('depth').input.disabled = grip.straps;
    },

    /**
     * How much the verdict rests on the contested direction: the margin when
     * the opponent's intent or mine sets it more (40/60 either way). When the
     * range crosses zero, the winner is not settled by the model.
     */
    renderRange(lo, hi) {
      const open = lo < -0.03 && hi > 0.03;
      el.range.classList.toggle('is-open', open);
      // One line, so the sheet does not grow over the elbows; the why is in the title.
      el.range.textContent = `Вилка 40/60: ${signed(lo)}…${signed(hi)}${open ? ' — победитель не определён' : ''}`;
      el.range.title =
        'Каким был бы перевес, если направление нагрузки в замке задаёт больше соперник или ты (40/60 вместо поровну). ' +
        'Если вилка проходит через ноль, модель победителя не определяет — нужна проверка на видео.';
    },

    /**
     * The muscle model's verdict (data/muscleModel.js), a draft beside the
     * main one: `margin` mine over his, `mine` the names of my muscles at the
     * limit, `agrees` whether it picks the same winner as the main verdict.
     */
    renderMuscles({ margin, mine, agrees }) {
      if (margin == null) {
        el.muscles.textContent = '';
        return;
      }
      const verdict = Math.abs(margin) < 0.005 ? 'ничья' : margin > 0 ? `ты +${pct(margin)}` : `тебе не хватает ${pct(1 / (1 + margin) - 1)}`;
      el.muscles.classList.toggle('is-open', !agrees);
      // One line where it fits: the sheet must leave both elbows in frame.
      el.muscles.textContent = `По мышцам (черновик): ${verdict}${agrees ? '' : ' — расходится'} · у тебя упираются ${mine.join(', ').toLowerCase()}`;
      el.muscles.title =
        'Та же схватка, но держат её мышцы, а не независимые максимумы движений: одна мышца работает на несколько суставов, ' +
        'и её плечо рычага меняется с позой. Зависимость силы мышцы от её длины пока не учтена; где модели расходятся, нужна проверка динамометром.';
    },

    /** Show a profile as chosen (after the opponent's maxima are saved). */
    setProfile(id) {
      el.profile.value = id;
    },

    /**
     * What it would take to win: [{ name, gain }] (gain in words: "+4,5 кг"),
     * or `winning` with the link that would give first.
     */
    renderNeeds({ list, winning, first, custom }) {
      const who = custom === false ? ' Максимумы соперника не введены — у него типичные.' : '';
      if (winning) {
        el.need.textContent = `Ты сильнее в этом замке: первым у тебя упрётся «${first.toLowerCase()}».${who}`;
        return;
      }
      el.need.replaceChildren(document.createTextNode('Чтобы выиграть, добавь: '));
      list.forEach((n, i) => {
        if (i) el.need.append(' · ');
        const b = document.createElement('b');
        b.textContent = `${n.name} ${n.gain}`;
        el.need.append(b);
        if (n.how) el.need.append(` (${n.how})`);
      });
      el.need.append(`.${who}`);
    },

    setPlaying(playing) {
      el.play.disabled = playing;
      el.play.textContent = playing ? '…' : '▶ Схватка';
    },

    /**
     * A bout (data/bout.js): "ready" while it is worked out, then live from the
     * referee's call, then how it ended — with the lock's place over time.
     */
    renderBout({ phase, t = 0, kg = 0, position = null, trace = null, end = 0, outcome = null, speed = 1 }) {
      if (phase === 'ready') {
        el.verdict.textContent = 'Готовы…';
        el.verdict.dataset.winner = 'even';
        el.detail.textContent = 'Судья ставит руки.';
        el.range.textContent = '';
        el.range.classList.remove('is-open');
        return;
      }
      const sec = (x) => `${x.toFixed(x < 10 ? 2 : 1).replace('.', ',')} с`;
      const where = (p) => {
        if (!p || (!p.pin && p.amount < 0.5)) return 'замок на месте';
        const who = p.side === 'opp' ? 'у него' : 'у тебя';
        if (p.pin) return `${who}: рука ${p.amount < 0.5 ? 'на валике' : `в ${Math.round(p.amount)} см над валиком`}`;
        const what = p.unit === '%' ? `${p.link.action.name.toLowerCase()} раскрыт на ${Math.round(p.amount)}%` : `${p.link.action.name.toLowerCase()} −${Math.round(p.amount)}${p.unit === '°' ? '°' : ' см'}`;
        return `${who}: ${what}`;
      };
      const kgText = `${Math.round(kg)} кг`;
      if (phase === 'live') {
        el.verdict.dataset.winner = position ? (position.side === 'opp' ? 'me' : 'opp') : 'even';
        el.verdict.textContent = t < 0.15 ? 'Марш!' : `Схватка · ${sec(t)}${speed > 1.05 ? ` · ×${Math.round(speed)}` : ''}`;
        el.detail.textContent = `${where(position)[0].toUpperCase()}${where(position).slice(1)} · ${kgText}`;
      } else {
        const { winner, link, stall } = outcome;
        el.verdict.dataset.winner = winner ?? 'even';
        if (winner && outcome.slip) {
          el.verdict.dataset.winner = 'even';
          el.verdict.textContent = `${winner === 'me' ? 'У него' : 'У тебя'} раскрылся хват`;
          el.detail.textContent = `На ${sec(outcome.breakTime)} кисть вышла из захвата. По правилам WAF — перезахват в ремнях и заново.`;
        } else if (winner) {
          el.verdict.textContent = winner === 'me' ? `Ты прижал за ${sec(outcome.time)}` : `Тебя прижали за ${sec(outcome.time)}`;
          el.detail.textContent = `Слом на ${sec(outcome.breakTime)} — ${winner === 'me' ? 'у соперника' : 'у тебя'} сдаёт ${failure({ action: link.action })}; дальше рука на валик. Сила в замке ${kgText}.`;
        } else if (stall) {
          el.verdict.textContent = `Стоп с ${sec(stall.since)}`;
          el.detail.textContent = position && position.amount >= 0.5
            ? `Замок встал — ${where(position)}. Оба на пределе и устают одинаково, дальше не сдвинется. ${kgText}.`
            : `Замок не сдвинулся: силы в нём равны. ${kgText}.`;
        } else {
          el.verdict.textContent = `${sec(end)} без исхода`;
          el.detail.textContent = `Замок ещё ползёт — ${where(position)}. ${kgText}.`;
        }
      }
      // The lock's place over time: up, towards his break; down, towards mine.
      if (trace) {
        const T = Math.max(end, 0.5);
        const pts = [];
        for (const e of trace) {
          if (e.t > t) break;
          pts.push(`${((100 * e.t) / T).toFixed(2)},${(12 - 11 * Math.max(-1, Math.min(1, e.x))).toFixed(2)}`);
        }
        const line = pts.join(' L');
        const id = 'bout';
        el.range.classList.remove('is-open');
        el.range.title = 'Где замок по ходу схватки: вверх — к срыву соперника, вниз — к твоему.';
        el.range.innerHTML =
          `<svg class="match__trace" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">` +
          `<defs><clipPath id="${id}u"><rect x="0" y="0" width="100" height="12"/></clipPath>` +
          `<clipPath id="${id}d"><rect x="0" y="12" width="100" height="12"/></clipPath></defs>` +
          (pts.length > 1
            ? `<path d="M0,12 L${line} L${pts[pts.length - 1].split(',')[0]},12 Z" class="grip__win" clip-path="url(#${id}u)"/>` +
              `<path d="M0,12 L${line} L${pts[pts.length - 1].split(',')[0]},12 Z" class="grip__lose" clip-path="url(#${id}d)"/>` +
              `<path d="M${line}" class="grip__line" fill="none"/>`
            : '') +
          `<path d="M0,12 L100,12" class="grip__zero"/></svg>`;
      }
    },

    /** Who is quicker off the call, as the start chip shows it. */
    setStart(id) {
      start.dataset.start = id;
      start.textContent = START_LABEL[id];
    },

    render(result) {
      const { winner, margin, kg } = result;
      const kgText = `${Math.round(kg)} кг`;
      if (winner === 'even') {
        el.verdict.textContent = 'Равная схватка';
        el.detail.textContent = `Оба упираются в ${kgText}: первым сдаётся тот, кто дрогнет — «${failure(result.me[0])}».`;
      } else if (winner === 'me') {
        el.verdict.textContent = `Ты держишь на ${pct(margin)} больше`;
        el.detail.textContent = `Соперник ломается первым на ${kgText}: ${failure(result.opp[0])}.`;
      } else {
        el.verdict.textContent = `Тебе не хватает ${pct(1 / (1 + margin) - 1)}`;
        el.detail.textContent = `Первым сдаёшься ты на ${kgText}: ${failure(result.me[0])}.`;
      }
      el.verdict.dataset.winner = winner;
      list(el.me, result.me, winner !== 'me');
      list(el.opp, result.opp, winner !== 'opp');
      // Where the grip holds at that force (data/match.js, zones).
      const z = result.zones;
      // Mine/his, kept short: the sheet must leave both elbows in frame.
      const n = (x) => Math.round(x / 9.81);
      const nm = (x) => Math.round(x);
      const pads = result.pads; // how hard each elbow is pressed in
      const bone = result.humerus; // the humerus in its distal third: a load, not a risk
      const fingers = result.grip.straps ? `ремень ${n(z.strap)}` : `пальцы ${n(z.me)}/${n(z.opp)}`;
      el.zones.textContent =
        `Ты/он. Хват: ладонь ${n(z.palm)} · ${fingers} · большие ${n(z.thumbs)} кг. ` +
        `Локоть в подушку ${n(Math.max(0, pads.me.y))}/${n(Math.max(0, pads.opp.y))} кг. ` +
        `Плечевая кость: кручение ${nm(bone.me.torsion)}/${nm(bone.opp.torsion)}, изгиб ${nm(bone.me.bending)}/${nm(bone.opp.bending)} Н·м.` +
        (result.trunk ? ` ${trunkText(result.trunk)} ${pegText(result.trunk, result.kg)}` : '');
    },

    /**
     * `sweeps` — { depth, height, rotation }: { values, margins } from
     * MatchSolver.sweep(); `margin` — the current one. Draws the curves and
     * says what each parameter is worth and which depth suits you.
     */
    renderSweeps(sweeps, grip, margin) {
      const all = Object.values(sweeps).flatMap((s) => s.margins);
      const scale = Math.min(1, Math.max(0.1, ...all.map(Math.abs)));
      for (const [key, r] of rows) if (sweeps[key]) curve(r.svg, sweeps[key].margins, scale);

      // Worth of each parameter around where the grip is now.
      const at = (s, v) => {
        const i = Math.max(0, Math.min(s.values.length - 2, Math.floor(((v - s.values[0]) / (s.values.at(-1) - s.values[0])) * (s.values.length - 1))));
        const f = (v - s.values[i]) / (s.values[i + 1] - s.values[i]);
        return s.margins[i] + (s.margins[i + 1] - s.margins[i]) * Math.max(0, Math.min(1, f));
      };
      const perCm = (at(sweeps.height, grip.height + 0.5) - at(sweeps.height, grip.height - 0.5)) / 1;
      const per10 = (at(sweeps.rotation, grip.rotation + 5) - at(sweeps.rotation, grip.rotation - 5)) / 1;
      const turn = per10 >= 0 ? 'к верху' : 'к крюку';
      sense.textContent = `1 см высоты: ${signed(perCm)} · 10° ${turn}: ${signed(Math.abs(per10))}.`;

      // The depth that suits you, all else as it is.
      const d = sweeps.depth;
      const i = d.margins.indexOf(Math.max(...d.margins));
      const gain = d.margins[i] - margin;
      bestDepth = null;
      if (grip.straps) best.textContent = 'С ремнями глубина почти не важна.';
      else if (gain > 0.02 && Math.abs(d.values[i] - grip.depth) > 0.08) {
        bestDepth = Math.round(d.values[i] * 20) / 20;
        best.textContent = `Тебе выгоднее ${depthWords(bestDepth)[2]}: ${signed(gain)}.`;
      } else best.textContent = 'Глубина уже лучшая для тебя.';
      setBest.hidden = bestDepth === null;
    },
  };
}
