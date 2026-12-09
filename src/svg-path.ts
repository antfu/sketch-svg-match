export interface Polyline {
  points: number[] // interleaved [x0, y0, x1, y1, ...]
  closed: boolean
}

function isSeparator(ch: number): boolean {
  return ch === 32 || ch === 9 || ch === 10 || ch === 13 || ch === 44
}

function isDigit(ch: number): boolean {
  return ch >= 48 && ch <= 57
}

function isSign(ch: number): boolean {
  return ch === 45 || ch === 43
}

function isAsciiLetter(ch: number): boolean {
  return (ch >= 65 && ch <= 90) || (ch >= 97 && ch <= 122)
}

function vecAngle(ux: number, uy: number, vx: number, vy: number): number {
  const dot = ux * vx + uy * vy
  const mag = Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy))
  const cosA = Math.max(-1, Math.min(1, mag > 1e-12
    ? dot / mag
    : 1))
  return (ux * vy - uy * vx < 0
    ? -1
    : 1) * Math.acos(cosA)
}

class SvgPathParser {
  readonly polylines: Polyline[] = []
  private current: Polyline | null = null
  private i = 0
  private readonly len: number
  private cx = 0
  private cy = 0
  private sx = 0
  private sy = 0
  private lastCmd = ''
  private lastCpX = 0
  private lastCpY = 0
  private cmd = ''

  constructor(private readonly d: string) {
    this.len = d.length
  }

  private skipSeparators(): void {
    while (this.i < this.len && isSeparator(this.d.charCodeAt(this.i)))
      this.i++
  }

  private hasNumber(): boolean {
    this.skipSeparators()
    if (this.i >= this.len)
      return false
    const ch = this.d.charCodeAt(this.i)
    return isDigit(ch) || isSign(ch) || ch === 46
  }

  private consumeDigits(): void {
    while (this.i < this.len && isDigit(this.d.charCodeAt(this.i)))
      this.i++
  }

  private consumeExponent(): void {
    if (this.i >= this.len)
      return
    const ch = this.d.charCodeAt(this.i)
    if (ch !== 101 && ch !== 69)
      return
    const expStart = this.i
    this.i++
    if (this.i < this.len && isSign(this.d.charCodeAt(this.i)))
      this.i++
    const digitStart = this.i
    this.consumeDigits()
    if (this.i === digitStart)
      this.i = expStart
  }

  private readNumber(): number {
    this.skipSeparators()
    const start = this.i
    if (this.i < this.len && isSign(this.d.charCodeAt(this.i)))
      this.i++
    this.consumeDigits()
    if (this.i < this.len && this.d.charCodeAt(this.i) === 46) {
      this.i++
      this.consumeDigits()
    }
    this.consumeExponent()
    return this.i === start
      ? Number.NaN
      : Number.parseFloat(this.d.slice(start, this.i))
  }

  private readFlag(): number {
    this.skipSeparators()
    if (this.i < this.len && (this.d[this.i] === '0' || this.d[this.i] === '1')) {
      return this.d[this.i++] === '1'
        ? 1
        : 0
    }
    return 0
  }

  private pushPoint(x: number, y: number): void {
    if (!this.current) {
      this.current = {
        points: [this.cx, this.cy],
        closed: false,
      }
      this.polylines.push(this.current)
    }
    this.current.points.push(x, y)
  }

