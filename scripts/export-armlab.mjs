/**
 * ArmLab data export: everything the model assumes and everything it says,
 * as CSV tables for checking and calibrating it elsewhere (pandas, R, a
 * spreadsheet).
 *
 *   npm run export:armlab [-- out-dir]      default: export/armlab
 *
 * UTF-8 with a BOM, comma-separated, dot decimals. Each table is described
 * column by column in columns.csv; meta.csv says which commit produced it.
 *
 * Tables:
 *   parameters      every constant: value, unit, meaning, where it comes from
 *   actions         the 21 joint and trunk actions: typical maximum, test, lever
 *   action_muscles  which muscles carry each action, and how much
 *   muscles         the 35 muscles: names, path frames, shape
 *   techniques      the four techniques: pose, pull, twist
 *   grip_tables     the grip geometry tables, by how far along the hand
 *   matches         the big grid: techniques × opponent × strength × grip
 *   needs           what it takes to win, per matchup, in the test's units
 *   exercises       every exercise through the rep: pose, link loads, pad
 */

import { register } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const three = pathToFileURL(fileURLToPath(new URL('../vendor/three/three.module.min.js', import.meta.url))).href;
register(
  `data:text/javascript,${encodeURIComponent(
    `export async function resolve(s, c, next) { return s === 'three' ? { url: ${JSON.stringify(three)}, shortCircuit: true } : next(s, c); }`,
  )}`,
);

const root = fileURLToPath(new URL('..', import.meta.url));
const src = (p) => pathToFileURL(join(root, 'armwrestling/src', p)).href;
const { Rig, BASE_SIZE, UPPER_LEN, SHOULDER, ELBOW, WRIST, HIP, TRUNK_COM, OTHER_SHOULDER } = await import(src('render/rig.js'));
const { TABLE, TOUCH_SLANT, PEG_HOLD } = await import(src('render/stage.js'));
const { FREE_JOINTS } = await import(src('data/peg.js'));
const { ACTIONS, ACTION_MUSCLES, TYPICAL } = await import(src('data/strength.js'));
const { MUSCLES } = await import(src('data/anatomy.js'));
const { EXERCISES, RHYTHM, effort, phaseAt, poseAt } = await import(src('data/exercises.js'));
const { COORDS, PAD_FRICTION, TRUNK_COORDS, TRUNK_ALONE, UPPER_BODY, jointDemands, elbowMotion, resistanceLoads, padLinks } = await import(src('data/mechanics.js'));
const M = await import(src('data/match.js'));
const T = await import(src('data/tests.js'));

const out = process.argv[2] ?? join(root, 'export/armlab');
mkdirSync(out, { recursive: true });
const DEG = 180 / Math.PI;
const G = 9.81;
const r = (x, d = 4) => (typeof x !== 'number' || Number.isNaN(x) ? (x ?? '') : Number(x.toFixed(d)));
const columns = []; // [table, column, unit, meaning]

/** Write a table: `cols` is [[name, unit, meaning]], `rows` are arrays in that order. */
function table(name, cols, rows) {
  const esc = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.map((c) => esc(c[0])).join(','), ...rows.map((row) => row.map(esc).join(','))];
  writeFileSync(join(out, `${name}.csv`), `﻿${lines.join('\n')}\n`);
  for (const [col, unit, meaning] of cols) columns.push([name, col, unit, meaning]);
  console.log(`${name}.csv`.padEnd(22), String(rows.length).padStart(6), 'rows');
}

