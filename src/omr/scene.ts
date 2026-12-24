/**
 * A PDF page as a list of shapes.
 *
 * Nearly every score anyone downloads was engraved by software and exported straight to PDF. In such
 * a file a notehead is not a smudge of dark pixels: it is an outline placed at an exact coordinate.
 * This interprets the page's drawing operators just far enough to say what every mark is and where it
 * lands. Nothing here knows any music — it would do the same job on a novel.
 */
import { boxOf, mul, PathSink, runSvgPath, type Box, type Matrix, type Poly } from './geom';

export interface Shape extends Box {
  kind: 'glyph' | 'fill' | 'stroke';
  polys: Poly[];
  curved: boolean;
  evenOdd?: boolean;
  /** Stroke width in page pixels, for strokes. */
  lw?: number;
  /** Same key means the same character of the same font at any size. */
  key?: string;
  font?: string;
  /** What the file says this character is, when it says anything. */
  text?: string;
  /** Pixels per em. */
  em?: number;
}

export interface Scene {
  shapes: Shape[];
  width: number;
  height: number;
  /** Fraction of the page covered by images — a scan wearing a PDF's clothes. */
  imageArea: number;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const luma = (a: any): number => {
  if (typeof a?.[0] === 'string') {
    const h = a[0].replace('#', '');
    return luma([0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)));
  }
  return a[0] * 0.3 + a[1] * 0.59 + a[2] * 0.11;
};

/**
 * Read one page. The document must have been opened with `disableFontFace` and `fontExtraProperties`,
 * which is what makes pdf.js hand over glyph outlines and keep hold of them.
 */
