"""Build the benchmark: MusicXML -> truth JSON + PDFs from three engravers."""
import sys, os, json, copy, random, subprocess, warnings, hashlib
from fractions import Fraction as F
from concurrent.futures import ThreadPoolExecutor, ProcessPoolExecutor
warnings.filterwarnings('ignore')
import music21 as m21
from music21 import corpus, stream, note, clef, converter, layout
from lxml import etree
HERE = os.path.dirname(os.path.abspath(__file__))
STEP = dict(C=0, D=2, E=4, F=5, G=7, A=9, B=11)

# name: (corpus path, first measure, last measure, transform)
DEV = {
 'chorale':      ('bach/bwv69.6.xml', 0, 24, None),
 'closed1':      ('bach/bwv66.6', 0, 20, 'closed'),
 'closed2':      ('bach/bwv360', 0, 24, 'barber'),
 'quartet_h':    ('haydn/opus74no1/movement3.mxl', 0, 40, None),
 'quartet_m':    ('mozart/k458/movement1.mxl', 0, 40, None),
 'sonata_m':     ('mozart/k545/movement1_exposition.mxl', 0, 28, None),
 'lied':         ('schubert/Lindenbaum.xml', 0, 30, None),
 'madrigal':     ('monteverdi/madrigal.3.1.mxl', 0, 30, None),
 'rag':          ('joplin/maple_leaf_rag.mxl', 0, 32, None),
 'lift':         ('johnson_j_r/lift_every_voice.mxl', 0, 40, None),
 'aloha':        ('liliuokalani/aloha_oe.mxl', 0, 40, None),
 'verdi':        ('verdi/laDonnaEMobile.mxl', 0, 40, None),
}
TEST = {
 'chorale2':     ('bach/bwv297.mxl', 0, 24, None),
 'closed3':      ('bach/bwv104.6.mxl', 0, 24, 'closed'),
 'closed4':      ('bach/bwv333.mxl', 0, 24, 'barber'),
 'quartet_b':    ('beethoven/opus18no3.mxl', 0, 36, None),
 'quartet_s':    ('schumann_robert/opus41no1/movement2.mxl', 0, 40, None),
 'handel':       ('handel/rinaldo/Lascia_chio_pianga.mxl', 0, 40, None),
 'polonaise':    ('schumann_clara/polonaise_op1n1.mxl', 0, 30, None),
 'madrigal2':    ('monteverdi/madrigal.5.8.mxl', 0, 30, None),
 'beach':        ('beach/prayer_of_a_tired_child.musicxml', 0, 30, None),
 'foster':       ('leadSheet/fosterBrownHair.mxl', 0, 40, None),
 'cpe':          ('cpebach/h186.mxl', 0, 30, None),
 'dichter':      ('schumann_robert/opus48no2.mxl', 0, 30, None),
}

def closed(sc, barber=False):
    ps = list(sc.parts)[:4]
    out = stream.Score()
    out.metadata = m21.metadata.Metadata(title='Close score')
    words = 'when I was a lit tle boy my mo ther sang to me and all the stars came out to play'.split()
    w = 0
    for hi, (a, b) in enumerate(((ps[0], ps[1]), (ps[2], ps[3]))):
        pt = stream.Part()
        pt.partName = ['Tenor Lead', 'Bari Bass'][hi] if barber else ['Soprano Alto', 'Tenor Bass'][hi]
        ma = list(a.getElementsByClass(stream.Measure)); mb = list(b.getElementsByClass(stream.Measure))
        for i, (x, y) in enumerate(zip(ma, mb)):
            m = stream.Measure(number=x.number)
            m.paddingLeft = x.paddingLeft
            if i == 0:
                m.insert(0, clef.Treble8vbClef() if (hi == 0 and barber) else clef.TrebleClef() if hi == 0 else clef.BassClef())
            for c in x.getElementsByClass(['KeySignature', 'TimeSignature']):
                m.insert(c.offset, copy.deepcopy(c))
            for vi, src in enumerate((x, y)):
                v = stream.Voice(id=str(vi + 1))
                for n in src.recurse().notesAndRests:
                    n2 = copy.deepcopy(n); n2.expressions = []; n2.articulations = []; n2.beams = m21.beam.Beams()
                    if isinstance(n2, note.Note):
                        n2.stemDirection = 'up' if vi == 0 else 'down'
                        if barber and hi == 0: n2.transpose(-12, inPlace=True)
                        n2.lyrics = []
                        if hi == 0 and vi == 0:
                            n2.addLyric(words[w % len(words)]); w += 1
                    v.insert(n.getOffsetInHierarchy(src), n2)
                try: v.makeBeams(inPlace=True, setStemDirections=False)
                except Exception: pass
                m.insert(0, v)
            if x.rightBarline: m.rightBarline = copy.deepcopy(x.rightBarline)
            pt.append(m)
        out.insert(0, pt)
    return out

