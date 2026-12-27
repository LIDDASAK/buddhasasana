/* Minimal offline ISO/IEC 18004 QR Code encoder (Byte mode, ECC L/M/Q/H, versions 1-10).
   Exposes window.DWQR.encode(text, ecLevel) -> { size, modules: Uint8Array, version, ecLevel }
   and window.DWQR.toCanvas(canvas, text, opts) / window.DWQR.toSVG(text, opts). */
(function (root) {
  'use strict';

  // GF(256) tables with primitive polynomial 0x11d
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

  const gfMul = (a, b) => (a === 0 || b === 0) ? 0 : EXP[LOG[a] + LOG[b]];

  function polyMul(p, q) {
    const r = new Uint8Array(p.length + q.length - 1);
    for (let i = 0; i < p.length; i++) {
      for (let j = 0; j < q.length; j++) r[i + j] ^= gfMul(p[i], q[j]);
    }
    return r;
  }

  function rsGenPoly(degree) {
    let g = new Uint8Array([1]);
    for (let i = 0; i < degree; i++) g = polyMul(g, new Uint8Array([1, EXP[i]]));
    return g;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGenPoly(ecCount);
    const buf = new Uint8Array(data.length + ecCount);
    buf.set(data);
    for (let i = 0; i < data.length; i++) {
      const f = buf[i];
      if (f !== 0) {
        for (let j = 1; j < gen.length; j++) buf[i + j] ^= gfMul(gen[j], f);
      }
    }
    return buf.slice(data.length);
  }

  // BCH error correction for format (15,5) and version (18,6)
  function bchFormat(data5) {
    let d = data5 << 10;
    const g = 0x537;
    for (let i = 14; i >= 10; i--) if ((d >> i) & 1) d ^= g << (i - 10);
    return ((data5 << 10) | d) ^ 0x5412;
  }
  function bchVersion(ver) {
    let d = ver << 12;
    const g = 0x1f25;
    for (let i = 17; i >= 12; i--) if ((d >> i) & 1) d ^= g << (i - 12);
    return (ver << 12) | d;
  }

  // Standard ISO/IEC 18004 Table 9 for versions 1..10: [ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data]
  // Order: L, M, Q, H
  const EC_TABLE = {
    L: [
      null,
      [7, 1, 19, 0, 0], [10, 1, 34, 0, 0], [15, 1, 55, 0, 0], [20, 1, 80, 0, 0], [26, 1, 108, 0, 0],
      [18, 2, 68, 0, 0], [20, 2, 78, 0, 0], [24, 2, 97, 0, 0], [30, 2, 116, 0, 0], [18, 2, 68, 2, 69]
    ],
    M: [
      null,
      [10, 1, 16, 0, 0], [16, 1, 28, 0, 0], [26, 1, 44, 0, 0], [18, 2, 32, 0, 0], [24, 2, 43, 0, 0],
      [16, 4, 27, 0, 0], [18, 4, 31, 0, 0], [22, 2, 38, 2, 39], [22, 3, 36, 2, 37], [26, 4, 43, 1, 44]
    ],
    Q: [
      null,
      [13, 1, 13, 0, 0], [22, 1, 22, 0, 0], [18, 2, 17, 0, 0], [26, 2, 24, 0, 0], [18, 2, 15, 2, 16],
      [24, 4, 19, 0, 0], [18, 2, 14, 4, 15], [22, 4, 18, 2, 19], [20, 4, 16, 4, 17], [24, 6, 19, 2, 20]
    ],
    H: [
      null,
      [17, 1, 9, 0, 0], [28, 1, 16, 0, 0], [22, 2, 13, 0, 0], [16, 4, 9, 0, 0], [22, 2, 11, 2, 12],
      [28, 4, 15, 0, 0], [26, 4, 13, 1, 14], [26, 4, 14, 2, 15], [24, 4, 12, 4, 13], [28, 6, 15, 2, 16]
    ]
  };
  const EC_FORMAT_BITS = { L: 1, M: 0, Q: 3, H: 2 };
  const ALIGN_POS = [
    null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
    [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]
  ];
  const REM_BITS = [0, 0, 7, 7, 7, 7, 7, 0, 0, 0, 0];

  function utf8Bytes(str) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        const c2 = str.charCodeAt(++i);
        c = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 0x3f), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      } else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return new Uint8Array(out);
  }

  function pickVersion(byteLen, ecLevel) {
    const tbl = EC_TABLE[ecLevel];
    for (let v = 1; v <= 10; v++) {
      const [, b1, d1, b2, d2] = tbl[v];
      const capBytes = b1 * d1 + b2 * d2;
      const countBits = v <= 9 ? 8 : 16;
      const totalBits = 4 + countBits + byteLen * 8;
      if (Math.ceil(totalBits / 8) <= capBytes) return v;
    }
    throw new Error('QR payload too long');
  }

  function buildCodewords(bytes, version, ecLevel) {
    const [ecLen, b1, d1, b2, d2] = EC_TABLE[ecLevel][version];
    const capBytes = b1 * d1 + b2 * d2;
    const bits = [];
    const push = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    // Byte mode indicator 0100
    push(0b0100, 4);
    push(bytes.length, version <= 9 ? 8 : 16);
    for (let i = 0; i < bytes.length; i++) push(bytes[i], 8);
    // Terminator
    const term = Math.min(4, capBytes * 8 - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    // Pad to byte boundary
    while (bits.length % 8 !== 0) bits.push(0);
    const data = new Uint8Array(capBytes);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
      data[i] = b;
    }
    // Pad bytes 0xEC, 0x11
    for (let i = bits.length / 8, k = 0; i < capBytes; i++, k++) data[i] = (k & 1) ? 0x11 : 0xec;

    // Split into blocks & compute RS ECC
    const dataBlocks = [], ecBlocks = [];
    let off = 0;
    for (let i = 0; i < b1; i++) {
      const blk = data.slice(off, off + d1); off += d1;
      dataBlocks.push(blk); ecBlocks.push(rsEncode(blk, ecLen));
    }
    for (let i = 0; i < b2; i++) {
      const blk = data.slice(off, off + d2); off += d2;
      dataBlocks.push(blk); ecBlocks.push(rsEncode(blk, ecLen));
    }

    // Interleave data then ECC
    const out = [];
    const maxData = Math.max(d1, d2);
    for (let i = 0; i < maxData; i++) {
      for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
    }
    for (let i = 0; i < ecLen; i++) {
      for (const blk of ecBlocks) out.push(blk[i]);
    }
    return new Uint8Array(out);
  }

  function makeMatrix(version) {
    const size = 17 + version * 4;
    const mod = new Uint8Array(size * size);
    const fn = new Uint8Array(size * size); // 1 = function module
    const setFn = (r, c, v) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mod[r * size + c] = v ? 1 : 0;
      fn[r * size + c] = 1;
    };

    // Finder patterns + separators
    const finder = (tr, tc) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = tr + dr, c = tc + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const on = inBox && (
            dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
            (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
          );
          setFn(r, c, on ? 1 : 0);
        }
      }
    };
    finder(0, 0);
    finder(0, size - 7);
    finder(size - 7, 0);

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (const r0 of pos) {
      for (const c0 of pos) {
        if ((r0 === 6 && c0 === 6) || (r0 === 6 && c0 === size - 7) || (r0 === size - 7 && c0 === 6)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const on = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
            setFn(r0 + dr, c0 + dc, on ? 1 : 0);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const on = (i % 2) === 0 ? 1 : 0;
      if (!fn[6 * size + i]) setFn(6, i, on);
      if (!fn[i * size + 6]) setFn(i, 6, on);
    }

    // Dark module
    setFn(size - 8, 8, 1);

    // Reserve format info areas
    for (let i = 0; i <= 8; i++) {
      if (!fn[8 * size + i]) fn[8 * size + i] = 1;
      if (!fn[i * size + 8]) fn[i * size + 8] = 1;
    }
    for (let i = size - 8; i < size; i++) {
      if (!fn[8 * size + i]) fn[8 * size + i] = 1;
    }
    for (let i = size - 7; i < size; i++) {
      if (!fn[i * size + 8]) fn[i * size + 8] = 1;
    }

    // Version info for v >= 7
    if (version >= 7) {
      const vbits = bchVersion(version);
      for (let i = 0; i < 18; i++) {
        const bit = (vbits >> i) & 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFn(b, a, bit);
        setFn(a, b, bit);
      }
    }

    return { size, mod, fn };
  }

  function placeData(size, mod, fn, codewords, remBits) {
    const totalBits = codewords.length * 8 + remBits;
    let bitIdx = 0;
    let up = true;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let step = 0; step < size; step++) {
        const r = up ? (size - 1 - step) : step;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          const idx = r * size + c;
          if (fn[idx]) continue;
          let bit = 0;
          if (bitIdx < codewords.length * 8) {
            bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          }
          if (bitIdx < totalBits) mod[idx] = bit;
          bitIdx++;
        }
      }
      up = !up;
    }
  }

  const MASK_FN = [
    (r, c) => (r + c) % 2 === 0,
    (r, c) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  function writeFormat(size, mod, ecLevel, mask) {
    const bits = bchFormat((EC_FORMAT_BITS[ecLevel] << 3) | mask);
    // Around top-left finder
    for (let i = 0; i <= 5; i++) mod[8 * size + i] = (bits >> (14 - i)) & 1;
    mod[8 * size + 7] = (bits >> 8) & 1;
    mod[8 * size + 8] = (bits >> 7) & 1;
    mod[7 * size + 8] = (bits >> 6) & 1;
    for (let i = 0; i <= 5; i++) mod[(5 - i) * size + 8] = (bits >> (5 - i)) & 1;
    // Bottom-left and top-right
    for (let i = 0; i < 7; i++) mod[(size - 1 - i) * size + 8] = (bits >> (14 - i)) & 1;
    for (let i = 0; i < 8; i++) mod[8 * size + (size - 8 + i)] = (bits >> (7 - i)) & 1;
  }

  function penalty(size, mod) {
    let score = 0;
    const at = (r, c) => mod[r * size + c];
    // Rule 1: 5+ same in a row/col
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 1; c < size; c++) {
        if (at(r, c) === at(r, c - 1)) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (at(r, c) === at(r - 1, c)) run++;
        else { if (run >= 5) score += 3 + (run - 5); run = 1; }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = at(r, c);
        if (v === at(r, c + 1) && v === at(r + 1, c) && v === at(r + 1, c + 1)) score += 3;
      }
    }
    // Rule 3: finder-like patterns
    const pat1 = [1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0];
    const pat2 = [0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c <= size - 11; c++) {
        let m1 = true, m2 = true;
        for (let k = 0; k < 11; k++) {
          const v = at(r, c + k);
          if (v !== pat1[k]) m1 = false;
          if (v !== pat2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) score += 40;
      }
    }
    for (let c = 0; c < size; c++) {
      for (let r = 0; r <= size - 11; r++) {
        let m1 = true, m2 = true;
        for (let k = 0; k < 11; k++) {
          const v = at(r + k, c);
          if (v !== pat1[k]) m1 = false;
          if (v !== pat2[k]) m2 = false;
          if (!m1 && !m2) break;
        }
        if (m1 || m2) score += 40;
      }
    }
    // Rule 4: dark ratio
    let dark = 0;
    for (let i = 0; i < mod.length; i++) dark += mod[i];
    const pct = (dark * 100) / mod.length;
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  }

  function encode(text, ecLevel) {
    ecLevel = ecLevel || 'M';
    const bytes = utf8Bytes(String(text));
    const version = pickVersion(bytes.length, ecLevel);
    const codewords = buildCodewords(bytes, version, ecLevel);
    const base = makeMatrix(version);
    placeData(base.size, base.mod, base.fn, codewords, REM_BITS[version]);

    let bestMod = null, bestScore = Infinity, bestMask = 0;
    for (let m = 0; m < 8; m++) {
      const cand = new Uint8Array(base.mod);
      const mf = MASK_FN[m];
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          const idx = r * base.size + c;
          if (!base.fn[idx] && mf(r, c)) cand[idx] ^= 1;
        }
      }
      writeFormat(base.size, cand, ecLevel, m);
      const sc = penalty(base.size, cand);
      if (sc < bestScore) { bestScore = sc; bestMod = cand; bestMask = m; }
    }
    return { size: base.size, modules: bestMod, version, ecLevel, mask: bestMask };
  }

  function toSVG(text, opts) {
    opts = opts || {};
    const ec = opts.ecLevel || 'M';
    const margin = opts.margin == null ? 4 : opts.margin;
    const fg = opts.fg || '#000000';
    const bg = opts.bg || '#ffffff';
    const qr = encode(text, ec);
    const dim = qr.size + margin * 2;
    let path = '';
    for (let r = 0; r < qr.size; r++) {
      let c = 0;
      while (c < qr.size) {
        if (qr.modules[r * qr.size + c]) {
          const start = c;
          while (c < qr.size && qr.modules[r * qr.size + c]) c++;
          path += `M${start + margin},${r + margin}h${c - start}v1h-${c - start}z`;
        } else c++;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges" role="img" aria-label="QR Code"><rect width="${dim}" height="${dim}" fill="${bg}"/><path d="${path}" fill="${fg}"/></svg>`;
  }

  function drawToCtx(ctx, qr, x, y, pixelSize, opts) {
    opts = opts || {};
    const margin = opts.margin == null ? 4 : opts.margin;
    const fg = opts.fg || '#000000';
    const bg = opts.bg || '#ffffff';
    const dim = qr.size + margin * 2;
    const cell = pixelSize / dim;
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, pixelSize, pixelSize);
    ctx.fillStyle = fg;
    for (let r = 0; r < qr.size; r++) {
      for (let c = 0; c < qr.size; c++) {
        if (qr.modules[r * qr.size + c]) {
          const rx = x + Math.floor((c + margin) * cell);
          const ry = y + Math.floor((r + margin) * cell);
          const rw = x + Math.floor((c + margin + 1) * cell) - rx;
          const rh = y + Math.floor((r + margin + 1) * cell) - ry;
          ctx.fillRect(rx, ry, rw || 1, rh || 1);
        }
      }
    }
  }

  function toCanvas(canvas, text, opts) {
    opts = opts || {};
    const qr = encode(text, opts.ecLevel || 'M');
    const size = opts.size || 320;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    drawToCtx(ctx, qr, 0, 0, size, opts);
    return qr;
  }

  const api = { encode, toSVG, toCanvas, drawToCtx };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DWQR = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