// ── parameters ──────────────────────────────────────────────────────────────
const P = [];
const param = (group, name, value, unit, meaning, status, source, file) => P.push([group, name, value, unit, meaning, status, source, file]);
const WAF = 'WAF, правила и чертёж стола';
param('стол', 'tabletop width', r(TABLE.top.width * 10, 1), 'см', 'ширина столешницы, поперёк линии спортсменов', 'правило', WAF, 'render/stage.js');
param('стол', 'tabletop depth', r(TABLE.top.depth * 10, 1), 'см', 'глубина столешницы, между спортсменами', 'правило', WAF, 'render/stage.js');
param('стол', 'table height', r(TABLE.top.height * 10, 1), 'см', 'от пола до верха столешницы', 'правило', WAF, 'render/stage.js');
param('стол', 'tabletop thickness', r(TABLE.top.thick * 10, 1), 'см', 'толщина столешницы', 'оценка', 'в правилах нет', 'render/stage.js');
param('стол', 'elbow pad size', r(TABLE.pad.size * 10, 1), 'см', 'сторона подушки под локоть', 'правило', WAF, 'render/stage.js');
param('стол', 'elbow pad height', r(TABLE.pad.height * 10, 1), 'см', 'толщина подушки', 'правило', WAF, 'render/stage.js');
param('стол', 'elbow pad from edge', r(TABLE.pad.edge * 10, 1), 'см', 'от края стола со стороны спортсмена до подушки', 'правило', WAF, 'render/stage.js');
param('стол', 'elbow pad off centre line', r(TABLE.pad.offset * 10, 1), 'см', 'центр подушки — вправо от центральной линии для своего спортсмена (на столе для правой руки): подушки стоят по диагонали, от 40 до 58 см от его левой кромки', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad length', r(TABLE.touch.length * 10, 1), 'см', 'длина валика для пина', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad width', r(TABLE.touch.width * 10, 1), 'см', 'ширина валика', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad height', r(TABLE.touch.height * 10, 1), 'см', 'высота валика: пин — кисть проигравшего (от линии запястья до кончиков пальцев) касается его верха или уходит ниже (правило 5.3.2)', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad inner far corner', r(TABLE.touch.inner * 10, 1), 'см', 'от левой боковой кромки до внутреннего дальнего угла валика', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad outer near corner', r(TABLE.touch.outer * 10, 1), 'см', 'от левой боковой кромки до внешнего ближнего угла валика', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad from elbow pad', r(TABLE.touch.gap * 10, 1), 'см', 'от левой стороны подушки под локоть до внутренней стороны валика, на уровне дальней стороны подушки', 'правило', WAF, 'render/stage.js');
param('стол', 'touch pad slant', r((TOUCH_SLANT * 180) / Math.PI, 1), '°', 'наклон валика к линии между спортсменами: дальним концом к боковой кромке и рукояти', 'правило', 'выведено из трёх размеров чертежа WAF', 'render/stage.js');
param('стол', 'peg diameter', r(TABLE.peg.radius * 20, 2), 'см', 'диаметр штыря', 'правило', WAF, 'render/stage.js');
param('стол', 'peg height', r(TABLE.peg.height * 10, 1), 'см', 'высота штыря над столешницей', 'правило', WAF, 'render/stage.js');
param('рука', 'upper arm length', r(UPPER_LEN * 10, 1), 'см', 'от центра плеча до центра локтя', 'оценка', 'стилизованная геометрия', 'render/rig.js');
param('рука', 'elbow to wrist', r(WRIST.length() * 10, 1), 'см', 'от центра локтя до запястья (по оси предплечья)', 'оценка', 'стилизованная геометрия', 'render/rig.js');
param('корпус', 'hips from shoulder', HIP.toArray().map((x) => r(x * 10, 1)).join(' / '), 'см', 'таз от центра правого плеча в покое (вправо / вверх / вперёд): ось поворотов корпуса', 'оценка', 'стилизованная геометрия', 'render/rig.js');
param('корпус', 'upper body mass', UPPER_BODY.mass, 'кг', 'масса тела спортсмена для веса верха тела', 'оценка', 'приложение её не спрашивает', 'data/mechanics.js');
param('корпус', 'upper body share', UPPER_BODY.share, 'доля массы', 'верх тела, опирающийся на таз: голова, туловище и другая рука', 'литература', 'Winter 2009: HAT 0,678 без руки на столе 0,050', 'data/mechanics.js');
param('корпус', 'upper body centre of mass', TRUNK_COM.toArray().map((x) => r(x * 10, 1)).join(' / '), 'см', 'центр масс верха тела от центра правого плеча в покое: 0,626 пути от таза к середине плеч', 'литература + оценка', 'Winter 2009 (HAT); середина плеч и наклон — оценка для стойки', 'render/rig.js');
for (const [q, name] of [['turn', ['скрутка влево', 'скрутка вправо']], ['bend', ['наклон влево', 'наклон вправо']], ['lean', ['сгибание (вперёд)', 'разгибание (назад)']]]) {
  ['+', '-'].forEach((dir, i) =>
    param('корпус', `TRUNK_ALONE.${q}${dir}`, TRUNK_ALONE[q][dir], 'Н·м', `максимум корпуса на тазу: ${name[i]} — одни мышцы корпуса, сидя, таз и плечи закреплены; без ног и руки на рукояти`, 'литература', 'Pan и др. 2025, 61 мужчина 24 лет, 73 кг, медианы', 'data/mechanics.js'),
  );
}
param('рукоятка', 'peg hold across', r(PEG_HOLD.left * 10, 1), 'см', 'ось штыря от центральной линии стола к левой руке спортсмена; вдоль стола — посередине между локтями', 'правило', WAF + ': штыри посередине коротких кромок', 'render/stage.js');
param('рукоятка', 'peg hold height', r((PEG_HOLD.y - (TABLE.pad.top - TABLE.pad.height)) * 10, 1), 'см', 'центр кулака на штыре над столешницей: верх кулака чуть ниже верха штыря', 'оценка', 'правила говорят только, что рукоять держат', 'render/stage.js');
param('рукоятка', 'other shoulder', OTHER_SHOULDER.toArray().map((x) => r(x * 10, 1)).join(' / '), 'см', 'центр левого плеча от центра правого (в системе груди): на нём висит свободная рука', 'оценка', 'стилизованная геометрия: где кончается нарисованная грудь', 'render/rig.js');
param('рукоятка', 'free arm ranges', 'ротация плеча ±90°, горизонтальное отведение −120…+45°', '', 'диапазоны свободной руки шире, чем у рабочей в замке: с узкими (±60…70°) решатель сгибал кисть на 70°', 'оценка', 'нормы AAOS; ноль ротации плеча модели — около анатомической нейтрали', 'data/peg.js');
param('рукоятка', 'free arm clearance', 'плечо 4,5 / предплечье 4 см', '', 'свободная рука — две капсулы, которые не входят в столешницу и валики и не опираются на них', 'оценка', 'радиусы кожи модели', 'data/peg.js');
param('рукоятка', 'free arm maxima', 'как рабочей', '', 'максимумы свободной руки — те же, что у рабочей (у левой обычно чуть меньше)', 'допущение', '', 'data/peg.js');
param('рука', 'elbow centre over pad', 2.8, 'см', 'от центра локтя до поверхности подушки', 'оценка', 'мягкие ткани под локтём', 'render/overlays.js');
param('схватка', 'PAD_DISTANCE', r(M.PAD_DISTANCE * 10, 1), 'см', 'между центрами локтей вдоль стола', 'оценка', 'не измерено', 'data/match.js');
param('схватка', 'PAD_LATERAL', r(M.PAD_LATERAL * 10, 1), 'см', 'между локтями поперёк стола: каждый локоть на внутренней части своей подушки, в 2 см вправо от центральной линии (правила задают подушки, а не место локтя на них); в центрах подушек было бы 15,2 см, и кисти в замке разгибались бы ~1° на см', 'оценка', 'не измерено — по видео', 'data/match.js');
param('схватка', 'PAD_FRICTION', PAD_FRICTION, '', 'трение локтя о подушку (кожа по винилу)', 'оценка', 'не измерено; почти всегда используется до предела', 'data/mechanics.js');
param('схватка', 'PINCH', M.MODEL.grip.PINCH, 'доля хвата', 'сила, которой держит замок больших пальцев, как доля силы на кистевом динамометре; на исход не влияет', 'оценка', 'порядок отношения щипка к хвату — Mathiowetz и др., 1985; что замок равен щипку — допущение', 'data/match.js');
param('схватка', 'split', 0.5, 'доля', 'доля намерения соперника в направлении оспариваемой нагрузки W', 'гипотеза', 'проверяется только опытом: датчик силы между руками или видео; вилка 0.4–0.6 в matches', 'data/match.js');
param('схватка', 'DEPTH_Y shallow', M.MODEL.grip.DEPTH_Y[0], 'дм по кисти', 'где лежит кисть соперника при глубине 0 (на пальцах)', 'оценка', '', 'data/match.js');
param('схватка', 'DEPTH_Y deep', M.MODEL.grip.DEPTH_Y[1], 'дм по кисти', 'где лежит кисть соперника при глубине 1 (ладонь в ладонь)', 'оценка', '', 'data/match.js');
param('схватка', 'STRAP_Y', M.MODEL.grip.STRAP_Y, 'дм по кисти', 'где держит ремень', 'оценка', '', 'data/match.js');
for (const [k, v] of Object.entries(M.MODEL.lock.STIFF)) param('замок', `STIFF.${k}`, v, '', 'насколько жёстко сустав держит позу техники в замке', 'параметр решателя', '', 'data/match.js');
for (const k of ['GAP', 'FACE', 'TURN', 'GOAL', 'LIMIT']) param('замок', k, M.MODEL.lock[k], '', 'вес невязки в методе Левенберга–Марквардта', 'параметр решателя', '', 'data/match.js');
for (const [k, [lo, hi]] of Object.entries(M.MODEL.lock.LIMITS)) {
  param('пределы', `LIMITS.${k} min`, r(lo * DEG, 1), '°', 'анатомический предел (мягкий, штрафом)', 'оценка', 'общие анатомические диапазоны', 'data/match.js');
  param('пределы', `LIMITS.${k} max`, r(hi * DEG, 1), '°', 'анатомический предел (мягкий, штрафом)', 'оценка', 'общие анатомические диапазоны', 'data/match.js');
}
for (const [k, v] of Object.entries(M.MODEL.breakdown.YIELD)) param('срыв', `YIELD.${k}`, r(v * DEG, 1), '°', 'насколько уступает сустав в анимации срыва', 'для анимации', '', 'data/match.js');
param('срыв', 'YIELD_BODY', r(M.MODEL.breakdown.YIELD_BODY * 10, 1), 'см', 'насколько утаскивает плечо, когда сдаёт корпус', 'для анимации', '', 'data/match.js');
param('срыв', 'DRIVE', r(M.MODEL.breakdown.DRIVE * 10, 1), 'см', 'насколько победитель продавливает замок', 'для анимации', '', 'data/match.js');
param('срыв', 'DRIVE_COST', M.MODEL.breakdown.DRIVE_COST, '1/рад', 'цена радиана шага победителя у звена без нагрузки; делится на запас звена (1 − доля / доля самого нагруженного)', 'оценка', 'сила–скорость по Хиллу: звено с запасом движется охотнее', 'data/match.js');
param('срыв', 'DRIVE_ROOM', M.MODEL.breakdown.DRIVE_ROOM, '', 'наименьший запас звена в цене шага; по этой цене победитель и уступает', 'оценка', '', 'data/match.js');
param('пересчёт', 'Epley', '1RM = вес × (1 + повторы/30)', '', 'разовый максимум из подхода', 'литература', 'Epley, 1985', 'data/tests.js');
param('пересчёт', 'g', G, 'м/с²', 'ускорение свободного падения', 'константа', '', 'data/tests.js');
table(
  'parameters',
  [
    ['group', '', 'раздел'],
    ['name', '', 'имя константы в коде'],
    ['value', 'см. unit', 'значение'],
    ['unit', '', 'единица'],
    ['meaning', '', 'что это'],
    ['status', '', 'правило / литература / оценка / параметр решателя'],
    ['source', '', 'источник, если есть'],
    ['file', '', 'файл в armwrestling/src'],
  ],
  P,
);

