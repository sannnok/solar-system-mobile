"""
ArmLab data as one Excel workbook, built from the CSV export.

    npm run export:armlab                       # CSV in export/armlab/
    python3 scripts/armlab-xlsx.py export/armlab ArmLab-data.xlsx

Needs openpyxl. The model's outputs are values (the JS model computed them);
the few things a spreadsheet can recompute are formulas: the typical maxima in
kilograms of each test, the gain to win, and two checks on the match grid.
"""

import csv
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

FONT = "Arial"
BASE = Font(name=FONT, size=10)
BOLD = Font(name=FONT, size=10, bold=True)
HEAD = Font(name=FONT, size=10, bold=True, color="FFFFFF")
INPUT = Font(name=FONT, size=10, color="0000FF")
TITLE = Font(name=FONT, size=14, bold=True)
HEAD_FILL = PatternFill("solid", fgColor="1F2A37")
WRAP = Alignment(wrap_text=True, vertical="top")


def read(folder, name):
    with open(Path(folder) / f"{name}.csv", encoding="utf-8-sig", newline="") as f:
        rows = list(csv.reader(f))
    return rows[0], rows[1:]


def number(v):
    if v == "":
        return None
    try:
        f = float(v)
    except ValueError:
        return v
    return int(f) if f.is_integer() and "." not in v and "e" not in v.lower() else f


def sheet(wb, title, header, rows, widths=None, inputs=(), formats=None, freeze="A2"):
    ws = wb.create_sheet(title)
    ws.append(header)
    for row in rows:
        ws.append([number(v) for v in row])
    for cell in ws[1]:
        cell.font = HEAD
        cell.fill = HEAD_FILL
        cell.alignment = Alignment(wrap_text=True, vertical="center")
    for r in ws.iter_rows(min_row=2):
        for cell in r:
            cell.font = BASE
    for name in inputs:
        col = header.index(name) + 1
        for r in range(2, ws.max_row + 1):
            ws.cell(r, col).font = INPUT
    for name, fmt in (formats or {}).items():
        if name in header:
            col = header.index(name) + 1
            for r in range(2, ws.max_row + 1):
                ws.cell(r, col).number_format = fmt
    for i, h in enumerate(header, 1):
        width = (widths or {}).get(h)
        if width is None:
            longest = max([len(str(h))] + [len(str(row[i - 1])) for row in rows[:200] if i - 1 < len(row)])
            width = min(max(8, longest + 2), 40)
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.freeze_panes = freeze
    ws.auto_filter.ref = ws.dimensions
    return ws