  private addCubic(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
    const steps = 6
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      const mt = 1 - t
      const mt2 = mt * mt
      const t2 = t * t
      const x = mt2 * mt * x0 + 3 * mt2 * t * x1 + 3 * mt * t2 * x2 + t2 * t * x3
      const y = mt2 * mt * y0 + 3 * mt2 * t * y1 + 3 * mt * t2 * y2 + t2 * t * y3
      this.pushPoint(x, y)
    }
  }

  private addQuad(x0: number, y0: number, x1: number, y1: number, x2: number, y2: number): void {
    const steps = 6
    for (let s = 1; s <= steps; s++) {
      const t = s / steps
      const mt = 1 - t
      const x = mt * mt * x0 + 2 * mt * t * x1 + t * t * x2
      const y = mt * mt * y0 + 2 * mt * t * y1 + t * t * y2
      this.pushPoint(x, y)
    }
  }

  private addArc(
    x1: number,
    y1: number,
    rxIn: number,
    ryIn: number,
    phiDeg: number,
    largeArc: number,
    sweep: number,
    x2: number,
    y2: number,
  ): void {
    let rx = Math.abs(rxIn)
    let ry = Math.abs(ryIn)
    if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
      this.pushPoint(x2, y2)
      return
    }
    const phi = (phiDeg * Math.PI) / 180
    const cosPhi = Math.cos(phi)
    const sinPhi = Math.sin(phi)
    const dx2 = (x1 - x2) / 2
    const dy2 = (y1 - y2) / 2
    const x1p = cosPhi * dx2 + sinPhi * dy2
    const y1p = -sinPhi * dx2 + cosPhi * dy2

    let rx2 = rx * rx
    let ry2 = ry * ry
    const x1p2 = x1p * x1p
    const y1p2 = y1p * y1p
    const lambda = x1p2 / rx2 + y1p2 / ry2
    if (lambda > 1) {
      const s = Math.sqrt(lambda)
      rx *= s
      ry *= s
      rx2 = rx * rx
      ry2 = ry * ry
    }

    const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2)
    const den = rx2 * y1p2 + ry2 * x1p2
    const coef = (largeArc === sweep
      ? -1
      : 1) * Math.sqrt(den > 1e-12
      ? num / den
      : 0)
    const cxp = coef * ((rx * y1p) / ry)
    const cyp = coef * (-(ry * x1p) / rx)

    const acx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2
    const acy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2

    const ux = (x1p - cxp) / rx
    const uy = (y1p - cyp) / ry
    const vx = (-x1p - cxp) / rx
    const vy = (-y1p - cyp) / ry

    const theta1 = vecAngle(1, 0, ux, uy)
    let dTheta = vecAngle(ux, uy, vx, vy)
    if (!sweep && dTheta > 0)
      dTheta -= 2 * Math.PI
    else if (sweep && dTheta < 0)
      dTheta += 2 * Math.PI

    const steps = Math.max(4, Math.min(16, Math.ceil((Math.abs(dTheta) / (Math.PI / 2)) * 4)))
    for (let s = 1; s <= steps; s++) {
      const angle = theta1 + (dTheta * s) / steps
      const cosA = Math.cos(angle)
      const sinA = Math.sin(angle)
      const px = cosPhi * rx * cosA - sinPhi * ry * sinA + acx
      const py = sinPhi * rx * cosA + cosPhi * ry * sinA + acy
      this.pushPoint(px, py)
    }
  }

  private resolveX(v: number, isRel: boolean): number {
    return isRel
      ? this.cx + v
      : v
  }

  private resolveY(v: number, isRel: boolean): number {
    return isRel
      ? this.cy + v
      : v
  }

  private handleClose(): void {
    if (this.current) {
      this.current.closed = true
      const dx = this.cx - this.sx
      const dy = this.cy - this.sy
      if (dx * dx + dy * dy > 1e-8)
        this.current.points.push(this.sx, this.sy)
    }
    this.cx = this.sx
    this.cy = this.sy
    this.lastCmd = 'Z'
    this.cmd = ''
  }

  private handleMove(isRel: boolean): void {
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(x) || Number.isNaN(y))
      return
    this.cx = this.resolveX(x, isRel)
    this.cy = this.resolveY(y, isRel)
    this.sx = this.cx
    this.sy = this.cy
    this.current = {
      points: [this.cx, this.cy],
      closed: false,
    }
    this.polylines.push(this.current)
    this.lastCmd = 'M'
    this.cmd = isRel ? 'l' : 'L'
  }

  private handleLine(isRel: boolean): void {
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(x) || Number.isNaN(y))
      return
    this.cx = this.resolveX(x, isRel)
    this.cy = this.resolveY(y, isRel)
    this.pushPoint(this.cx, this.cy)
    this.lastCmd = 'L'
  }

  private handleHorizontal(isRel: boolean): void {
    const x = this.readNumber()
    if (Number.isNaN(x))
      return
    this.cx = this.resolveX(x, isRel)
    this.pushPoint(this.cx, this.cy)
    this.lastCmd = 'H'
  }

  private handleVertical(isRel: boolean): void {
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    this.cy = this.resolveY(y, isRel)
    this.pushPoint(this.cx, this.cy)
    this.lastCmd = 'V'
  }

  private handleCubic(isRel: boolean): void {
    const x1 = this.readNumber()
    const y1 = this.readNumber()
    const x2 = this.readNumber()
    const y2 = this.readNumber()
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    const ax1 = this.resolveX(x1, isRel)
    const ay1 = this.resolveY(y1, isRel)
    const ax2 = this.resolveX(x2, isRel)
    const ay2 = this.resolveY(y2, isRel)
    const ax = this.resolveX(x, isRel)
    const ay = this.resolveY(y, isRel)
    this.addCubic(this.cx, this.cy, ax1, ay1, ax2, ay2, ax, ay)
    this.lastCpX = ax2
    this.lastCpY = ay2
    this.cx = ax
    this.cy = ay
    this.lastCmd = 'C'
  }

  private handleSmoothCubic(isRel: boolean): void {
    const x2 = this.readNumber()
    const y2 = this.readNumber()
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    const reflect = this.lastCmd === 'C' || this.lastCmd === 'S'
    const ax1 = reflect
      ? 2 * this.cx - this.lastCpX
      : this.cx
    const ay1 = reflect
      ? 2 * this.cy - this.lastCpY
      : this.cy
    const ax2 = this.resolveX(x2, isRel)
    const ay2 = this.resolveY(y2, isRel)
    const ax = this.resolveX(x, isRel)
    const ay = this.resolveY(y, isRel)
    this.addCubic(this.cx, this.cy, ax1, ay1, ax2, ay2, ax, ay)
    this.lastCpX = ax2
    this.lastCpY = ay2
    this.cx = ax
    this.cy = ay
    this.lastCmd = 'S'
  }

  private handleQuad(isRel: boolean): void {
    const x1 = this.readNumber()
    const y1 = this.readNumber()
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    const ax1 = this.resolveX(x1, isRel)
    const ay1 = this.resolveY(y1, isRel)
    const ax = this.resolveX(x, isRel)
    const ay = this.resolveY(y, isRel)
    this.addQuad(this.cx, this.cy, ax1, ay1, ax, ay)
    this.lastCpX = ax1
    this.lastCpY = ay1
    this.cx = ax
    this.cy = ay
    this.lastCmd = 'Q'
  }

  private handleSmoothQuad(isRel: boolean): void {
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    const reflect = this.lastCmd === 'Q' || this.lastCmd === 'T'
    const ax1 = reflect
      ? 2 * this.cx - this.lastCpX
      : this.cx
    const ay1 = reflect
      ? 2 * this.cy - this.lastCpY
      : this.cy
    const ax = this.resolveX(x, isRel)
    const ay = this.resolveY(y, isRel)
    this.addQuad(this.cx, this.cy, ax1, ay1, ax, ay)
    this.lastCpX = ax1
    this.lastCpY = ay1
    this.cx = ax
    this.cy = ay
    this.lastCmd = 'T'
  }

  private handleArc(isRel: boolean): void {
    const rx = this.readNumber()
    const ry = this.readNumber()
    const rot = this.readNumber()
    const large = this.readFlag()
    const sweep = this.readFlag()
    const x = this.readNumber()
    const y = this.readNumber()
    if (Number.isNaN(y))
      return
    const ax = this.resolveX(x, isRel)
    const ay = this.resolveY(y, isRel)
    this.addArc(this.cx, this.cy, rx, ry, rot, large, sweep, ax, ay)
    this.cx = ax
    this.cy = ay
    this.lastCmd = 'A'
  }

  private dispatchCommand(upper: string, isRel: boolean): void {
    switch (upper) {
      case 'M':
        this.handleMove(isRel)
        return
      case 'L':
        this.handleLine(isRel)
        return
      case 'H':
        this.handleHorizontal(isRel)
        return
      case 'V':
        this.handleVertical(isRel)
        return
      case 'C':
        this.handleCubic(isRel)
        return
      case 'S':
        this.handleSmoothCubic(isRel)
        return
      case 'Q':
        this.handleQuad(isRel)
        return
      case 'T':
        this.handleSmoothQuad(isRel)
        return
      case 'A':
        this.handleArc(isRel)
        return
      default:
        this.cmd = ''
    }
  }

  parse(): Polyline[] {
    while (this.i < this.len) {
      this.skipSeparators()
      if (this.i >= this.len)
        break
      const ch = this.d.charCodeAt(this.i)
      if (isAsciiLetter(ch)) {
        this.cmd = this.d[this.i++]
      }
      else if (!this.cmd) {
        this.i++
        continue
      }

      const isRel = this.cmd >= 'a' && this.cmd <= 'z'
      const upper = this.cmd.toUpperCase()
      if (upper === 'Z') {
        this.handleClose()
        continue
      }
      if (!this.hasNumber()) {
        this.cmd = ''
        continue
      }
      this.dispatchCommand(upper, isRel)
    }

    return this.polylines
  }
}