// ── actions, tests, muscles ────────────────────────────────────────────────
const levers = T.defaultLevers();
table(
  'actions',
  [
    ['action', '', 'id движения'],
    ['name', '', 'название в приложении'],
    ['coordinate', '', 'координата модели (pron, flex, dev, elbow, ir, sflex, hadd, bx, by, bz, grip)'],
    ['sign', '', '+1 / −1: в какую сторону координаты движение тянет'],
    ['group', '', 'arm / shoulder / body'],
    ['unit', '', 'единица максимума'],
    ['typical', 'unit', 'типичный максимум нетренированного мужчины (порядок величины)'],
    ['test', '', 'lever (вес на рычаге) / direct (показание) / torque (Н·м вручную)'],
    ['test_how', '', 'как выполнять тест'],
    ['lever_m', 'м', 'плечо рычага по умолчанию'],
    ['typical_test_kg', 'кг', 'типичный максимум в килограммах теста (разовый)'],
    ['failure', '', 'что видно, когда звено сдаёт'],
  ],
  ACTIONS.map((a) => {
    const t = T.testOf(a.id);
    const e = T.entryFromMax(a.id, a.typical);
    return [a.id, a.name, a.joint, a.sign, a.group ?? 'arm', a.unit ?? 'Н·м', a.typical, t.kind, t.how ?? '', r(levers[a.id] ?? '', 4), r(e.kg ?? '', 2), a.failure ?? ''];
  }),
);
table(
  'action_muscles',
  [
    ['action', '', 'id движения'],
    ['muscle', '', 'id мышцы'],
    ['weight', '0..1', 'качественная оценка участия мышцы в движении, не доля силы; только окрашивает мышцы, на исход не влияет'],
  ],
  Object.entries(ACTION_MUSCLES).flatMap(([a, ms]) => Object.entries(ms).map(([m, w]) => [a, m, w])),
);
table(
  'muscles',
  [
    ['muscle', '', 'id мышцы'],
    ['name', '', 'название'],
    ['short', '', 'короткое название'],
    ['latin', '', 'латынь'],
    ['origin_frame', '', 'система координат начала (T корпус, H плечо, U локтевая, S мягкие ткани, R лучевая, M кисть, Dd.p фаланга)'],
    ['insertion_frame', '', 'система координат прикрепления'],
    ['points', '', 'контрольных точек в пути'],
    ['belly_radius_cm', 'см', 'радиус брюшка на модели'],
    ['leverage', '', 'есть ли поправка рычага от угла'],
    ['role', '', 'роль в армрестлинге (текст для тренера на проверку)'],
  ],
  MUSCLES.map((m) => [m.id, m.name, m.short, m.latin, m.pts[0][0], m.pts.at(-1)[0], m.pts.length, r(m.r * 10, 2), m.leverage ? 'да' : '', m.role]),
);
table(
  'techniques',
  [
    ['technique', '', 'id техники'],
    ['label', '', 'название'],
    ...['pron', 'flex', 'dev', 'elbow', 'ir', 'sflex', 'hadd'].map((k) => [`pose_${k}`, '°', `целевой угол ${k} в замке`]),
    ['pose_grip', '0..1', 'сжатие кулака'],
    ['pull_x', '', 'направление усилия: −x к своей подушке туше'],
    ['pull_y', '', 'направление усилия: +y вверх'],
    ['pull_z', '', 'направление усилия: −z к себе'],
    ['twist_pron', 'м', 'кручение своими суставами на ньютон тяги: + пронация'],
    ['twist_flex', 'м', '+ капинг (сгибание кисти)'],
    ['twist_dev', 'м', '+ подъём на лучевую'],
  ],
  M.TECHNIQUES.map((t) => [
    t.id,
    t.label,
    ...['pron', 'flex', 'dev', 'elbow', 'ir', 'sflex', 'hadd'].map((k) => t.pose[k] ?? 0),
    t.pose.grip,
    ...t.pull,
    t.twist.pron ?? 0,
    t.twist.flex ?? 0,
    t.twist.dev ?? 0,
  ]),
);
const GRIP_MEANING = {
  PROFILE: ['дм', 'где перепонка соперника над твоей ладонью (x, − в сторону ладони)'],
  WEB: ['дм', 'где перепонка поперёк ладони (z, − к большому пальцу)'],
  BEAR: ['дм', 'центр давления над ладонью (x)'],
  HOLD: ['доля', 'доля силы хвата, которую пальцы реально используют'],
  PATCH: ['м', 'ширина контакта, на которой держится кручение'],
};
table(
  'grip_tables',
  [
    ['table', '', 'таблица в data/match.js'],
    ['y_dm', 'дм', 'где по кисти лежит кисть соперника: от запястья 0, костяшки 1.0'],
    ['value', 'см. unit', 'значение'],
    ['unit', '', 'единица'],
    ['meaning', '', 'что это'],
    ['status', '', 'всё — оценки, калибровать по видео'],
  ],
  Object.entries(GRIP_MEANING).flatMap(([name, [unit, meaning]]) => M.MODEL.grip[name].map(([y, v]) => [name, y, v, unit, meaning, 'оценка'])),
);