def main(folder, target):
    wb = Workbook()
    about = wb.active
    about.title = "Описание"

    meta_h, meta = read(folder, "meta")
    meta = dict(meta)
    lines = [
        ("ArmLab — данные модели", TITLE),
        (f"Коммит {meta.get('commit')}, выгружено {meta.get('exported')}", BASE),
        ("", BASE),
        ("Всё здесь — выход модели при заданных входах, а не измерения. Этим удобно сравнивать модель с видео и динамометрией.", BOLD),
        (meta.get("units", ""), BASE),
        ("", BASE),
        ("Цвета: синий — входные константы модели; чёрный — выход модели и формулы этой книги.", BASE),
        ("Формулы пересчитываются в книге: максимум в кг теста («Максимумы»), прибавка до победы («Чего не хватает»), проверки в «Схватках».", BASE),
        ("Всё остальное пересчитывает только модель: npm run export:armlab, затем python3 scripts/armlab-xlsx.py.", BASE),
        ("", BASE),
        ("Листы", BOLD),
        ("Параметры — каждая константа: значение, единица, смысл, статус (правило WAF / литература / оценка / параметр решателя), файл.", BASE),
        ("Максимумы — 21 движение: типичный максимум, тест из зала, плечо рычага, тот же максимум в кг теста.", BASE),
        ("Мышцы×движения — какие мышцы несут каждое движение (вес 0..1). Мышцы — 35 мышц модели.", BASE),
        ("Техники — позы, направления усилия и кручение крюка, верха, бокового и пресса.", BASE),
        ("Геометрия хвата — таблицы: где встречаются кисти, центр давления, доля силы пальцев, ширина контакта.", BASE),
        ("Схватки — около 5000 сценариев: техники × сила соперника × уровень × глубина × высота × ремни × поворот замка.", BASE),
        ("    margin — при равной доле намерений в направлении нагрузки (гипотеза); margin_split40/60 — при 40/60, это вилка исхода.", BASE),
        ("    Позы обоих, оспариваемая сила, зоны хвата, подушки под локтями, нагрузка и доля максимума по каждому звену у обоих, итог.", BASE),
        ("Чего не хватает — какие звенья и на сколько поднять, чтобы выиграть (+3%), в кг теста.", BASE),
        ("Размеры — как меняется схватка, если у тебя длиннее плечо, предплечье или кисть при тех же максимумах.", BASE),
        ("Упражнения — каждое упражнение по фазам повтора при 10 кг: позы, нагрузки на звенья, подушка.", BASE),
        ("Плечи рычага, Силы мышц, Подгонка мышц — слой мышц (черновик): плечо рычага каждой линии действия по позам (линии огибают локоть, лучевую кость и запястье), силы после подгонки и насколько тесты дают максимумы движений.", BASE),
        ("Огибающая кисти — наибольший момент кисти в каждом направлении сгибания × отведения: мышцы против «коробки» независимых максимумов. Это проверяется динамометром под углом.", BASE),
        ("    В «Схватках» столбцы muscle_* — тот же замок по модели мышц.", BASE),
        ("Схватки во времени — каждая пара техник × сила соперника × старт: кто сломал и когда, или где замок встал. Ряды схваток — несколько схваток по шагам 0,02 с: положение замка, сила, активация, усталость — для сверки с видео.", BASE),
        ("Столбцы — словарь всех столбцов с единицами.", BASE),
        ("", BASE),
        ("Как устроена модель и литература — armwrestling/BIOMECHANICS.md в репозитории.", BASE),
    ]
    for text, font in lines:
        about.append([text])
        about.cell(about.max_row, 1).font = font
    about.column_dimensions["A"].width = 130

    # Parameters: the values are the model's inputs.
    h, rows = read(folder, "parameters")
    sheet(wb, "Параметры", h, rows, widths={"meaning": 50, "source": 40}, inputs=("value",))

    # Maxima, with the test-kilogram column as a formula.
    h, rows = read(folder, "actions")
    ws = sheet(wb, "Максимумы", h, rows, widths={"test_how": 55, "name": 30, "failure": 32}, inputs=("typical", "lever_m"), formats={"lever_m": "0.000", "typical_test_kg": "0.0"})
    col = {name: get_column_letter(i + 1) for i, name in enumerate(h)}
    for r in range(2, ws.max_row + 1):
        a, t, g, lv = (f"{col[k]}{r}" for k in ("action", "test", "typical", "lever_m"))
        ws[f"{col['typical_test_kg']}{r}"] = f'=IF({t}="lever",{g}/(9.81*{lv}),IF({a}="grip",{g},IF({t}="direct",{g}/9.81,"")))'
        ws[f"{col['typical_test_kg']}{r}"].font = BASE
    ws[f"{col['typical_test_kg']}1"].comment = Comment("Формула: рычаг — максимум / (9,81 × плечо); корпус — Н / 9,81; хват — кг как есть.", "ArmLab")

    # Muscles × actions as a matrix.
    _, am = read(folder, "action_muscles")
    mh, muscles = read(folder, "muscles")
    actions = [r[0] for r in rows]
    weights = {(a, m): float(w) for a, m, w in am}
    names = {r[0]: r[1] for r in muscles}
    matrix = [[m[0], names[m[0]]] + [str(weights[(a, m[0])]) if (a, m[0]) in weights else "" for a in actions] for m in muscles]
    sheet(wb, "Мышцы×движения", ["muscle", "name"] + actions, matrix, widths={"name": 34}, freeze="C2")
    sheet(wb, "Мышцы", mh, muscles, widths={"role": 80, "name": 34, "latin": 34})

    for name, title in (("techniques", "Техники"), ("grip_tables", "Геометрия хвата")):
        h, rows = read(folder, name)
        sheet(wb, title, h, rows, widths={"meaning": 50})

    # The match grid, with two checks recomputed by the sheet.
    h, rows = read(folder, "matches")
    pct = {c: "0.0%" for c in h if c.startswith("margin") or c == "muscle_margin"}
    pct.update({c: "0%" for c in h if "_share_" in c or c.startswith("thumb_share")})
    ws = sheet(wb, "Схватки", h + ["margin_check", "contact_kg_check"], [row + ["", ""] for row in rows], formats=pct, freeze="D2")
    col = {name: get_column_letter(i + 1) for i, name in enumerate(h)}
    mc, kc = get_column_letter(len(h) + 1), get_column_letter(len(h) + 2)
    for r in range(2, ws.max_row + 1):
        ws[f"{mc}{r}"] = f"={col['limit_me_N']}{r}/{col['limit_opp_N']}{r}-1"
        ws[f"{kc}{r}"] = f"={col['contact_N']}{r}/9.81"
        ws[f"{mc}{r}"].number_format = "0.0%"
        ws[f"{kc}{r}"].number_format = "0.00"
        ws[f"{mc}{r}"].font = ws[f"{kc}{r}"].font = BASE
    ws[f"{mc}1"].comment = Comment("Проверка: предел у тебя / предел у соперника − 1 = margin.", "ArmLab")
    ws[f"{kc}1"].comment = Comment("Проверка: сила контакта в кг = Н / 9,81.", "ArmLab")

    # Needs: the gain and the test's kilograms are formulas over the row and the maxima sheet.
    h, rows = read(folder, "needs")
    h2 = h + ["test"]
    ws = sheet(wb, "Чего не хватает", h2, [row + [""] for row in rows], widths={"name": 28}, formats={"margin_before": "0.0%", "margin_after": "0.0%", "gain": "0.0%", "gain_test": "0.0"})
    col = {name: get_column_letter(i + 1) for i, name in enumerate(h2)}
    for r in range(2, ws.max_row + 1):
        a, f, t, lv, test = (f"{col[k]}{r}" for k in ("action", "max_from", "max_to", "lever_m", "test"))
        ws[test] = f"=INDEX('Максимумы'!$H:$H,MATCH({a},'Максимумы'!$A:$A,0))"
        ws[f"{col['gain']}{r}"] = f"={t}/{f}-1"
        ws[f"{col['gain_test']}{r}"] = f'=IF({test}="lever",({t}-{f})/(9.81*{lv}),IF({a}="grip",{t}-{f},IF({test}="direct",({t}-{f})/9.81,{t}-{f})))'
        for k in ("test", "gain", "gain_test"):
            ws[f"{col[k]}{r}"].font = BASE
    ws[f"{col['gain_test']}1"].comment = Comment("Формула: рычаг — Δмаксимум / (9,81 × плечо) кг; корпус — ΔН / 9,81 кг; хват — Δкг; плечо — ΔН·м.", "ArmLab")

    h, rows = read(folder, "sizes")
    sheet(wb, "Размеры", h, rows, formats={"margin": "0.0%"})
    for name, title in (("moment_arms", "Плечи рычага"), ("muscle_strengths", "Силы мышц"), ("muscle_fit", "Подгонка мышц"), ("wrist_envelope", "Огибающая кисти")):
        h, rows = read(folder, name)
        sheet(wb, title, h, rows, formats={"ratio": "0%"})
    h, rows = read(folder, "bouts")
    sheet(wb, "Схватки во времени", h, rows, formats={"margin": "0.0%"}, freeze="E2")
    h, rows = read(folder, "bout_trace")
    sheet(wb, "Ряды схваток", h, rows, freeze="C2")
    h, rows = read(folder, "exercises")
    shares = {c: "0%" for c in h if c.startswith("share_")}
    sheet(wb, "Упражнения", h, rows, formats=shares, freeze="E2")
    h, rows = read(folder, "columns")
    sheet(wb, "Столбцы", h, rows, widths={"meaning": 80, "unit": 18})

    wb.save(target)
    print(f"{target}: {len(wb.sheetnames)} листов")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "export/armlab", sys.argv[2] if len(sys.argv) > 2 else "export/ArmLab-data.xlsx")
