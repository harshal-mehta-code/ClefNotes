"""Generate src/omr/templates.ts from openly licensed (SIL OFL / GPL-with-font-exception) music fonts.

Every template is one glyph, rasterised onto a 12x12 grid of its own ink box, with the size of that
box in staff spaces and the position of the font's origin inside it. The origin matters: it is where
a clef names its line and where a flat names its pitch, and neither is the middle of the ink.

  python templates.py OUT.ts DIR_OF_VEXFLOW_FONT_PACKAGES LILYPOND_OTF_DIR
"""
import sys, os, json, glob
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from PIL import Image, ImageDraw, ImageChops

OUT, FONTS, LILY = sys.argv[1:4]
N = 12
# class: (SMuFL code points, Emmentaler glyph names)
C = {
 'black': (['E0A4'], ['noteheads.s2']), 'half': (['E0A3'], ['noteheads.s1']), 'whole': (['E0A2'], ['noteheads.s0']),
 'breve': (['E0A0'], ['noteheads.sM1']), 'xhead': (['E0A9'], ['noteheads.s2cross']),
 'clefG': (['E050', 'E07A'], ['clefs.G', 'clefs.G_change']), 'clefG8b': (['E052'], []), 'clefG8a': (['E053'], []),
 'clefF': (['E062', 'E07C'], ['clefs.F', 'clefs.F_change']), 'clefF8b': (['E064'], []), 'clefC': (['E05C', 'E07B'], ['clefs.C', 'clefs.C_change']),
 'clefP': (['E069'], ['clefs.percussion']),
 'restBar': (['E4E3'], ['rests.0']), 'restBreve': (['E4E2'], ['rests.M1']), 'rest4': (['E4E5'], ['rests.2']), 'rest8': (['E4E6'], ['rests.3']),
 'rest16': (['E4E7'], ['rests.4']), 'rest32': (['E4E8'], ['rests.5']), 'rest64': (['E4E9'], ['rests.6']),
 'flag8u': (['E240'], ['flags.u3']), 'flag8d': (['E241'], ['flags.d3']), 'flag16u': (['E242'], ['flags.u4']), 'flag16d': (['E243'], ['flags.d4']),
 'flag32u': (['E244'], ['flags.u5']), 'flag32d': (['E245'], ['flags.d5']), 'flag64u': (['E246'], ['flags.u6']), 'flag64d': (['E247'], ['flags.d6']),
 'flat': (['E260'], ['accidentals.flat']), 'natural': (['E261'], ['accidentals.natural']), 'sharp': (['E262'], ['accidentals.sharp']),
 'dsharp': (['E263'], ['accidentals.doublesharp']), 'dflat': (['E264'], ['accidentals.flatflat']),
 'dot': (['E1E7'], ['dots.dot']),
 'timeC': (['E08A'], ['timesig.C44']), 'timeCut': (['E08B'], ['timesig.C22']),
 'fermata': (['E4C0'], ['scripts.ufermata']), 'fermataB': (['E4C1'], ['scripts.dfermata']), 'accent': (['E4A0'], ['scripts.sforzato']),
 'marcato': (['E4AC'], ['scripts.umarcato']), 'tenuto': (['E4A4'], ['scripts.tenuto']), 'trill': (['E566'], ['scripts.trill']),
 'mordent': (['E56C'], ['scripts.mordent']), 'turn': (['E567'], ['scripts.turn']), 'segno': (['E047'], ['scripts.segno']), 'coda': (['E048'], ['scripts.coda']),
 'dynP': (['E520'], ['p']), 'dynM': (['E521'], ['m']), 'dynF': (['E522'], ['f']), 'dynS': (['E524'], ['s']), 'dynZ': (['E525'], ['z']),
 'bowU': (['E612'], ['scripts.upbow']), 'bowD': (['E610'], ['scripts.downbow']), 'comma': (['E4CE'], ['scripts.rcomma']), 'ped': (['E650'], ['pedal.Ped']),
}
for d, nm in enumerate('zero one two three four five six seven eight nine'.split()):
    C[f'd{d}'] = ([f'E08{d}'], [nm])
    C[f't{d}'] = ([f'E88{d}'], [])