export async function readScene(
  page: any,
  viewport: { transform: number[]; width: number; height: number },
  OPS: Record<string, number>,
): Promise<Scene> {
  const ops = await page.getOperatorList();
  const shapes: Shape[] = [];
  const outlines = new Map<string, { polys: Poly[]; curved: boolean } | null>();
  let imageArea = 0;

  const object = (id: string): any => {
    try {
      return id.startsWith('g_') || page.commonObjs.has(id) ? page.commonObjs.get(id) : null;
    } catch {
      return null;
    }
  };

  const outline = (loadedName: string, char: string) => {
    const key = `${loadedName}_path_${char}`;
    let o = outlines.get(key);
    if (o === undefined) {
      const d = object(key);
      if (typeof d === 'string' && d.length > 2) {
        const sink = new PathSink([1, 0, 0, 1, 0, 0]);
        runSvgPath(d, sink);
        o = { polys: sink.done(), curved: sink.curved };
      } else o = null;
      outlines.set(key, o);
    }
    return o;
  };

  interface State {
    ctm: Matrix;
    lw: number;
    fill: number;
    stroke: number;
    font: any;
    size: number;
    cs: number;
    ws: number;
    hs: number;
    rise: number;
    leading: number;
    mode: number;
  }

  const run = (list: { fnArray: number[]; argsArray: any[] }, start: Matrix, depth: number) => {
    let s: State = {
      ctm: start, lw: 1, fill: 0, stroke: 0, font: null, size: 0, cs: 0, ws: 0, hs: 1, rise: 0, leading: 0, mode: 0,
    };
    const stack: State[] = [];
    let tm: Matrix = [1, 0, 0, 1, 0, 0];
    let tlm: Matrix = tm;
    // One path can arrive in several pieces: pdf.js cuts its operator list wherever a batch fills up.
    let path: PathSink | null = null;
    let x = 0;
    let y = 0;

    const move = (x: number, y: number) => {
      tlm = mul(tlm, [1, 0, 0, 1, x, y]);
      tm = tlm;
    };
    const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

    const paint = (fill: boolean, stroke: boolean, evenOdd = false) => {
      const polys = path?.done();
      if (path && polys?.length) {
        const { curved } = path;
        // White fills are backgrounds and knock-outs, not marks.
        if (fill && s.fill < 200)
          shapes.push({ kind: 'fill', polys, curved, evenOdd, ...boxOf(polys) });
        else if (stroke && s.stroke < 200) {
          const lw = Math.max(0.3, s.lw * scaleOf(s.ctm));
          shapes.push({ kind: 'stroke', polys, curved, lw, ...boxOf(polys) });
        }
      }
      path = null;
    };

    const show = (glyphs: any[]) => {
      if (!Array.isArray(glyphs) || !s.font) return;
      const f = s.font;
      const fm: Matrix = f.isType3Font ? (f.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0]) : [0.001, 0, 0, 0.001, 0, 0];
      for (const g of glyphs) {
        if (typeof g === 'number') {
          tm = mul(tm, [1, 0, 0, 1, (-g / 1000) * s.size * s.hs, 0]);
          continue;
        }
        if (!g || typeof g !== 'object') continue;
        const m = mul(mul(s.ctm, tm), [s.size * s.hs, 0, 0, s.size, 0, s.rise]);
        if (f.isType3Font) {
          const proc = f.charProcOperatorList?.[g.operatorListId];
          if (proc && depth < 3) run(proc, mul(m, fm), depth + 1);
        } else if (g.fontChar && !(g.isSpace && !outline(f.loadedName, g.fontChar)) && s.mode !== 3 && s.fill < 200) {
          const o = outline(f.loadedName, g.fontChar);
          if (o?.polys.length) {
            const polys = o.polys.map((p) => {
              const q = new Array<number>(p.length);
              for (let i = 0; i < p.length; i += 2) {
                q[i] = m[0] * p[i] + m[2] * p[i + 1] + m[4];
                q[i + 1] = m[1] * p[i] + m[3] * p[i + 1] + m[5];
              }
              return q;
            });
            shapes.push({
              kind: 'glyph', polys, curved: o.curved, key: `${f.loadedName}|${g.fontChar}`, font: f.loadedName,
              text: g.unicode, em: scaleOf(m), ...boxOf(polys),
            });
          }
        }
        const adv = (g.width ?? 0) * (f.isType3Font ? fm[0] : 0.001) * s.size + s.cs + (g.isSpace ? s.ws : 0);
        tm = mul(tm, [1, 0, 0, 1, adv * s.hs, 0]);
      }
    };

    const image = () => {
      const m = s.ctm;
      imageArea += Math.abs(m[0] * m[3] - m[1] * m[2]);
    };

    for (let i = 0; i < list.fnArray.length; i++) {
      const a = list.argsArray[i];
      switch (list.fnArray[i]) {
        case OPS.save: stack.push({ ...s }); break;
        case OPS.restore: s = stack.pop() ?? s; break;
        case OPS.transform: s.ctm = mul(s.ctm, a as Matrix); break;
        case OPS.paintFormXObjectBegin:
          stack.push({ ...s });
          if (a[0]) s.ctm = mul(s.ctm, Array.from(a[0]) as Matrix);
          break;
        case OPS.paintFormXObjectEnd: s = stack.pop() ?? s; break;
        case OPS.setLineWidth: s.lw = a[0]; break;
        case OPS.setGState:
          for (const [k, v] of a[0] ?? []) {
            if (k === 'LW') s.lw = v;
            else if (k === 'Font') { s.font = object(v[0]); s.size = v[1]; }
          }
          break;
        case OPS.setFillRGBColor: s.fill = luma(a); break;
        case OPS.setStrokeRGBColor: s.stroke = luma(a); break;
        case OPS.setFillTransparent: s.fill = 255; break;
        case OPS.setStrokeTransparent: s.stroke = 255; break;
        case OPS.constructPath: {
          const sink: PathSink = (path ??= new PathSink(s.ctm));
          const [fns, c] = a;
          let j = 0;
          for (const fn of fns) {
            if (fn === OPS.rectangle) {
              const [rx, ry, w, h] = [c[j++], c[j++], c[j++], c[j++]];
              sink.moveTo(rx, ry);
              sink.lineTo(rx + w, ry);
              sink.lineTo(rx + w, ry + h);
              sink.lineTo(rx, ry + h);
              sink.close();
              x = rx; y = ry;
            } else if (fn === OPS.moveTo) sink.moveTo((x = c[j++]), (y = c[j++]));
            else if (fn === OPS.lineTo) sink.lineTo((x = c[j++]), (y = c[j++]));
            else if (fn === OPS.curveTo) {
              sink.curveTo(c[j], c[j + 1], c[j + 2], c[j + 3], (x = c[j + 4]), (y = c[j + 5]));
              j += 6;
            } else if (fn === OPS.curveTo2) {
              sink.curveTo(x, y, c[j], c[j + 1], c[j + 2], c[j + 3]);
              x = c[j + 2]; y = c[j + 3];
              j += 4;
            } else if (fn === OPS.curveTo3) {
              sink.curveTo(c[j], c[j + 1], c[j + 2], c[j + 3], c[j + 2], c[j + 3]);
              x = c[j + 2]; y = c[j + 3];
              j += 4;
            } else if (fn === OPS.closePath) sink.close();
          }
          break;
        }
        case OPS.fill: paint(true, false); break;
        case OPS.eoFill: paint(true, false, true); break;
        case OPS.stroke:
        case OPS.closeStroke: paint(false, true); break;
        case OPS.fillStroke:
        case OPS.closeFillStroke: paint(true, true); break;
        case OPS.eoFillStroke:
        case OPS.closeEOFillStroke: paint(true, true, true); break;
        case OPS.endPath: path = null; break;
        case OPS.beginText: tm = tlm = [1, 0, 0, 1, 0, 0]; break;
        case OPS.setTextMatrix: tm = tlm = Array.from((a.length === 1 ? a[0] : a) as number[]) as Matrix; break;
        case OPS.setFont: s.font = object(a[0]); s.size = a[1]; break;
        case OPS.setCharSpacing: s.cs = a[0]; break;
        case OPS.setWordSpacing: s.ws = a[0]; break;
        case OPS.setHScale: s.hs = a[0] / 100; break;
        case OPS.setTextRise: s.rise = a[0]; break;
        case OPS.setTextRenderingMode: s.mode = a[0]; break;
        case OPS.setLeading: s.leading = -a[0]; break;
        case OPS.setLeadingMoveText: s.leading = a[1]; move(a[0], a[1]); break;
        case OPS.moveText: move(a[0], a[1]); break;
        case OPS.nextLine: move(0, s.leading); break;
        case OPS.showText: show(a[0]); break;
        case OPS.paintImageXObject:
        case OPS.paintInlineImageXObject:
        case OPS.paintImageMaskXObject: image(); break;
        default: break;
      }
    }
  };

  run(ops, viewport.transform.slice() as Matrix, 0);
  return {
    shapes, width: viewport.width, height: viewport.height,
    imageArea: imageArea / (viewport.width * viewport.height),
  };
}