// ── matches: the big grid ──────────────────────────────────────────────────
// A trained arm, as in the lint: wrists, forearm and elbow two to two and a half times typical.
const TRAINED = { ...TYPICAL, wristFlex: 30, wristExt: 20, radialDev: 25, ulnarDev: 25, pronation: 20, supination: 22, elbowFlex: 120, elbowExt: 80, shoulderIR: 100, shoulderER: 60, grip: 55 };
const CAPS = { typical: TYPICAL, trained: TRAINED };
const solver = new M.MatchSolver();
const POSE = ['pron', 'flex', 'dev', 'elbow', 'ir', 'sflex', 'hadd'];
const ids = ACTIONS.map((a) => a.id);
const matchCols = [
  ['scenario', '', 'номер строки'],
  ['me', '', 'твоя техника'],
  ['opp', '', 'техника соперника'],
  ['profile', '', 'сила соперника: same как ты, toproller, hooker, stronger (+30%)'],
  ['caps_me', '', 'твои максимумы: typical или trained (см. TRAINED в скрипте)'],
  ['depth', '0..1', 'глубина хвата: 0 на пальцах, 1 ладонь в ладонь'],
  ['height_cm', 'см', '+ твоя кисть выше'],
  ['rotation_deg', '°', 'поворот замка: − к крюку, + к верху'],
  ['rotation_set', '', 'natural (посередине техник) или set (задан)'],
  ['straps', '', '1 ремни'],
  ['winner', '', 'me / opp / even (|margin| < 3%)'],
  ['margin', 'доля', 'перевес: твой предел / его предел − 1'],
  ['margin_split40', 'доля', 'перевес, если направление нагрузки задают 40% его намерения и 60% твоего'],
  ['margin_split60', 'доля', 'перевес при 60% его намерения и 40% твоего (0.5 — основной расчёт)'],
  ['scale_N', 'Н', 'масштаб s оспариваемой нагрузки W в момент срыва (W.F на единицу короче там, где намерения не противоположны)'],
  ['contact_N', 'Н', 'сила, с которой кисти давят друг на друга в момент срыва: s·|W.F|'],
  ['contact_kg', 'кг', 'то же в кг'],
  ['limit_me_N', 'Н', 'масштаб s, который держишь ты'],
  ['limit_opp_N', 'Н', 'масштаб s, который держит соперник'],
  ['first_me', '', 'первое звено, которое сдаётся у тебя'],
  ['first_opp', '', 'первое звено у соперника'],
  ['muscle_margin', 'доля', 'модель мышц (черновик): перевес, когда замок держат мышцы, общие для нескольких суставов, а не независимые максимумы движений'],
  ['muscle_limit_me_N', 'Н', 'модель мышц: масштаб s, который держишь ты'],
  ['muscle_limit_opp_N', 'Н', 'модель мышц: масштаб s соперника'],
  ['muscle_first_me', '', 'модель мышц: что у тебя на пределе первым — мышцы (100%) или звенья плеча, корпуса и хвата'],
  ['muscle_first_opp', '', 'то же у соперника'],
  ['lock_gap_cm', 'см', 'невязка замка'],
  ['lock_facing', '', 'насколько ладони напротив (1 — точно)'],
  ['lock_rotation_deg', '°', 'средняя ротация предплечий в замке'],
  ...POSE.map((k) => [`me_${k}`, '°', `твой угол ${k} в замке`]),
  ...['bx', 'by', 'bz'].map((k) => [`me_${k}_cm`, 'см', `где корпус держит твоё плечо (${k}, от покоя)`]),
  ...POSE.map((k) => [`opp_${k}`, '°', `угол ${k} соперника`]),
  ...['bx', 'by', 'bz'].map((k) => [`opp_${k}_cm`, 'см', `плечо соперника (${k})`]),
  ...['x', 'y', 'z'].map((k) => [`W_F${k}`, 'Н/Н', `оспариваемая сила на твоей кисти на ньютон, мир ${k}`]),
  ...['x', 'y', 'z'].map((k) => [`W_M${k}`, 'Н·м/Н', `оспариваемый момент на ньютон, мир ${k}`]),
  ['zone_palm_N', 'Н', 'держит ладонь в ладонь'],
  ['zone_fingers_me_N', 'Н', 'держат твои пальцы'],
  ['zone_fingers_opp_N', 'Н', 'держат пальцы соперника'],
  ['zone_strap_N', 'Н', 'держит ремень'],
  ['zone_thumbs_N', 'Н', 'держит замок больших пальцев'],
  ['thumb_share_me', 'доля', 'замок больших пальцев от твоего щипка'],
  ['thumb_share_opp', 'доля', 'то же у соперника'],
  ...['x', 'y', 'z'].map((k) => [`pad_me_${k}_N`, 'Н', `подушка толкает твой локоть, мир ${k} (y вверх)`]),
  ...['x', 'y', 'z'].map((k) => [`pad_opp_${k}_N`, 'Н', `подушка толкает локоть соперника, ${k}`]),
  ...['me', 'opp'].flatMap((who) => [
    [`${who}_humerus_torsion_Nm`, 'Н·м', `${who === 'me' ? 'твоя' : 'его'} плечевая кость в 11,5 см над локтем: кручение (равно нагрузке внутренней ротации)`],
    [`${who}_humerus_bending_Nm`, 'Н·м', 'там же: изгибающий момент'],
    [`${who}_humerus_axial_N`, 'Н', 'там же: осевая сила (+ растяжение к локтю)'],
    [`${who}_humerus_shear_N`, 'Н', 'там же: поперечная сила'],
  ]),
  ...['me', 'opp'].flatMap((who) =>
    TRUNK_COORDS.flatMap((q) => {
      const what = { turn: 'скрутка (+ грудь влево, к его валику)', bend: 'наклон вбок (+ влево)', lean: 'наклон вперёд (+ вперёд)' }[q];
      return [
        [`${who}_trunk_${q}_arm_Nm`, 'Н·м', `${who === 'me' ? 'твой' : 'его'} корпус на таз, ${what}: от кисти и подушки (+ тянет в + сторону); только для сведения, в вердикт не входит`],
        [`${who}_trunk_${q}_weight_Nm`, 'Н·м', 'там же: от веса верха тела'],
        [`${who}_trunk_${q}_Nm`, 'Н·м', 'там же: всего, что держат мышцы корпуса, ноги и рука на рукояти'],
      ];
    }),
  ),
  ...['me', 'opp'].flatMap((who) => [
    ...TRUNK_COORDS.map((q) => [`${who}_trunk_alone_${q}_share`, 'доля', `${who === 'me' ? 'твой' : 'его'} корпус на таз (${q}) как доля силы одного корпуса (TRUNK_ALONE, без ног и рукояти)`]),
    [`${who}_trunk_alone_limit_N`, 'Н', 'масштаб нагрузки, на котором сдался бы один корпус (подушка как выбрана без поворотов корпуса); сравнить с limit_' + who + '_N'],
    [`${who}_trunk_alone_limit_kg`, 'кг', 'то же как сила между кистями'],
    [`${who}_trunk_alone_link`, '', 'какой поворот корпуса сдался бы первым'],
  ]),
  ...['me', 'opp'].flatMap((who) => [
    [`${who}_peg_back_N`, 'Н', `${who === 'me' ? 'твоя' : 'его'} свободная рука на рукоятке: тянет к себе (− толкает от себя); выбрано, чтобы самое нагруженное из поворотов корпуса и суставов свободной руки было как можно легче; направление зависит от того, как рука держит штырь`],
    [`${who}_peg_left_N`, 'Н', 'там же: тянет влево (− толкает вправо)'],
    [`${who}_peg_down_N`, 'Н', 'там же: давит вниз (− тянет вверх)'],
    [`${who}_peg_share`, 'доля', 'самое нагруженное звено корпуса с рукояткой (повороты корпуса к TRUNK_ALONE, суставы свободной руки к максимумам) при силе схватки'],
    [`${who}_peg_first`, '', 'какое это звено'],
    ...TRUNK_COORDS.map((q) => [`${who}_peg_trunk_${q}_Nm`, 'Н·м', `корпус на таз (${q}) с рукояткой: trunk_${q}_Nm плюс то, что даёт рукоятка через свободную руку`]),
    [`${who}_peg_limit_N`, 'Н', 'масштаб нагрузки, на котором сдался бы корпус вместе со свободной рукой на рукоятке; сравнить с limit_' + who + '_N и trunk_alone_limit_N'],
    [`${who}_peg_limit_kg`, 'кг', 'то же как сила между кистями'],
    [`${who}_peg_limit_link`, '', 'что сдалось бы первым: поворот корпуса или сустав свободной руки'],
    ...FREE_JOINTS.map((k) => [`${who}_peg_arm_${k}_deg`, '°', `поза свободной руки на рукоятке: ${k} (как у рабочей руки)`]),
    [`${who}_peg_gap_mm`, 'мм', 'насколько кулак не дотянулся до своего места на штыре'],
    [`${who}_peg_tilt_deg`, '°', 'ось кулака к оси штыря'],
    [`${who}_peg_sink_mm`, 'мм', 'насколько свободная рука ещё входит в столешницу или валик (решатель держит её снаружи)'],
  ]),
  ...ids.map((id) => [`me_load_${id}`, 'Н·м, Н или Н для хвата', `нагрузка на твоё звено ${id} в момент срыва`]),
  ...ids.map((id) => [`me_share_${id}`, 'доля', `то же как доля твоего максимума`]),
  ...ids.map((id) => [`opp_load_${id}`, 'Н·м, Н или Н для хвата', `нагрузка на звено ${id} соперника`]),
  ...ids.map((id) => [`opp_share_${id}`, 'доля', `доля максимума соперника`]),
];
const rows = [];
// What is at its limit first in the muscle model: muscles at 100%, then the links on action maxima.
const atLimit = (side) =>
  side
    ? [...Object.entries(side.activations).filter(([, a]) => a > 0.99).map(([id]) => id), ...side.links.filter((l) => l.share > 0.99).map((l) => l.id)].join(' ')
    : '';
