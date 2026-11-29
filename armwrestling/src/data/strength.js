/**
 * Joint actions and their maximum isometric torques.
 *
 * `typical` is an order of magnitude for an untrained adult man, from the
 * general strength literature — enough to show which link limits, not a norm.
 * Armwrestlers are far stronger, which is why the panel lets each user enter
 * their own. `sign` is the direction of the joint coordinate it drives (see
 * exercises.js): + pronation, flexion, radial deviation, elbow flexion,
 * internal rotation, shoulder flexion, horizontal adduction.
 *
 * The trunk is not a joint here but where it holds the shoulder: a force in
 * newtons along the body's axes (+x to the athlete's right, +y up, +z towards
 * the opponent). Its maxima are rough estimates for someone standing at the
 * table — upper-body weight for pressing down, a braced stance and the free
 * hand on the peg for the rest — not measurements. `group` sorts the fields
 * of the form.
 */

export const ACTIONS = [
  { id: 'elbowFlex', joint: 'elbow', sign: 1, name: 'Сгибание локтя', typical: 70 },
  { id: 'elbowExt', joint: 'elbow', sign: -1, name: 'Разгибание локтя', typical: 45 },
  { id: 'shoulderIR', joint: 'ir', sign: 1, name: 'Ротация плеча внутрь', typical: 50 },
  { id: 'shoulderER', joint: 'ir', sign: -1, name: 'Ротация плеча наружу', typical: 35 },
  { id: 'supination', joint: 'pron', sign: -1, name: 'Супинация', typical: 10 },
  { id: 'pronation', joint: 'pron', sign: 1, name: 'Пронация', typical: 9 },
  { id: 'wristFlex', joint: 'flex', sign: 1, name: 'Сгибание кисти (капинг)', typical: 12 },
  { id: 'wristExt', joint: 'flex', sign: -1, name: 'Разгибание кисти', typical: 8 },
  { id: 'radialDev', joint: 'dev', sign: 1, name: 'Подъём на лучевую', typical: 10 },
  { id: 'ulnarDev', joint: 'dev', sign: -1, name: 'Отведение к мизинцу', typical: 12 },
  // The shoulder's swing. With the elbow on the pad these move the shoulder, not the elbow.
  { id: 'shoulderFlex', joint: 'sflex', sign: 1, group: 'shoulder', name: 'Сгибание плеча', failure: 'плечо разгибается', typical: 55 },
  {
    id: 'shoulderExt',
    joint: 'sflex',
    sign: -1,
    group: 'shoulder',
    name: 'Разгибание плеча',
    failure: 'плечо сгибается, локоть уходит',
    typical: 70,
  },
  { id: 'shoulderAdd', joint: 'hadd', sign: 1, group: 'shoulder', name: 'Приведение плеча', failure: 'плечо уводит наружу', typical: 65 },
  { id: 'shoulderAbd', joint: 'hadd', sign: -1, group: 'shoulder', name: 'Отведение плеча', failure: 'плечо уводит внутрь', typical: 45 },
  // The trunk holding the shoulder: newtons, not newton-metres.
  { id: 'bodyBack', joint: 'bz', sign: -1, group: 'body', unit: 'Н', name: 'Корпус: на себя', failure: 'корпус утягивает вперёд', typical: 350 },
  { id: 'bodyFwd', joint: 'bz', sign: 1, group: 'body', unit: 'Н', name: 'Корпус: навал вперёд', failure: 'корпус отжимают назад', typical: 300 },
  { id: 'bodyDown', joint: 'by', sign: -1, group: 'body', unit: 'Н', name: 'Корпус: вес вниз', failure: 'плечо поднимают', typical: 450 },
  { id: 'bodyUp', joint: 'by', sign: 1, group: 'body', unit: 'Н', name: 'Корпус: вверх', failure: 'плечо продавливают вниз', typical: 900 },
  { id: 'bodyLeft', joint: 'bx', sign: -1, group: 'body', unit: 'Н', name: 'Корпус: влево', failure: 'корпус уводит вправо', typical: 250 },
  { id: 'bodyRight', joint: 'bx', sign: 1, group: 'body', unit: 'Н', name: 'Корпус: вправо', failure: 'корпус уводит влево', typical: 250 },
  // Not a joint torque: the fingers holding the other hand in a match. Entered as a
  // hand-dynamometer reading, the one number most athletes know.
  {
    id: 'grip',
    joint: 'grip',
    sign: 1,
    name: 'Хват пальцев',
    field: 'Хват, кистевой динамометр',
    unit: 'кг',
    failure: 'раскрывается хват',
    typical: 45,
  },
];

export const TYPICAL = Object.fromEntries(ACTIONS.map((a) => [a.id, a.typical]));

/**
 * Which muscles carry each action, and how much of it (0..1). Used where muscle
 * effort is derived from the mechanics rather than hand-set — the match.
 */
export const ACTION_MUSCLES = {
  elbowFlex: { biceps: 1, brachialis: 1, brachioradialis: 0.8, pronatorTeres: 0.3 },
  elbowExt: { triceps: 1 },
  shoulderIR: { pec: 1, subscapularis: 1, lat: 0.85, teresMajor: 0.85, delt: 0.7 },
  shoulderER: { infraspinatus: 1, deltMid: 0.4, deltPost: 0.5 },
  shoulderFlex: { delt: 1, coracobrachialis: 0.8, pec: 0.5, biceps: 0.3 },
  shoulderExt: { lat: 1, teresMajor: 0.9, deltPost: 0.8, triceps: 0.3, pec: 0.3 },
  shoulderAdd: { pec: 1, delt: 0.6, coracobrachialis: 0.6 },
  shoulderAbd: { deltPost: 1, infraspinatus: 0.7, deltMid: 0.6, rhomboids: 0.3, trapezius: 0.3 },
  // The trunk: the shoulder blade's muscles hold the shoulder to the chest, the trunk's hold the chest.
  bodyBack: { rhomboids: 1, trapezius: 0.9, lat: 0.6, obliques: 0.5, deltPost: 0.3 },
  bodyFwd: { serratus: 1, pec: 0.5, obliques: 0.5 },
  bodyDown: { trapezius: 0.8, lat: 0.7, serratus: 0.4, obliques: 0.6, pec: 0.3 },
  bodyUp: { trapezius: 0.6, serratus: 0.4 },
  bodyLeft: { obliques: 1, pec: 0.4, serratus: 0.4 },
  bodyRight: { obliques: 1, rhomboids: 0.5, trapezius: 0.4 },
  supination: { supinator: 1, biceps: 0.9, brachioradialis: 0.3 },
  pronation: { pronatorTeres: 1, pronatorQuadratus: 1, fcr: 0.3, brachioradialis: 0.3 },
  wristFlex: { fcu: 1, fcr: 1, fds: 0.8, fdp: 0.8, pronatorTeres: 0.2 },
  wristExt: { ecrl: 1, ecrb: 1, ecu: 1, ed: 0.6 },
  radialDev: { ecrl: 1, apl: 1, ecrb: 0.8, fcr: 0.8 },
  ulnarDev: { fcu: 1, ecu: 1 },
  grip: { fdp: 1, fds: 1, interossei: 0.85, lumbricals: 0.7, hypothenar: 0.7, adductorPollicis: 0.8, thenar: 0.7, fpl: 0.75, fcu: 0.25, fcr: 0.25 },
};
