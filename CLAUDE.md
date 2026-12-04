# Notes for Claude: ArmLab

ArmLab is a Telegram Mini App on armwrestling biomechanics. It lives in `armwrestling/`;
the rest of the repository is a separate solar-system app, so leave it alone. The
UI text is in Russian, and so is the conversation with the user.

## Run, check, deploy

- `npm start` serves http://localhost:5173/armwrestling/; `?debug` exposes `window.armlab`.
- `npm run check:armlab` is the physics lint: exercises by virtual work plus the
  match invariants. It must pass before every commit.
- `npm run build:armlab` builds `dist/`, which holds only `armwrestling/` and `vendor/three`.
- `npm run export:armlab [-- dir]` writes the model's data as CSV (default
  `export/armlab/`, gitignored); `python3 scripts/armlab-xlsx.py <dir> <xlsx>`
  turns it into one workbook. `armwrestling/BIOMECHANICS.md` explains the model
  and lists the literature; keep both in step with the model.
- Work branch: `ccr-15aa77c8-v3nco9`. It has no PR yet; open one only when asked.
- Render static site `armlab` (`srv-dc4solp7lnhs739nnik0`): https://armlab.onrender.com/armwrestling/.
  Autodeploy does not fire, because Render's GitHub app has no access to this repo.
  Deploy by hand with `POST https://api.render.com/v1/services/<id>/deploys`. The
  API key is a network secret that the proxy injects, so it never goes in a file
  or the chat. After a deploy, wait until `armwrestling/version.json?t=<now>`
  shows the new commit, then test with Playwright.
- Versions (`scripts/build-armlab.mjs`, `src/version.js`): the build puts
  `src/` and `styles/` under `v/<commit>/` (RENDER_GIT_COMMIT, else git, else the
  time), points index.html there, and writes `<meta name="armlab-version">` and
  `version.json`. Cloudflare caches everything for a while (even HTML, despite
  `no-cache`), so a page never mixes builds this way. The app polls
  `version.json?t=` (15 s after start, then every 60 s and on becoming visible);
  on a new build the header badge turns into "↻ Новая версия", which reloads
  with `?v=<version>`. A page whose module fails to load (a stale page pointing
  at a removed build) reloads fresh once (`armlabStale` in index.html; main.js
  clears the session mark). In development there is no meta and no polling;
  `?debug` exposes `armlab.checkVersion()`.

## How it is built