const row = (settings, meta) => {
  const [lo, res, hi] = [0.4, 0.5, 0.6].map((split) => solver.solve({ ...settings, split }));
  const mm = solver.muscles(res, settings);
  const link = (list, id, key) => {
    const d = list.find((x) => x.action.id === id);
    return d ? r(d[key], 5) : 0;
  };
  const bo = (pose) => {
    const b = solver.me.rig.bodyOffset(pose); // the grid keeps the rig's own lengths for both
    return [b.bx, b.by, b.bz].map((v) => r(v * 100, 2));
  };
  rows.push([
    rows.length + 1,
    settings.me,
    settings.opp,
    meta.profile,
    meta.caps,
    settings.grip.depth,
    settings.grip.height,
    r(res.rotation, 2),
    meta.rotationSet,
    settings.grip.straps ? 1 : 0,
    res.winner,
    r(res.margin, 5),
    r(lo.margin, 5),
    r(hi.margin, 5),
    r(res.newtons, 2),
    r(res.contactN, 2),
    r(res.kg, 3),
    r(res.sMe, 2),
    r(res.sOpp, 2),
    res.me[0].action.id,
    res.opp[0].action.id,
    mm.margin == null ? '' : r(mm.margin, 5),
    mm.me ? r(mm.me.limit, 2) : '',
    mm.opp ? r(mm.opp.limit, 2) : '',
    atLimit(mm.me),
    atLimit(mm.opp),
    r(res.mismatch * 10, 4),
    r(res.facing, 5),
    r(res.rotation, 2),
    ...POSE.map((k) => r(res.poses.me[k] ?? 0, 2)),
    ...bo(res.poses.meRad),
    ...POSE.map((k) => r(res.poses.opp[k] ?? 0, 2)),
    ...bo(res.poses.oppRad),
    ...res.wrench.F.toArray().map((v) => r(v, 5)),
    ...res.wrench.M.toArray().map((v) => r(v, 6)),
    r(res.zones.palm, 2),
    r(res.zones.me, 2),
    r(res.zones.opp, 2),
    r(res.zones.strap, 2),
    r(res.zones.thumbs, 2),
    r(res.zones.thumbShare.me, 4),
    r(res.zones.thumbShare.opp, 4),
    ...res.pads.me.toArray().map((v) => r(v, 2)),
    ...res.pads.opp.toArray().map((v) => r(v, 2)),
    ...['me', 'opp'].flatMap((who) => {
      const h = res.humerus[who];
      return [r(h.torsion, 2), r(h.bending, 2), r(h.axial, 1), r(h.shear, 1)];
    }),
    ...['me', 'opp'].flatMap((who) => TRUNK_COORDS.flatMap((q) => ['arm', 'weight', 'total'].map((k) => r(res.trunk[who][k][q], 2)))),
    ...['me', 'opp'].flatMap((who) => {
      const t = res.trunk[who];
      return [...TRUNK_COORDS.map((q) => r(t.alone[q], 4)), r(t.aloneLimit.newtons, 2), r(t.aloneLimit.kg, 2), t.aloneLimit.link ?? ''];
    }),
    ...['me', 'opp'].flatMap((who) => {
      const p = res.trunk[who].peg;
      const first = Object.entries(p.shares).reduce((a, b) => (b[1] > a[1] ? b : a))[0];
      return [
        r(p.hand.back, 1),
        r(p.hand.left, 1),
        r(p.hand.down, 1),
        r(p.share, 4),
        first,
        ...TRUNK_COORDS.map((q) => r(p.loads[q], 2)),
        r(p.limit.newtons, 2),
        r(p.limit.kg, 2),
        p.limit.link ?? '',
        ...FREE_JOINTS.map((k) => r(p.pose[k] * DEG, 1)),
        r(p.gap * 100, 2),
        r(p.tilt * DEG, 1),
        r(p.sink * 100, 2),
      ];
    }),
    ...ids.map((id) => link(res.me, id, 'torque')),
    ...ids.map((id) => link(res.me, id, 'share')),
    ...ids.map((id) => link(res.opp, id, 'torque')),
    ...ids.map((id) => link(res.opp, id, 'share')),
  ]);
};
const PROFILES = ['same', 'toproller', 'hooker', 'stronger'];
const t0 = Date.now();
for (const me of M.TECHNIQUES.map((t) => t.id)) {
  for (const opp of M.TECHNIQUES.map((t) => t.id)) {
    for (const profile of PROFILES) {
      for (const [capsName, caps] of Object.entries(CAPS)) {
        const base = { me, opp, capsMe: caps, capsOpp: M.profileCaps(profile, caps) };
        const meta = { profile, caps: capsName, rotationSet: 'natural' };
        const natural = M.naturalRotation(me, opp);
        // Depth × height at the natural rotation, and one strapped grip.
        for (const depth of [0, 0.25, 0.5, 0.75, 1]) {
          for (const height of [-2, -1, 0, 1, 2]) row({ ...base, grip: { depth, height, rotation: natural, straps: false } }, meta);
        }
        for (const height of [-2, -1, 0, 1, 2]) row({ ...base, grip: { depth: 0.5, height, rotation: natural, straps: true } }, meta);
        // The lock's rotation, set, at a middle grip.
        for (const rotation of [-40, -30, -20, -10, 0, 10, 20, 30, 40]) {
          row({ ...base, grip: { depth: 0.5, height: 0, rotation, straps: false } }, { ...meta, rotationSet: 'set' });
        }
      }
    }
  }
}
table('matches', matchCols, rows);
console.log(`  (${((Date.now() - t0) / 1000).toFixed(1)} s)`);