def synth(seed):
    """Random music built to be awkward: tuplets, dots, ties, rests, key/time/clef changes, two voices."""
    r = random.Random(seed)
    sc = stream.Score(); sc.metadata = m21.metadata.Metadata(title=f'Study {seed}')
    nparts = r.choice([1, 2, 2, 3, 4])
    twov = r.random() < 0.5
    ts = r.choice(['4/4', '3/4', '2/4', '6/8', '9/8', '5/4', '2/2', '3/8', '12/8', '7/8'])
    key = r.randint(-6, 6); nm = 20
    changes = {}
    for i in range(nm):
        c = {}
        if i in (7, 14) and r.random() < .7: c['ts'] = r.choice(['4/4', '3/4', '6/8', '2/4', '5/8'])
        if i in (5, 11, 16) and r.random() < .6: c['key'] = r.randint(-5, 5)
        changes[i] = c
    def fill(length, comp, lo, hi, state):
        out = []; left = F(length)
        def pit():
            state[0] = min(hi, max(lo, state[0] + r.choice([-5, -4, -3, -2, -2, -1, -1, 0, 1, 1, 2, 2, 3, 4, 5])))
            return state[0]
        beat = F(3, 2) if comp else F(1)
        while left > 0:
            opts = []
            pos = F(length) - left
            onb = pos % beat == 0
            if comp:
                if onb and left >= F(3, 2):
                    opts = [[F(3, 2)], [F(1, 2)] * 3, [F(1), F(1, 2)], [F(1, 2), F(1)], [F(3, 4), F(1, 4), F(1, 2)], [F(1, 4)] * 2 + [F(1, 2)] * 2]
                    if left >= 3: opts += [[F(3)]]
                else: opts = [[min(left, F(1, 2))]]
            else:
                if left >= 1:
                    opts = [[F(1)], [F(1)], [F(1, 2)] * 2, [F(1, 2)] * 2, [F(3, 4), F(1, 4)], [F(1, 4)] * 4, [F(1, 2), F(1, 4), F(1, 4)], [F(1, 4), F(1, 2), F(1, 4)], [F(1, 3)] * 3, [F(2, 3), F(1, 3)], [F(1, 8)] * 2 + [F(1, 4)] + [F(1, 2)]]
                    if left >= 2: opts += [[F(2)], [F(3, 2), F(1, 2)], [F(1, 2), F(1), F(1, 2)], [F(5, 4), F(3, 4)] if False else [F(2)]]
                    if left >= 3 and pos % 1 == 0: opts += [[F(3)]]
                    if left >= 4 and pos == 0: opts += [[F(4)]]
                else: opts = [[left]]
            for d in r.choice(opts):
                p = r.random()
                if p < .13: el = note.Rest(quarterLength=d)
                elif p < .25 and state[1]: 
                    b = pit(); el = m21.chord.Chord(sorted({b, b + r.choice([2, 3, 4, 5, 7])}), quarterLength=d)
                else:
                    el = note.Note(pit(), quarterLength=d)
                out.append(el); left -= d
        return out
    ranges = [(62, 81), (57, 74), (50, 67), (40, 60)]
    for p in range(nparts):
        pt = stream.Part(); lo, hi = ranges[p * 4 // nparts] if nparts > 1 else (60, 81)
        bass = hi <= 67
        pt.partName = f'Part {p+1}'
        cur = ts; curk = key; st = [(lo + hi) // 2 + 4, not twov]; st2 = [(lo + hi) // 2 - 5, False]
        prev = None
        for i in range(nm):
            m = stream.Measure(number=i + 1)
            if i == 0:
                m.insert(0, clef.BassClef() if bass else clef.TrebleClef())
            if i == 0 or 'key' in changes[i]:
                curk = changes[i].get('key', curk) if i else key; m.insert(0, m21.key.KeySignature(curk))
            if i == 0 or 'ts' in changes[i]:
                cur = changes[i].get('ts', cur) if i else ts; m.insert(0, m21.meter.TimeSignature(cur))
            L = m21.meter.TimeSignature(cur).barDuration.quarterLength
            n_, d_ = map(int, cur.split('/')); comp = d_ == 8 and n_ % 3 == 0
            if d_ == 8 and not comp: comp = False
            ks = m21.key.KeySignature(curk)
            def put(cont, state, stem):
                off = F(0)
                for el in fill(L, comp, lo, hi, state):
                    if stem and not el.isRest: el.stemDirection = stem
                    if not el.isRest:
                        for q in el.pitches:
                            # spell sensibly for the key
                            if q.accidental and curk < 0 and q.accidental.alter > 0: q.getEnharmonic(inPlace=True)
                            if q.accidental and curk >= 0 and q.accidental.alter < 0: q.getEnharmonic(inPlace=True)
                    cont.insert(off, el); off += F(el.quarterLength)
            if twov and i % 4 != 3:
                for vi, (s, d) in enumerate(((st, 'up'), (st2, 'down'))):
                    v = stream.Voice(id=str(vi + 1)); put(v, s, d)
                    m.insert(0, v)
            else: put(m, st, None)
            # ties
            if prev is not None and r.random() < .35:
                try:
                    a = [n for n in prev.recurse().notes][-1]; b = [n for n in m.recurse().notes][0]
                    if isinstance(a, note.Note) and isinstance(b, note.Note) and not twov and b.offset == 0 and a.offset + a.quarterLength == prev.barDuration.quarterLength:
                        b.pitch = copy.deepcopy(a.pitch); a.tie = m21.tie.Tie('start'); b.tie = m21.tie.Tie('stop')
                except Exception: pass
            pt.append(m); prev = m
        sc.insert(0, pt)
    return sc

def truth(xml):
    t = etree.parse(xml).getroot(); staves = []
    for part in t.findall('part'):
        nst = max([int(e.text) for e in part.iter('staves')] or [1]); div = 1
        cols = [[] for _ in range(nst)]
        for m in part.findall('measure'):
            pos = 0; last = 0; mx = 0
            for c in cols: c.append({'notes': [], 'len': 0, 'no': m.get('number')})
            for e in m:
                if e.tag == 'attributes' and e.find('divisions') is not None: div = int(e.find('divisions').text)
                elif e.tag == 'backup': pos -= int(e.find('duration').text)
                elif e.tag == 'forward': pos += int(e.find('duration').text)
                elif e.tag == 'note':
                    st = int(e.findtext('staff') or 1) - 1
                    gr = e.find('grace') is not None
                    d = 0 if gr else int(e.findtext('duration') or 0)
                    on = last if e.find('chord') is not None else pos
                    if e.find('chord') is None: last = pos; pos += d
                    mx = max(mx, pos)
                    if e.find('pitch') is not None and e.get('print-object') != 'no' and e.find('cue') is None:
                        p = e.find('pitch'); al = float(p.findtext('alter') or 0)
                        midi = STEP[p.findtext('step')] + int(al) + 12 * (int(p.findtext('octave')) + 1)
                        ties = [x.get('type') for x in e.findall('tie')]
                        cols[st][-1]['notes'].append(dict(midi=midi, on=round(on / div, 4), dur=round(d / div, 4), grace=gr, tie='stop' in ties, voice=e.findtext('voice')))
            for c in cols: c[-1]['len'] = round(mx / div, 4)
        staves += cols
    return staves

def prepare(name, spec):
    d = f'{HERE}/{spec[4]}/{name}'; os.makedirs(d, exist_ok=True); xml = f'{d}/score.musicxml'
    if not os.path.exists(xml):
        if spec[0] is None: sc = synth(spec[1])
        else:
            sc = corpus.parse(spec[0])
            sc = sc.measures(spec[1], spec[2])
            for l in list(sc.recurse().getElementsByClass([layout.PageLayout, layout.SystemLayout])):
                try: l.activeSite.remove(l)
                except Exception: pass
            if spec[3]: sc = closed(sc, spec[3] == 'barber')
        sc.write('musicxml', xml)
    json.dump(truth(xml), open(f'{d}/truth.json', 'w'))
    return d

def run(cmd, **k):
    return subprocess.run(cmd, capture_output=True, text=True, timeout=300, **k)

def ms(d, font=None):
    out = f'{d}/ms.pdf'
    if os.path.exists(out): return
    env = dict(os.environ, QT_QPA_PLATFORM='offscreen', XDG_RUNTIME_DIR='/tmp', HOME=f'{d}/.home'); os.makedirs(f'{d}/.home', exist_ok=True)
    a = ['musescore3', '-o', out, f'{d}/score.musicxml']
    f = ['Bravura', 'Leland', 'Gonville', 'MuseJazz', 'Emmentaler'][int(hashlib.md5(d.encode()).hexdigest(), 16) % 5]
    if f in ('Bravura', 'Gonville', 'MuseJazz'):
        open(f'{d}/s.mss', 'w').write(f'<?xml version="1.0"?><museScore version="3.01"><Style><musicalSymbolFont>{f}</musicalSymbolFont></Style></museScore>')
        a[1:1] = ['-S', f'{d}/s.mss']
    r = run(a, env=env)
    if not os.path.exists(out): print('ms fail', d, r.stderr[-300:])

def ly(d):
    out = f'{d}/ly.pdf'
    if os.path.exists(out): return
    r = run(['musicxml2ly', '-o', 'ly', 'score.musicxml'], cwd=d)
    r2 = run(['lilypond', '--pdf', '-o', 'ly', 'ly.ly'], cwd=d)
    if not os.path.exists(out): print('ly fail', d, r.stderr[-200:], r2.stderr[-300:])

def vrv(d):
    out = f'{d}/vrv.pdf'
    if os.path.exists(out): return
    import verovio, cairosvg
    tk = verovio.toolkit()
    f = ['Leipzig', 'Bravura', 'Leland', 'Petaluma', 'Gootville'][int(hashlib.md5(d.encode()).hexdigest(), 16) // 7 % 5]
    tk.setOptions(dict(font=f, pageHeight=2970, pageWidth=2100, scale=40, adjustPageHeight=False, footer='none', breaks='auto'))
    if not tk.loadFile(f'{d}/score.musicxml'): print('vrv fail', d); return
    parts = []
    for p in range(1, tk.getPageCount() + 1):
        fn = f'{d}/v{p}.pdf'; cairosvg.svg2pdf(bytestring=tk.renderToSVG(p).encode(), write_to=fn); parts.append(fn)
    subprocess.run(['pdfunite', *parts, out]); [os.remove(p) for p in parts]

def job(a):
    name, spec, eng = a
    d = f'{HERE}/{spec[4]}/{name}'
    try: dict(ms=ms, ly=ly, vrv=vrv)[eng](d)
    except Exception as e: print('ERR', name, eng, repr(e)[:300])

def prep(a):
    try: return prepare(*a)
    except Exception as e: print('PREP', a[0], repr(e)[:300])

if __name__ == '__main__':
    specs = {k: (*v, 'dev') for k, v in DEV.items()} | {k: (*v, 'test') for k, v in TEST.items()}
    specs |= {f'syn{i:02}': (None, i, 0, None, 'dev') for i in range(10)} | {f'syn{i:02}': (None, i, 0, None, 'test') for i in range(100, 110)}
    with ProcessPoolExecutor(4) as ex:
        list(ex.map(prep, specs.items()))
        list(ex.map(job, [(n, s, e) for e in ('vrv', 'ly', 'ms') for n, s in specs.items() if os.path.exists(f'{HERE}/{s[4]}/{n}/truth.json')]))