- No build step: ES modules, an import map, and three.js r180 vendored in `vendor/three`.
- `render/rig.js` is authored mirrored. Its parent group has `scale.x = -1`, which
  makes it a right arm. Muscles and overlays are computed in world space.
  - Chain: root → `body` (the shoulder centre; carried by the trunk) → `torso`
    (turns with the trunk and leans about the hips, for looks and 'T' muscle
    points) and `upper` (shoulder: `sflex` raises the elbow, `hadd` carries it
    medially, then `ir`).
  - The trunk turns about the hips (`HIP`): `turn` (chest to his left, about
    the vertical), `bend` (to his left), `lean` (forward), radians, absent = 0;
    with all three absent the rig is bit-identical to before. `bx/by/bz` and
    the shoulder angles are in the chest's frame, so a turn carries them.
  - The elbow is pinned on its pad: without `bx/by/bz` (metres) in the pose,
    the body goes wherever keeps the elbow there. Statics needs them spelled
    out (`withBody`), so a shoulder turn with the body held moves the elbow.
  - `setSize({ upper, forearm, hand })` (cm, `BASE_SIZE` 30 / 26.2 / 19.9) moves the
    elbow, wrist and pronation axis and scales the hand; bones and skin stretch in
    `upperShape`/`foreShape`/`distalShape`; 'H', 'U', 'S', 'R' muscle points stretch
    along y. Use `rig.withBody`/`rig.bodyOffset` (they know the upper arm's length).
  - `solve({ sizeMe, sizeOpp })`: the elbows sit PAD_DISTANCE × the mean of
    (forearm + hand) / base apart, so a scaled pair locks at the same angles.
    The opponent's lengths: entered for "Мой соперник", mine for "Как ты" and
    "+30%", the rig's own otherwise. Stored as `armlab.size`.
- `data/mechanics.js` uses virtual work: `Q = F·∂P/∂q` by finite differences. The
  hand's angular velocity comes from spoke velocities, which is safe under the mirror.
  - Coordinates: `JOINTS` (arm) + `sflex, hadd` + `bx, by, bz` (the trunk holding
    the shoulder; in metres, so their generalised force is in newtons).
  - `padLinks`: the pad force R at the elbow (R_y ≥ 0, friction pyramid, μ = 0.5)
    is chosen by an LP (`data/lp.js`) to minimise the max share of the shoulder
    and trunk links, then their sum. The arm joints don't move the elbow, so the
    pad doesn't change them. Used by the match and the exercise weak panel.
  - `trunkLoads`: what the trunk holds about the hips on `turn/bend/lean`
    (N·m): the arm's part (hand wrench + pad R) and the upper body's weight
    (`UPPER_BODY`: 80 kg × 0.628, at `TRUNK_COM`, Winter 2009). A report:
    `solve()` returns it as `trunk` (skipped with `trunk: false` in sweeps,
    needs and the verdict range); not in the verdict or the pad LP. The lint
    checks it against moments about the hips.
  - `TRUNK_ALONE` (Pan et al. 2025, seated, pelvis and shoulders held): the
    trunk's muscles alone. `trunkAlone` gives the load scale at which they
    would give out (`trunk.*.aloneLimit`). Not a link: without the peg hand
    the twist would decide most side and press bouts (see below).
- `data/peg.js`, the free hand on its peg (`trunk.*.peg`, a report):
  - The arm is the rig unmirrored (a left arm), hung from `OTHER_SHOULDER`
    (torso frame, 29 cm across) at the working arm's size; its fist closes on
    the peg like `HANDLE` (peg axis through the fist, thumb up) at `PEG_HOLD`
    (stage.js: 4.5 cm under the peg's top). `FreeArm.hold` is LM in `lsq.js`
    (moved out of match.js): fist on the point, axis along the peg, pulled to
    `REST` with `STIFF` (the wrist stiffest), `FREE_LIMITS`, and kept clear of
    the tabletop and both touch pads (`pegSites(offset)`: the table centred
    between the elbows; the arm two capsules; it does not lean on them).
  - It starts from `START` (elbow by the near corner, forearm forward, wrist
    straight); from `REST` it stalled in bent-wrist poses. The lint checks no
    random start does better. The shoulder ranges are anatomical (ir ±90,
    hadd −120..45): narrower ones bent the wrist 70°.
  - Statics: P (the peg's push on the hand) is chosen like the pad's R by an
    LP (`pegLinks`: min max share of the trunk turns, TRUNK_ALONE, and the
    free joints at the athlete's own maxima); `pegLimit` is the contested
    load at which the trunk with the peg gives out. `chestMotion` carries P
    to the turns. The lint checks the loads against r × P.
  - main.js draws both free arms (torso hidden; in the lock the solved pose,
    in breaks and bouts a probe follows the shoulder warm-started); overlays
    draw the hand's push on the peg from the fist.
- `data/lp.js`: pivots below 1e−9 are skipped and a right-hand side a rounding
  error below zero is zero. With 1e−12 the tableau blew up and returned an
  infeasible point (117 of 4992 export rows of the muscle model were wrong).
- `data/match.js`. The opponent is the same rig turned 180° about the vertical,
  not mirrored.
  - The grip is a lock: the hands meet web to web (thumb crotch on thumb
    crotch), palms face, and all 10 joints of both arms are solved by
    Levenberg–Marquardt within anatomical limits. The force goes through the
    centre of pressure between the palms (`bear`), not through the webs.
  - Grip settings: depth, height (cm), the lock's rotation (mean forearm rotation;
    `null` = halfway between the techniques) and straps.
  - The contested wrench is `W = (E_opp − E_me)/2`. Each athlete's links are
    joint torques plus the finger link (separation, slide-out and peel, against
    a dynamometer grip × a hold factor by contact depth).
  - `sweep()` drives the slider curves; `breakdown()` makes the break keyframes.
  - `zones` splits the grip load: palm, each one's fingers (or the strap), and
    the thumb lock. The thumb lock loads its muscles but is not a limiting link.
- `render/grasp.js` closes the fingers of both hands on each other (grasp
  closure on capsules and spheres) and fits both thumbs together. It is
  expensive (~10–40 ms): main.js runs it on settled grips, catches it up during
  slider drags, and precomputes it per break keyframe.
- Muscle points can sit on phalanges: frame `'Dd.p'` (digit d, phalanx p; 4 is
  the thumb, whose phalanx 0 is its metacarpal).
- `strength.js` holds the action maxima. Grip is an action in kg, not N·m. The
  trunk actions (`body*`, group 'body') are newtons and rough estimates.
- Techniques: hook, top, side, press (shoulder up over the hand and behind it).
- `data/tests.js` turns gym weights into maxima: lever tests (kg × reps by Epley
  × g × lever; the default lever for the app's exercises is the largest torque
  their cable puts on the joint per newton over the rep, otherwise forearm or
  hand length), direct readings (dynamometer kg; luggage scale kg → N for the
  trunk), N·m for the shoulder swing. `maxima.js` is the sheet, for me and for
  the opponent ("Мой соперник" profile). Stored keys: `armlab.capacities`,
  `armlab.opp.capacities`, `armlab.entries`.
- `#humerus` in match.js: the internal wrench of each humerus 11.5 cm above the
  elbow (hand wrench + pad force, distal side): torsion (= the ir load,
  checked), bending, axial and shear force. A load, not a risk.
- `data/muscleModel.js` (a draft verdict on the links tab, yellow when it
  disagrees): each arm muscle pulls along its line of action (`line` in
  anatomy.js, not the visual `pts`), which wraps joints with cylinders
  (`['W', { at: 'elbow' | 'radius' | 'wrist', r, side, y }]`, `Rig.resolvePath`).
  - Wrap rule: angles round the axis from +side, cut along −side (bone); the
    path goes round +side from the near point's angle to the far one's and
    touches only when the gap beats both tangents. A wrap needs fixed points on
    both sides (no chained wraps).
  - Line points were fitted into specimen bands (Murray 1995/2000, Weir 2010,
    Haugstvedt 2001); the lint checks signs over the full ranges, smooth
    lengths, and the bands. The elbow's limit is 151° flexion.
  - Strengths: priors scaled by group until each action's test (its joint at
    the limit, the other muscle joints held still, the same LP as the match)
    gives the athlete's maximum; all 8 arm actions fit. `combinedMax` gives the
    strength in a combined direction.
  - `MatchSolver.muscles(result, settings)`; min/max with pad, trunk, grip,
    and the shoulder on action maxima. No force–length yet.
- `data/bout.js`, the bout in time (stage 1, "▶ Схватка" replaces the break):
  - `MatchSolver.boutPath(result)`: the lock line x from both breaks
    (`breakdown(result, count, loser)`), with `#statics` at every break
    keyframe (`perUnit`: signed loads per unit of W, pad shared as solve
    shares it); |x| ≤ 1 is the break, 1..2 the pin (`#pinFrames`: the grip
    driven to the middle of the winner's touch pad until the loser's
    `#handLow` reaches its top; `heights` per keyframe). The pin is
    kinematics (BOUT.pin = 0.4 s): with the pin's own statics nearly every
    bout stalls after the break, because the winner's body over the hands
    is not solved — stage 2.
  - Trunk step 4: in both, the winner drives with his arm and his trunk's
    turns (`DRIVEN`; every frame carries turn/bend/lean, zero at the lock, so
    bout.js mixes like keys). Each step (`#driveStep`, target = his last
    frame) costs DRIVE_COST / max(DRIVE_ROOM, 1 − share/top) per radian, the
    shares from `#statics` of the pose he is in (trunk turns with the peg,
    winner only: `trunk: 'me' | 'opp'`); a coordinate moving against its push
    (arm: its action's sign; trunk: against the arm's part of the hip
    moment, so the weight may help) costs as at the limit. His shoulder sits
    on his chest (`#chest`, TRUNK) and is held in the world except along his
    pull (in the pin, towards the pad): without that the closed chain pushed
    what the maxed arm could not do into the trunk (top/top bent 30°, the
    shoulder 17 cm sideways). The loser's shoulder stays held in the world
    (`TRUNK`, 1 per dm); a trunk that gives way is dragged (GOAL). Before
    step 4 the winner's trunk never turned and the shoulder IR did the drive
    (the user saw it).
  - Each link holds max × activation (tone 0.1, reaction, rise) × fatigue (Ma
    2009, k = 1/min on load/fresh max) × Hill force–velocity (arm and shoulder
    angles only; trunk and grip none). The lock's rate is where both limits
    meet (scan + bisection); no inertia. Ends: pin (break at |x| = 1, then
    the drawn pin to 2), a grip slip (rules: straps and restart), a stall after
    3 s still at full drive (with one k, equal all-out athletes fatigue in step,
    so a stall is final), or 30 s.
  - main.js: "Готовы…" while the path, the bout and the grasps at the reached
    keyframes are computed in chunks, then playback (sped up past 4 s) with
    live muscles, a timer and the lock's trace in `#m-range`. The "Старт" chip
    in the grip foot cycles even / me / opp (`state.match.start`).
- `MatchSolver.needs()` raises my maxima link by link until I hold the force
  the opponent breaks at (+3%); the links tab shows it in kg on those tests.

## Rules learned the hard way

- Sort every finding into one of three: a confirmed implementation error, a
  justified remark (maths or biomechanics), or a hypothesis only an experiment
  can settle. Never present the third as the first.
- Do not tune coefficients towards the answer practitioners expect. Report the
  disagreement and propose calibration instead.
- Every new physical claim gets an invariant in `scripts/check-armlab.mjs`.
- Phone layout: the sheet must leave both elbows in frame. Check with Playwright
  at 390×844.
- The sheet is a drawer (`drawer.js`): its handle pulls it down to a peek and
  the camera reframes after it settles (a timer, not transitionend: a drag can
  end exactly where the slide would). OrbitControls caps the distance at 26;
  the match aims 1.0 + 2.35 dm below the grip so both elbows clear the sheet
  in every state (check the elbow joints' screen y, not the labels).
- The table is world-space and built to the WAF drawing (`render/stage.js`; the
  user sent it): the elbow pad's top is y = 0.14, the tabletop y = −0.36, the
  floor ~ −10.6. Cable posts stand on the tabletop or, past its edge, on the floor.
  - Measurements in each athlete's frame: across from his LEFT side edge,
    forward from his edge. Table 90 × 66 × 102 cm; pegs Ø3 × 15 mid short edges.
  - Elbow pads 18 × 18 × 5, 2.5 cm from the edge, 40..58 cm across: centred
    4 cm to his right of the centre line, so diagonal (8 cm apart). The rules
    fix the pads, not the elbow on them: each elbow sits `ELBOW_RIGHT` = 2 cm
    right of the centre line on its pad's inner part, so `PAD_LATERAL` = 4 cm
    (the opponent's elbow to my left, +x: my right is −x in the mirrored
    world). Elbows further apart lean the forearms in and bend the wrists back
    ~1° a cm: at the pad centres hook/top +11%, cup 5° (vs +10%, 9°); 15 cm
    apart a hook loses its cup — the user once saw "a top-like hook".
    `tableLayout(padDistance, lateral)`; the centre line is at `cx = lateral/2`.
  - Touch pads 30 × 5 × 10 on each athlete's LEFT, slanted (`TOUCH_SLANT`
    28.7° from the line between the athletes): far end out towards the side
    edge and peg, near end in towards the elbow pad. Drawing: inner far corner
    14 cm and outer near corner 24 cm from the left edge; the inner side 17 cm
    left of the elbow pad level with its far side. He pins the opponent there,
    drawing the beaten hand across; the pin target is the pad's middle.
  - Pin (WAF 5.3.2): any part of the loser's hand from the natural wrist line
    to the fingertips touches or goes below the pad's top; only on the winner's
    side (5.2.8).

## What the model says, and what is open

- Hook beats top by about 10% at equal maxima, because the top's radial deviation
  limits it. Against a toproller profile, top wins by about 31%. These numbers
  moved a lot as the geometry improved (+6% → +45% → +12% → +10% with the
  shoulder free in the lock; +15% with the elbows centred on WAF's diagonal
  pads), so be careful with any change to `PROFILE`, `WEB`, `BEAR` or
  `ELBOW_RIGHT`.
- The pad halves the shoulder and trunk load on average, and its friction is
  almost always used to the limit, so μ matters and is unmeasured.
- Hook vs hook: of a 17 kg pull towards the opponent, the trunk holds 13 kg and
  pad friction 4 kg. With arms 3× typical on a typical trunk, the trunk is at ~91%.
- The press from a neutral lock loses to every technique (forearm rotation or
  wrist first): hook −36%, top −18%, side −21%; the triceps loads ~33% with the
  shoulder over the hand.
- Shoulder and trunk did not resolve the deep-grip disagreement: at typical
  maxima they are never the weak link.
- Height is worth about 8% per cm (it was reported as 15–30% while the code
  shifted each hand by the full height instead of half).
- The verdict rests on the contested direction W = split·E_opp − (1−split)·E_me
  with split 0.5. At 0.4/0.6 the verdict moves in three of six technique pairs
  (side/top −15…+8%, hook/side −16…+3%, press/top −25…−1%); hook/top is
  stable. The panel shows this range.
- The force in the verdict is the contact force s·|W.F|; `newtons` is the scale s.
- Arm lengths at equal maxima: a forearm 11% longer loses 7% in side vs side, a
  hand 8% larger loses 13% in hook vs hook, the upper arm's length barely
  matters (the elbow is on the pad); a pair 1.2× bigger holds 1/1.2 the force.
- The humerus: side vs side twists it hardest, at the full internal-rotation
  strength; in hook vs top the toproller's humerus bends more than it twists.
- Hook against hook is held by the palms; top against top by fingers and thumbs;
  the top roll loads the hooker's fingers about three times as hard.
- The grip slips only with strong arms on a grip on the fingers: for the lower
  hand once it is 3 cm lower, and for the hooker against a top roll.
- The muscle model agrees on the winner in 87% of the export (86% before the
  LP pivot fix), but not where the
  top is involved: hook vs top +10% by actions, −20% by muscles (shared FCR for
  cupping and lifting about −17 points, moment arms by pose −13). Cupping and
  lifting together reach 83% of the box of the two maxima. Robust to priors and
  grouping (0–6 points); the pose part lacks force–length. A hypothesis for a
  dynamometer at an angle, not a correction to the action model.
- Bouts (export `bouts`, 192): 59% end in a pin, 41% stall, mostly at the
  riser, then the cup, shoulder IR and forearm rotation; breaks take 0.3–4.4 s
  (median 0.4). With the trunk free in the break (before `TRUNK`) it was 64%:
  that rested on the shoulder swinging against the hand. TRUNK 1 → 53%, 3 →
  55%, 0.3 → 65% (and the swing is back, 12 cm); the body drive (step 4) →
  59% (23 outcomes changed, 17 stall → pin). The side pressure now goes
  with the body: the winner's shoulder follows the hand 7 cm (side), 17 cm
  (vs hook), 3–4 cm (vs top, press), trunk 8–28°; hooks and tops barely turn
  it (≤ 7°); shoulder IR in the break, median 21° (was 29°), in the pin ~55°.
- Two match photos from the user (angles by eye; a reference, not a
  calibration; `armwrestling/BIOMECHANICS.md` §14):
  - Side against a biceps defence: the attacker's shoulder and arm went about
    45° round the elbow towards the pad, trunk bent. The model's side vs hook:
    36–38° (18–19 cm, trunk bend 27–28° of the 30° limit). Agrees.
  - The defender stands nearly upright: true by construction (the loser's
    trunk never turns), so this is no evidence. His free shoulder is a little
    back (turn +): in the model 10° moves load onto shoulder IR (+5–9 points)
    and costs him 1–2%, since IR strength has no angle dependence.
  - A hook pinning with the body under the table: the model's hooker barely
    turns (3–5°, shoulder 3 cm sideways, no drop) and IR does the pin (+54°).
    A disagreement: no legs (the hips stay at standing height) and no pin
    statics.
- A confirmed bout artifact, old: where the margin along the path flips, the
  lock must turn back, and sometimes both limiting links shorten that way
  (the loser's, and one the winner moved yielding, e.g. supination); Hill
  weakens both, the limits never meet, and with no inertia the rate goes to
  maxRate with the force at 2–5 kg for a step: the lock cycles. 19 of 192
  bouts before step 4, 4 after. Proposed: the lock's inertia (stage 2) or
  turning back through a stall. The start race (30 ms of one athlete alone at
  maxRate) is the same family. A yielding athlete gains leverage along the break path, so the margin
  rises then falls: hook vs hook with a quicker start takes ~39° of the wrist
  and stands; hook vs top at equal maxima takes ~12° of the riser and stands;
  side vs side with a quicker start pins. Hypotheses for video.
- The trunk alone (literature maxima, no legs, no peg hand) would give out
  first, nearly always by twist: typical arms 0% of my hook/top, 21% side,
  63% press; trained 26–100%; the winner would change in 3–21% (typical) and
  8–54% (trained). With the peg hand it never does (0 of 4992, both
  athletes; least margin ×1.1, trained press, whose shoulders are typical),
  so it stays out of the verdict. That held with the earlier, wrong free-arm
  pose (elbow 4 cm inside the tabletop) too.
- The peg hand pushes away from himself in hook, top and side (66/67/58 N
  medians, never towards) — it props the upper body's forward lean — and to
  his right in the press (68 N, 99%). The press's towards/away (97% towards
  with the wrong pose, 51% now) and the side's right (100% → 79%) depend on
  the free arm's pose: hypotheses for video.
- Open, needs video: turning the lock into deep supination hurts the hook. At
  typical maxima, a deep grip helps the top rather than the hook, the reverse of
  what practitioners say. The finger hold shares (100/50/30%), the pinch (a
  quarter of the grip), the contact width, pad friction and the trunk maxima are
  estimates. In the verdict, legs and the peg hand are folded into one trunk
  link (`body*`); the peg hand's own report rests on an estimated free-arm pose.

## Next, as agreed with the user

1. The user tests the app on a phone inside Telegram.
2. Bot server, recommended in TypeScript with grammY:
   - `/start`, a Menu Button that opens the Mini App, and `initData` validated on
     the server;
   - athlete profiles;
   - a Telegram Stars payment for a program built around the weak link;
   - reminders.
   The bot token goes into the Render environment, never into chat.
3. Calibration from 3–5 videos of real matches, filmed from above and the side.
4. The trunk, continued: step 5, visuals (step 4, the break driven with the
   body, is done). Legs are still not modelled.
5. Small items: Render autodeploy access, and merging to the default branch.