// ── needs: what it takes to win ────────────────────────────────────────────
const needRows = [];
for (const me of M.TECHNIQUES.map((t) => t.id)) {
  for (const opp of M.TECHNIQUES.map((t) => t.id)) {
    for (const profile of PROFILES) {
      for (const [capsName, caps] of Object.entries(CAPS)) {
        const settings = { me, opp, grip: { ...M.DEFAULT_GRIP, rotation: M.naturalRotation(me, opp) }, capsMe: caps, capsOpp: M.profileCaps(profile, caps) };
        const before = solver.solve(settings);
        if (before.margin >= 0.031) continue;
        const { list, result } = solver.needs(settings);
        for (const n of list) {
          const g = T.gainInTest(n.action.id, n.from, n.to);
          needRows.push([me, opp, profile, capsName, r(before.margin, 4), r(result.margin, 4), n.action.id, n.action.name, r(n.from, 3), r(n.to, 3), r(n.to / n.from - 1, 4), r(g.amount, 2), g.unit, r(g.lever ?? '', 4)]);
        }
      }
    }
  }
}
table(
  'needs',
  [
    ['me', '', 'твоя техника'],
    ['opp', '', 'техника соперника'],
    ['profile', '', 'сила соперника'],
    ['caps_me', '', 'твои максимумы'],
    ['margin_before', 'доля', 'перевес сейчас'],
    ['margin_after', 'доля', 'перевес с прибавкой (цель +3%)'],
    ['action', '', 'какое звено поднять'],
    ['name', '', 'название'],
    ['max_from', 'unit', 'максимум сейчас'],
    ['max_to', 'unit', 'нужный максимум'],
    ['gain', 'доля', 'на сколько поднять'],
    ['gain_test', 'см. test_unit', 'прибавка в тесте (кг на тросе/динамометре/безмене или Н·м)'],
    ['test_unit', '', 'единица прибавки'],
    ['lever_m', 'м', 'плечо рычага теста'],
  ],
  needRows,
);

// ── the muscle layer (a draft): moment arms by pose, calibrated strengths ───
const MM = await import(src('data/muscleModel.js'));
const armRig = new Rig({ probe: true });
const DEGR = Math.PI / 180;
const POSES = {
  neutral: {},
  elbow_minus60: { elbow: -60 * DEGR },
  elbow_minus30: { elbow: -30 * DEGR },
  elbow_plus30: { elbow: 30 * DEGR },
  elbow_plus45: { elbow: 45 * DEGR },
  pron_minus80: { pron: -80 * DEGR },
  pron_minus40: { pron: -40 * DEGR },
  pron_plus40: { pron: 40 * DEGR },
  pron_plus80: { pron: 80 * DEGR },
  flex_minus60: { flex: -60 * DEGR },
  flex_minus30: { flex: -30 * DEGR },
  flex_plus30: { flex: 30 * DEGR },
  flex_plus60: { flex: 60 * DEGR },
  dev_minus30: { dev: -30 * DEGR },
  dev_plus25: { dev: 25 * DEGR },
};
const armRows = [];
for (const [poseName, pose] of Object.entries(POSES)) {
  const arms = MM.momentArms(armRig, pose);
  for (const id of Object.keys(arms)) for (const q of MM.MUSCLE_COORDS) armRows.push([poseName, id, q, r(arms[id][q] * 100, 3)]);
}
table(
  'moment_arms',
  [
    ['pose', '', 'поза: neutral (локоть 106° сгибания, предплечье нейтрально) или один угол изменён (elbow −60…+45, pron ±40/80, flex ±30/60, dev −30/+25)'],
    ['muscle', '', 'мышца'],
    ['coordinate', '', 'сустав: pron, flex, dev, elbow'],
    ['arm_cm', 'см', 'плечо рычага из линии действия мышцы, −∂l/∂q: + тянет координату вверх; линии огибают локоть, лучевую кость и запястье'],
  ],
  armRows,
);
const cal = MM.calibrate(armRig, TYPICAL);
table(
  'muscle_strengths',
  [
    ['muscle', '', 'мышца'],
    ['group', '', 'движение, по которому калибруется'],
    ['prior_N', 'Н', 'исходная сила (порядок величин моделей верхней конечности)'],
    ['calibrated_N', 'Н', 'сила после подгонки под типичные максимумы'],
  ],
  Object.entries(MM.STRENGTH).map(([id, sx]) => [id, sx.group, sx.f0, r(cal.strengths[id], 1)]),
);
table(
  'muscle_fit',
  [
    ['action', '', 'движение'],
    ['muscles_Nm', 'Н·м', 'тест в нейтральной позе: свой сустав на пределе, остальные удержаны'],
    ['entered_Nm', 'Н·м', 'типичный максимум движения'],
    ['ratio', 'доля', 'muscles / entered'],
  ],
  Object.entries(cal.fit).map(([a, f]) => [a, r(f.got, 2), f.want, r(f.got / f.want, 4)]),
);

