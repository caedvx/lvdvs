"""Draws the LVDVS piece set: stacked bars, the slope of the A, flat cuts, the north star.

Needs shapely. Usage: python tools/build-pieces.py site/looks"""
import sys, os
from shapely.geometry import Polygon, Point, box
from shapely.ops import unary_union
from shapely import affinity
P = Polygon
G = 3.2  # gap between parts

def ell(cx, cy, rx, ry): return affinity.scale(Point(cx, cy).buffer(1, 48), rx, ry)
def bar(y, h, half, slant=0): return P([(50 - half, y + h), (50 - half + slant, y), (50 + half - slant, y), (50 + half, y + h)])
def star(cx, cy, r, w, cr, cw):
    v = P([(cx, cy - r), (cx + w, cy), (cx, cy + r), (cx - w, cy)])
    h = P([(cx - cr, cy), (cx, cy - cw), (cx + cr, cy), (cx, cy + cw)])
    return v.union(h)
def foot(half): return [bar(82, 9, half), bar(82 - G - 6, 6, half - 6, 1.5)]
FY = 82 - G - 6 - G  # where bodies stand

def pawn():
    return [ell(50, 34, 12, 12), bar(49, 5.5, 14.5), P([(43, 49 + 5.5 + G), (57, 57.7), (65, FY), (35, FY)])] + foot(25)
def rook():
    top = [P([(24, 14), (35, 14), (35, 26), (24, 26)]), box(41, 14, 59, 26), box(65, 14, 76, 26)]
    crown = unary_union(top + [box(24, 22, 76, 32)])
    body = P([(31, 32 + G), (69, 32 + G), (71, FY), (29, FY)])
    slots = unary_union([box(40.5, 42, 43.7, FY), box(56.3, 42, 59.5, FY)])
    return [crown, body.difference(slots)] + foot(29)
def bishop():
    m = ell(50, 41, 17.5, 26).intersection(box(0, 0, 100, 57))
    m = m.union(P([(50, 8), (64.5, 32), (35.5, 32)]))
    cut = P([(52, 40), (55.6, 40), (72, 14), (68.4, 14)])
    return [m.difference(cut), bar(57 + G, 5, 19), P([(39, 65.2 + G - .5), (61, 65.2 + G - .5), (64, FY + .6), (36, FY + .6)])] + foot(27)
def queen():
    rays = unary_union([P([(50, 13), (58, 50), (42, 50)]), P([(29, 17), (52, 52), (37, 52)]), P([(71, 17), (63, 52), (48, 52)]), P([(12, 27), (44, 54), (32, 56)]), P([(88, 27), (68, 56), (56, 54)])])
    bowl = P([(31, 48), (69, 48), (65.5, 56), (34.5, 56)])
    return [unary_union([rays, bowl]).intersection(box(0, 0, 100, 56)), bar(56 + G, 4.8, 17), P([(36, 67), (64, 67), (67, FY + .6), (33, FY + .6)])] + foot(29)
def king():
    shoulders = P([(24, 38), (43, 38), (50, 47), (57, 38), (76, 38), (66, 56), (34, 56)])
    return [star(50, 23.5, 18.5, 4.6, 12.5, 4.2), shoulders, bar(56 + G, 4.8, 17), P([(36, 67), (64, 67), (67, FY + .6), (33, FY + .6)])] + foot(29)
def knight():
    head = P([(44, 13), (52, 20), (60, 23), (69, 33), (76, 60), (74, FY), (34, FY), (36, 62), (52, 50), (51, 46), (41, 50), (33, 57), (25, 54), (21, 47), (33, 30), (40, 23)])
    eye = P([(41, 34), (49, 31), (47, 35.5)])
    mane = unary_union([P([(57.5, 17), (60.7, 17), (90, 70), (86, 70)])])
    crest = P([(58, 14), (66, 17), (77, 30), (84, 52), (85, FY), (79, FY), (79.4, 60), (72, 32), (62, 20.5)])
    slits = unary_union([P([(60, 30), (90, 22), (90, 25.2), (60, 33.2)]), P([(60, 46), (95, 38), (95, 41.2), (60, 49.2)])])
    return [head.difference(eye), crest.difference(slits)] + foot(29)
SET = {'P': pawn, 'R': rook, 'N': knight, 'B': bishop, 'Q': queen, 'K': king}

def d(g):
    out = ''
    for p in (g.geoms if hasattr(g, 'geoms') else [g]):
        if p.geom_type != 'Polygon' or p.area < .05: continue
        for r in [p.exterior, *p.interiors]:
            pts = list(r.simplify(0.03).coords)[:-1]
            out += 'M' + 'L'.join(f'{x:.2f},{y:.2f}' for x, y in pts) + 'Z'
    return out

THEMES = {
  'caedvx': {'w': ('#f2f2f0', '#c4c4c4', None, 0), 'b': ('#1b1b1e', '#0c0c0e', '#b9b9b6', 1.7)},
  'imperial': {'w': ('#f4c65f', '#d29d3e', '#5a3c12', 1.5), 'b': ('#3a3733', '#24221f', '#cda75c', 1.5)},
}
def svg(kind, c):
    lit, shade, line, w = c
    shape = unary_union(SET[kind]())
    out = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">'
    if line: out += f'<path d="{d(shape)}" fill="{line}" stroke="{line}" stroke-width="{w * 2}" stroke-linejoin="round"/>'
    out += f'<path fill-rule="evenodd" d="{d(shape)}" fill="{lit}"/>'
    out += f'<path fill-rule="evenodd" d="{d(shape.intersection(box(50 if kind != "N" else 58, 0, 100, 100)))}" fill="{shade}"/>'
    return out + '</svg>'
if __name__ == '__main__':
    for t, cs in THEMES.items():
        os.makedirs(f'{sys.argv[1]}/{t}', exist_ok=True)
        for c, col in cs.items():
            for k in SET: open(f'{sys.argv[1]}/{t}/{c}{k}.svg', 'w').write(svg(k, col))