export function parsePath(d: string): Polyline[] {
  return new SvgPathParser(d).parse()
}

export function makeEllipsePolyline(cx: number, cy: number, rx: number, ry: number, steps = 24): Polyline {
  const points: number[] = []
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2
    points.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry)
  }
  return { points, closed: true }
}

export function makeRectPolyline(x: number, y: number, w: number, h: number, rxIn: number, ryIn: number): Polyline {
  const rx = Math.min(w / 2, Math.max(0, rxIn))
  const ry = Math.min(h / 2, Math.max(0, ryIn))
  if (rx <= 1e-4 && ry <= 1e-4) {
    return {
      points: [
        x,
        y,
        x + w,
        y,
        x + w,
        y + h,
        x,
        y + h,
        x,
        y,
      ],
      closed: true,
    }
  }
  const points: number[] = []
  const corner = (cx: number, cy: number, startAngle: number, endAngle: number): void => {
    const steps = 4
    for (let s = 0; s <= steps; s++) {
      const a = startAngle + ((endAngle - startAngle) * s) / steps
      points.push(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry)
    }
  }
  corner(x + w - rx, y + ry, -Math.PI / 2, 0)
  corner(x + w - rx, y + h - ry, 0, Math.PI / 2)
  corner(x + rx, y + h - ry, Math.PI / 2, Math.PI)
  corner(x + rx, y + ry, Math.PI, Math.PI * 1.5)
  points.push(points[0], points[1])
  return { points, closed: true }
}

export function parsePointsAttr(str: string | undefined, closed: boolean): Polyline | null {
  if (!str)
    return null
  const nums = str.trim().split(/[\s,]+/).filter(Boolean).map(Number)
  if (nums.length < 4)
    return null
  const count = nums.length - (nums.length % 2)
  const points = nums.slice(0, count)
  if (closed && points.length >= 4)
    points.push(points[0], points[1])
  return { points, closed }
}