// The wrist's strength in every direction of flexion × deviation, the muscles
// against the box of the separate maxima: what a dynamometer at an angle checks.
const envRows = [];
const ENV_POSES = { neutral: {}, hook: { flex: 28 * DEGR, dev: -4 * DEGR, pron: -30 * DEGR }, top: { flex: 5 * DEGR, dev: 14 * DEGR, pron: 5 * DEGR } };
for (const [poseName, pose] of Object.entries(ENV_POSES)) {
  const arms = MM.momentArms(armRig, pose);
  for (let deg = 0; deg < 360; deg += 15) {
    const c = Math.cos(deg * DEGR);
    const sn = Math.sin(deg * DEGR);
    const muscles = MM.combinedMax(arms, cal.strengths, { flex: c, dev: sn });
    const F = c >= 0 ? TYPICAL.wristFlex : TYPICAL.wristExt;
    const R = sn >= 0 ? TYPICAL.radialDev : TYPICAL.ulnarDev;
    const box = Math.min(Math.abs(c) > 1e-9 ? F / Math.abs(c) : Infinity, Math.abs(sn) > 1e-9 ? R / Math.abs(sn) : Infinity);
    envRows.push([poseName, deg, r(c, 4), r(sn, 4), r(muscles, 3), r(box, 3), r(muscles / box, 4)]);
  }
}
table(
  'wrist_envelope',
  [
    ['pose', '', 'поза кисти: neutral; hook (сгибание 28°, локтевая 4°, супинация 30°); top (сгибание 5°, лучевая 14°, пронация 5°)'],
    ['direction_deg', '°', 'направление момента: 0 сгибание, 90 подъём на лучевую, 180 разгибание, 270 к мизинцу'],
    ['flex_part', '', 'доля сгибания в направлении (cos)'],
    ['dev_part', '', 'доля лучевого отведения (sin)'],
    ['muscles_Nm', 'Н·м', 'модель мышц: наибольший момент в этом направлении, предплечье и локоть удержаны'],
    ['box_Nm', 'Н·м', 'модель движений: независимые типичные максимумы сгибания/разгибания и отведения («коробка»)'],
    ['ratio', 'доля', 'muscles / box: меньше 1 — общие мышцы не дают сложить максимумы'],
  ],
  envRows,
);

// ── arm lengths: mine changed, the opponent's the rig's own ──────────────────
const sizeRows = [];
for (const [a, b] of [['hook', 'hook'], ['hook', 'top'], ['top', 'top'], ['side', 'side']]) {
  for (const [key, values] of [['upper', [27, 30, 33]], ['forearm', [24, 26.2, 29]], ['hand', [18.5, 19.9, 21.5]]]) {
    for (const v of values) {
      const res = solver.solve({ me: a, opp: b, grip: { ...M.DEFAULT_GRIP, rotation: M.naturalRotation(a, b) }, capsMe: TYPICAL, capsOpp: TYPICAL, sizeMe: { [key]: v } });
      sizeRows.push([a, b, key, v, BASE_SIZE[key], r(res.margin, 5), r(res.kg, 3), r(res.elbows * 10, 2), res.me[0].action.id, res.opp[0].action.id]);
    }
  }
}
table(
  'sizes',
  [
    ['me', '', 'твоя техника'],
    ['opp', '', 'техника соперника'],
    ['length', '', 'какая длина изменена у тебя: upper плечо, forearm предплечье, hand кисть'],
    ['value_cm', 'см', 'твоя длина'],
    ['base_cm', 'см', 'длина модели (у соперника)'],
    ['margin', 'доля', 'перевес при одинаковых максимумах'],
    ['contact_kg', 'кг', 'сила в замке в момент срыва'],
    ['elbows_cm', 'см', 'расстояние между локтями: растёт с суммой длин предплечья и кисти'],
    ['first_me', '', 'первое звено у тебя'],
    ['first_opp', '', 'первое звено у соперника'],
  ],
  sizeRows,
);