def flatten(rec):
    polys, cur, p = [], [], (0, 0)
    for op, a in rec:
        if op == 'moveTo':
            if len(cur) > 2: polys.append(cur)
            cur = [a[0]]; p = a[0]
        elif op == 'lineTo': cur.append(a[0]); p = a[0]
        elif op == 'curveTo':
            p0, (p1, p2, p3) = p, a
            for i in range(1, 13):
                t = i / 12; u = 1 - t
                cur.append(tuple(u**3*p0[k] + 3*u*u*t*p1[k] + 3*u*t*t*p2[k] + t**3*p3[k] for k in (0, 1)))
            p = p3
        elif op == 'qCurveTo':
            pts = list(a)
            if pts[-1] is None:  # closed contour with no on-curve point
                p = tuple((pts[-2][k] + pts[0][k]) / 2 for k in (0, 1)); pts[-1] = p; cur = [p]
            for i in range(len(pts) - 1):
                c = pts[i]; e = pts[i+1] if i == len(pts) - 2 else tuple((pts[i][k] + pts[i+1][k]) / 2 for k in (0, 1))
                p0 = p
                for j in range(1, 9):
                    t = j / 8; u = 1 - t
                    cur.append(tuple(u*u*p0[k] + 2*u*t*c[k] + t*t*e[k] for k in (0, 1)))
                p = e
        elif op in ('closePath', 'endPath'):
            if len(cur) > 2: polys.append(cur)
            cur = []
    if len(cur) > 2: polys.append(cur)
    return polys

def template(polys, unit):
    xs = [q[0] for c in polys for q in c]; ys = [q[1] for c in polys for q in c]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    w, h = x1 - x0, y1 - y0
    S = 16; im = Image.new('L', (N*S, N*S), 0); acc = None
    # Winding fill via signed accumulation, so overlapping contours do not cancel.
    import numpy as np
    wind = np.zeros((N*S, N*S), int)
    for c in polys:
        area = sum(c[i-1][0]*c[i][1] - c[i][0]*c[i-1][1] for i in range(len(c)))
        t = Image.new('1', (N*S, N*S), 0)
        ImageDraw.Draw(t).polygon([((x-x0)/w*N*S, (y1-y)/h*N*S) for x, y in c], fill=1)
        wind += np.array(t, int) * (1 if area > 0 else -1)
    g = (wind != 0).reshape(N, S, N, S).mean(axis=(1, 3))
    grid = ''.join('0123456789abcdef'[min(15, int(v*15.99))] for v in g.flatten())
    return [round(w/unit, 2), round(h/unit, 2), round(-x0/w, 3), round(y1/h, 3), grid]

def glyph(font, name):
    gs = font.getGlyphSet(); pen = DecomposingRecordingPen(gs); gs[name].draw(pen); return flatten(pen.value)

out = {}
for path in sorted(glob.glob(f'{FONTS}/**/*.otf', recursive=True)):
    if 'nepomuk' in path or 'gootville' in path: continue
    f = TTFont(path); cmap = f.getBestCmap(); em = f['head'].unitsPerEm
    for cls, (cps, _) in C.items():
        for cp in cps:
            g = cmap.get(int(cp, 16))
            if g:
                p = glyph(f, g)
                if p: out.setdefault(cls, []).append(template(p, em / 4))
for size in (20, 13):
    f = TTFont(f'{LILY}/emmentaler-{size}.otf'); order = set(f.getGlyphOrder()); em = f['head'].unitsPerEm
    for cls, (_, names) in C.items():
        if size != 20 and cls not in ('black', 'half', 'whole', 'flat', 'sharp', 'natural', 'rest4'): continue
        for g in names:
            if g in order: out.setdefault(cls, []).append(template(glyph(f, g), em / 4))
# Tuplet numbers are often set in an ordinary italic text face.
for pat, em_sp in (('C059-BdIta', 2.2), ('NimbusRoman-Italic', 2.2), ('NimbusRoman-BoldItalic', 2.2)):
    for path in glob.glob(f'/usr/share/fonts/opentype/urw-base35/{pat}.otf'):
        f = TTFont(path); cmap = f.getBestCmap()
        for d in range(2, 10): out.setdefault(f't{d}', []).append(template(glyph(f, cmap[48+d]), f['head'].unitsPerEm / em_sp))
missing = [c for c in C if c not in out]; print('missing', missing)
with open(OUT, 'w') as fo:
    fo.write('// Generated by scripts/omr/templates.py from the open music fonts Bravura, Leipzig, Leland, Petaluma, Gonville, Sebastian, MuseJazz, Finale Maestro/Broadway/Ash/Jazz and Emmentaler (SIL OFL). Do not edit.\n')
    fo.write('// [width, height, originX, originY (fractions of the box, y down), 12x12 ink coverage in hex]\n')
    fo.write('export type Template = [number, number, number, number, string];\n')
    fo.write('export const TEMPLATES: Record<string, Template[]> = {\n')
    for k, v in out.items(): fo.write(f"  {k}: {json.dumps(v)},\n")
    fo.write('};\n')
print(sum(len(v) for v in out.values()), os.path.getsize(OUT))