// ── bouts in time (data/bout.js) ────────────────────────────────────────────
const BT = await import(src('data/bout.js'));
const boutRows = [];
const traceRows = [];
const TRACED = [
  ['hook', 'hook', 'same', 'me'],
  ['hook', 'top', 'same', 'even'],
  ['side', 'top', 'same', 'even'],
  ['hook', 'top', 'toproller', 'even'],
];
for (const me of M.TECHNIQUES.map((t) => t.id)) {
  for (const opp of M.TECHNIQUES.map((t) => t.id)) {
    for (const profile of PROFILES) {
      const capsOpp = M.profileCaps(profile, TYPICAL);
      const res = solver.solve({ me, opp, grip: { ...M.DEFAULT_GRIP, rotation: M.naturalRotation(me, opp) }, capsMe: TYPICAL, capsOpp });
      const path = solver.boutPath(res);
      for (const start of Object.keys(BT.STARTS)) {
        const bout = BT.simulateBout(path, { capsMe: TYPICAL, capsOpp: { ...TYPICAL, ...capsOpp }, start: BT.STARTS[start] });
        const y = BT.yieldAt(path, bout.end.x);
        const at = (t) => r(BT.traceAt(bout.trace, t).x, 4);
        const kgMax = Math.max(...bout.trace.map((e) => e.kg));
        boutRows.push([
          me,
          opp,
          profile,
          start,
          r(res.margin, 5),
          bout.slip ? `slip_${bout.loser}` : bout.winner ? bout.winner : bout.stall ? 'stall' : 'time',
          bout.time === null ? '' : r(bout.time, 2),
          bout.breakTime === null ? '' : r(bout.breakTime, 2),
          bout.stall ? r(bout.stall.since, 2) : '',
          r(bout.end.x, 4),
          y ? y.side : '',
          y ? y.link.action.id : '',
          y ? r(y.amount, 1) : 0,
          y ? y.unit : '',
          at(0.25),
          at(0.5),
          at(1),
          at(3),
          r(kgMax, 2),
          r(bout.trace[bout.trace.length - 1].kg, 2),
          r(bout.trace[bout.trace.length - 1].fresh.me, 4),
          r(bout.trace[bout.trace.length - 1].fresh.opp, 4),
          path.forward.link.action.id,
          path.backward.link.action.id,
        ]);
        if (TRACED.some(([a, b, p, s]) => a === me && b === opp && p === profile && s === start)) {
          for (const e of bout.trace) {
            const y2 = BT.yieldAt(path, e.x);
            traceRows.push([
              `${me}/${opp}/${profile}/${start}`,
              r(e.t, 2),
              r(e.x, 5),
              r(e.rate, 4),
              y2 && !y2.pin ? r((y2.side === 'opp' ? 1 : -1) * y2.amount, 2) : '',
              y2 && y2.pin ? r(y2.amount, 2) : '',
              r(e.kg, 3),
              r(e.drive.me, 4),
              r(e.drive.opp, 4),
              r(e.fresh.me, 4),
              r(e.fresh.opp, 4),
              e.first.me.id,
              e.first.opp.id,
            ]);
          }
        }
      }
    }
  }
}
table(
  'bouts',
  [
    ['me', '', 'твоя техника'],
    ['opp', '', 'техника соперника'],
    ['profile', '', 'сила соперника (как в matches)'],
    ['start', '', 'старт: even ровно, me ты быстрее, opp он быстрее (реакция на 30 мс раньше, набор силы круче)'],
    ['margin', 'доля', 'перевес в замке (статика)'],
    ['outcome', '', 'me — ты прижал, opp — тебя, slip_me / slip_opp — у тебя / у него раскрылся хват (по правилам ремни и заново), stall — замок встал (оба на пределе, усталость одинаковая), time — без исхода за 30 с'],
    ['time_s', 'с', 'пин: кисть проигравшего на валике (срыв + дожим), или когда раскрылся хват'],
    ['break_s', 'с', 'когда звено проигравшего сдало: это модель считает; дожим после него — кинематика, 0,4 с'],
    ['stall_since_s', 'с', 'с какого момента замок стоит'],
    ['end_x', '−2..2', 'где замок в конце: ±1 — срыв, ±2 — пин (+ его, − твой)'],
    ['yield_side', '', 'кто уступил: me или opp'],
    ['yield_link', '', 'чьё звено уступает на этом пути'],
    ['yield_amount', '° / см / %', 'насколько уступило: градусы сустава, см смещения плеча или доля раскрытия хвата'],
    ['yield_unit', '', 'единица yield_amount'],
    ...[0.25, 0.5, 1, 3].map((t) => [`x_at_${String(t).replace('.', '_')}s`, '−2..2', `где замок через ${t} с после «Марш!»`]),
    ['kg_max', 'кг', 'наибольшая сила в замке за схватку'],
    ['kg_end', 'кг', 'сила в замке в конце'],
    ['fresh_me_end', 'доля', 'твоё самое уставшее звено: доля свежего максимума в конце'],
    ['fresh_opp_end', 'доля', 'то же у соперника'],
    ['path_opp_gives', '', 'на пути к его срыву уступает это его звено'],
    ['path_me_gives', '', 'на пути к твоему — твоё'],
  ],
  boutRows,
);
table(
  'bout_trace',
  [
    ['bout', '', 'схватка: техники/сила соперника/старт'],
    ['t_s', 'с', 'время после «Марш!»'],
    ['x', '−2..2', 'где замок: до ±1 срыв (+ его, − твой), от 1 до 2 дожим до валика'],
    ['rate', '1/с', 'скорость замка по этой линии'],
    ['yield_deg', '° / см / %', 'на срыве — в единицах уступающего звена: + у него, − у тебя'],
    ['pin_cm', 'см', 'на дожиме — на сколько кисть проигравшего выше верха его валика'],
    ['kg', 'кг', 'сила, с которой кисти давят друг на друга'],
    ['drive_me', '0..1', 'твоя активация: тонус стойки, потом набор силы'],
    ['drive_opp', '0..1', 'активация соперника'],
    ['fresh_me', 'доля', 'твоё самое уставшее звено: доля свежего максимума'],
    ['fresh_opp', 'доля', 'то же у соперника'],
    ['first_me', '', 'твоё звено, которое держит предел'],
    ['first_opp', '', 'звено соперника'],
  ],
  traceRows,
);

// ── exercises through the rep ──────────────────────────────────────────────
const probe = new Rig({ probe: true });
const exRows = [];
const KG = 10;
const coordIds = ACTIONS.filter((a) => a.id !== 'grip').map((a) => a.id);
for (const ex of EXERCISES) {
  for (const v of ex.variants) {
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const { deg, rad } = poseAt(ex, u);
      const demands = jointDemands(probe, rad, v.resist, KG * G, TYPICAL);
      const Q = resistanceLoads(probe, rad, v.resist);
      const pulls = Object.fromEntries(COORDS.map((q) => [q, Q[q] * 0.1 * KG * G]));
      const pad = padLinks(pulls, elbowMotion(probe, rad), TYPICAL);
      const by = (id, key) => r(demands.find((d) => d.action.id === id)?.[key] ?? 0, 5);
      exRows.push([
        ex.id,
        v.id,
        v.resist.kind,
        r(u, 3),
        ex.phases[phaseAt(ex, u)].name,
        r(effort(u), 3),
        ...['pron', 'flex', 'dev', 'elbow', 'ir'].map((k) => r(deg[k], 2)),
        ...pad.R.toArray().map((x) => r(x, 2)),
        ...coordIds.map((id) => by(id, 'torque')),
        ...coordIds.map((id) => by(id, 'share')),
      ]);
    }
  }
}
table(
  'exercises',
  [
    ['exercise', '', 'упражнение'],
    ['variant', '', 'вариант сопротивления'],
    ['resist', '', 'cable (трос) или opponent (тяга соперника)'],
    ['u', '0..1', 'фаза повтора'],
    ['phase', '', 'название фазы'],
    ['effort', '0..1', 'сколько спортсмен вкладывает в этой фазе'],
    ...['pron', 'flex', 'dev', 'elbow', 'ir'].map((k) => [`pose_${k}`, '°', `угол ${k}`]),
    ...['x', 'y', 'z'].map((k) => [`pad_${k}_N`, 'Н', `подушка толкает локоть (мир ${k}) при ${KG} кг`]),
    ...coordIds.map((id) => [`load_${id}`, 'Н·м или Н', `нагрузка на звено ${id} при ${KG} кг сопротивления`]),
    ...coordIds.map((id) => [`share_${id}`, 'доля', `доля типичного максимума ${id} при ${KG} кг`]),
  ],
  exRows,
);

// ── meta and the column dictionary ─────────────────────────────────────────
let commit = '';
try {
  commit = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim();
} catch {
  commit = 'unknown';
}
table(
  'meta',
  [
    ['key', '', ''],
    ['value', '', ''],
  ],
  [
    ['model', 'ArmLab'],
    ['commit', commit],
    ['exported', new Date().toISOString()],
    ['units', 'длины в см (в коде дм), силы в Н, моменты в Н·м, углы в °; мир: y вверх, ты стоишь со стороны −z лицом к +z'],
    ['matches', 'все строки — выход модели при данных входах; это не измерения'],
    ['shoulder', `плечо в покое: ${SHOULDER.toArray().map((x) => r(x * 10, 1)).join(', ')} см`],
  ],
);
table(
  'columns',
  [
    ['table', '', 'таблица'],
    ['column', '', 'столбец'],
    ['unit', '', 'единица'],
    ['meaning', '', 'что значит'],
  ],
  [...columns],
);
console.log(`\nВыгружено в ${out}`);
