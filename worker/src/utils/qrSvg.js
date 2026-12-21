/**
 * Minimal, zero-dependency ISO/IEC 18004 QR Code SVG generator (Byte mode, ECC Level M, Versions 2-12).
 * Used strictly on the Worker side during one-time TOTP enrollment so no secret or otpauth URI
 * is ever sent to any external QR image API.
 */

// [version]: { totalCodewords, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, align: [...] }
const QR_VERSIONS_M = {
  2: { total: 44, ecPerBlock: 16, g1Blocks: 1, g1Data: 28, g2Blocks: 0, g2Data: 0, align: [6, 18] },
  3: { total: 70, ecPerBlock: 26, g1Blocks: 1, g1Data: 44, g2Blocks: 0, g2Data: 0, align: [6, 22] },
  4: { total: 100, ecPerBlock: 18, g1Blocks: 2, g1Data: 32, g2Blocks: 0, g2Data: 0, align: [6, 26] },
  5: { total: 134, ecPerBlock: 24, g1Blocks: 2, g1Data: 43, g2Blocks: 0, g2Data: 0, align: [6, 30] },
  6: { total: 172, ecPerBlock: 16, g1Blocks: 4, g1Data: 27, g2Blocks: 0, g2Data: 0, align: [6, 34] },
  7: { total: 196, ecPerBlock: 18, g1Blocks: 4, g1Data: 31, g2Blocks: 0, g2Data: 0, align: [6, 22, 38] },
  8: { total: 242, ecPerBlock: 22, g1Blocks: 2, g1Data: 38, g2Blocks: 2, g2Data: 39, align: [6, 24, 42] },
  9: { total: 292, ecPerBlock: 22, g1Blocks: 3, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 26, 46] },
  10: { total: 346, ecPerBlock: 26, g1Blocks: 4, g1Data: 43, g2Blocks: 1, g2Data: 44, align: [6, 28, 50] },
  11: { total: 404, ecPerBlock: 30, g1Blocks: 1, g1Data: 50, g2Blocks: 4, g2Data: 51, align: [6, 30, 54] },
  12: { total: 466, ecPerBlock: 22, g1Blocks: 6, g1Data: 36, g2Blocks: 2, g2Data: 37, align: [6, 32, 58] },
};

// GF(256) with primitive polynomial 0x11D
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
}

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(dataBytes, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const res = new Uint8Array(dataBytes.length + ecCount);
  res.set(dataBytes, 0);
  for (let i = 0; i < dataBytes.length; i += 1) {
    const factor = res[i];
    if (factor === 0) continue;
    for (let j = 0; j < gen.length; j += 1) {
      res[i + j] ^= gfMul(gen[j], factor);
    }
  }
  return res.slice(dataBytes.length);
}

function computeFormatBits(maskPattern) {
  // ECC level M = 00
  const data = (0b00 << 3) | (maskPattern & 7);
  let rem = data << 10;
  const gen = 0b10100110111;
  for (let bit = 14; bit >= 10; bit -= 1) {
    if (rem & (1 << bit)) {
      rem ^= gen << (bit - 10);
    }
  }
  return (((data << 10) | rem) ^ 0b101010000010010) & 0x7fff;
}

function computeVersionBits(version) {
  let rem = version << 12;
  const gen = 0b1111100100101;
  for (let bit = 17; bit >= 12; bit -= 1) {
    if (rem & (1 << bit)) {
      rem ^= gen << (bit - 12);
    }
  }
  return ((version << 12) | rem) & 0x3ffff;
}

function selectQrVersion(byteLen) {
  for (const vStr of Object.keys(QR_VERSIONS_M)) {
    const version = Number(vStr);
    const spec = QR_VERSIONS_M[version];
    const totalDataBytes = spec.g1Blocks * spec.g1Data + spec.g2Blocks * spec.g2Data;
    const countBits = version >= 10 ? 16 : 8;
    const headerBytes = Math.ceil((4 + countBits) / 8);
    if (byteLen + headerBytes <= totalDataBytes) {
      return { version, spec, totalDataBytes, countBits };
    }
  }
  throw new Error("Input exceeds supported QR payload size");
}

function buildFinalCodewords(bytes, version, spec, totalDataBytes, countBits) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i -= 1) {
      bits.push((val >> i) & 1);
    }
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataBytes * 8;
  const terminatorLen = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < maxBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx += 1;
  }

  const data = new Uint8Array(totalDataBytes);
  for (let i = 0; i < totalDataBytes; i += 1) {
    let val = 0;
    for (let b = 0; b < 8; b += 1) {
      val = (val << 1) | bits[i * 8 + b];
    }
    data[i] = val;
  }

  const blocks = [];
  let offset = 0;
  for (let i = 0; i < spec.g1Blocks; i += 1) {
    const slice = data.slice(offset, offset + spec.g1Data);
    offset += spec.g1Data;
    blocks.push({ data: slice, ec: rsComputeEc(slice, spec.ecPerBlock) });
  }
  for (let i = 0; i < spec.g2Blocks; i += 1) {
    const slice = data.slice(offset, offset + spec.g2Data);
    offset += spec.g2Data;
    blocks.push({ data: slice, ec: rsComputeEc(slice, spec.ecPerBlock) });
  }

  const out = [];
  const maxDataLen = Math.max(spec.g1Data, spec.g2Data);
  for (let i = 0; i < maxDataLen; i += 1) {
    for (const blk of blocks) {
      if (i < blk.data.length) out.push(blk.data[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const blk of blocks) {
      out.push(blk.ec[i]);
    }
  }
  return out;
}

function createEmptyMatrix(size) {
  return {
    size,
    modules: Array.from({ length: size }, () => new Uint8Array(size)),
    reserved: Array.from({ length: size }, () => new Uint8Array(size)),
  };
}

function placeFinder(mat, top, left) {
  for (let r = -1; r <= 7; r += 1) {
    for (let c = -1; c <= 7; c += 1) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || rr >= mat.size || cc < 0 || cc >= mat.size) continue;
      mat.reserved[rr][cc] = 1;
      const onBorder = r >= 0 && r <= 6 && (c === 0 || c === 6);
      const onTopBot = c >= 0 && c <= 6 && (r === 0 || r === 6);
      const onInner = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      mat.modules[rr][cc] = onBorder || onTopBot || onInner ? 1 : 0;
    }
  }
}

function placeAlignment(mat, centerR, centerC) {
  for (let r = -2; r <= 2; r += 1) {
    for (let c = -2; c <= 2; c += 1) {
      const rr = centerR + r;
      const cc = centerC + c;
      mat.reserved[rr][cc] = 1;
      mat.modules[rr][cc] = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0) ? 1 : 0;
    }
  }
}

function reserveFormatAndVersion(mat, version) {
  const s = mat.size;
  for (let i = 0; i < 9; i += 1) {
    if (i !== 6) {
      mat.reserved[8][i] = 1;
      mat.reserved[i][8] = 1;
    }
  }
  for (let i = s - 8; i < s; i += 1) {
    mat.reserved[8][i] = 1;
    mat.reserved[i][8] = 1;
  }
  mat.reserved[s - 8][8] = 1;
  mat.modules[s - 8][8] = 1; // dark module

  if (version >= 7) {
    const vBits = computeVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const bit = (vBits >> i) & 1;
      const a = Math.floor(i / 3);
      const b = s - 11 + (i % 3);
      mat.reserved[a][b] = 1;
      mat.modules[a][b] = bit;
      mat.reserved[b][a] = 1;
      mat.modules[b][a] = bit;
    }
  }
}

function applyMask(mat, codewords, maskId) {
  const s = mat.size;
  const clone = createEmptyMatrix(s);
  for (let r = 0; r < s; r += 1) {
    clone.modules[r].set(mat.modules[r]);
    clone.reserved[r].set(mat.reserved[r]);
  }

  let bitIndex = 0;
  const totalBits = codewords.length * 8;
  let dirUp = true;

  for (let right = s - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < s; step += 1) {
      const r = dirUp ? s - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = right + dc;
        if (clone.reserved[r][c]) continue;
        let bit = 0;
        if (bitIndex < totalBits) {
          const byteVal = codewords[bitIndex >> 3];
          bit = (byteVal >> (7 - (bitIndex & 7))) & 1;
          bitIndex += 1;
        }
        const invert =
          (maskId === 0 && (r + c) % 2 === 0) ||
          (maskId === 1 && r % 2 === 0) ||
          (maskId === 2 && c % 3 === 0) ||
          (maskId === 3 && (r + c) % 3 === 0) ||
          (maskId === 4 && (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0) ||
          (maskId === 5 && ((r * c) % 2) + ((r * c) % 3) === 0) ||
          (maskId === 6 && (((r * c) % 2) + ((r * c) % 3)) % 2 === 0) ||
          (maskId === 7 && (((r + c) % 2) + ((r * c) % 3)) % 2 === 0);
        clone.modules[r][c] = invert ? bit ^ 1 : bit;
      }
    }
    dirUp = !dirUp;
  }

  const fmt = computeFormatBits(maskId);
  for (let i = 0; i < 15; i += 1) {
    const bit = (fmt >> i) & 1;
    // Vertical
    if (i < 6) clone.modules[i][8] = bit;
    else if (i < 8) clone.modules[i + 1][8] = bit;
    else clone.modules[s - 15 + i][8] = bit;

    // Horizontal
    if (i < 8) clone.modules[8][s - 1 - i] = bit;
    else if (i < 9) clone.modules[8][15 - i] = bit;
    else clone.modules[8][15 - i - 1] = bit;
  }

  return clone;
}

function penaltyScore(mat) {
  const s = mat.size;
  let score = 0;

  // Rule 1: 5+ consecutive same-color modules
  for (let r = 0; r < s; r += 1) {
    let runH = 1;
    let runV = 1;
    for (let i = 1; i < s; i += 1) {
      if (mat.modules[r][i] === mat.modules[r][i - 1]) runH += 1;
      else {
        if (runH >= 5) score += 3 + (runH - 5);
        runH = 1;
      }
      if (mat.modules[i][r] === mat.modules[i - 1][r]) runV += 1;
      else {
        if (runV >= 5) score += 3 + (runV - 5);
        runV = 1;
      }
    }
    if (runH >= 5) score += 3 + (runH - 5);
    if (runV >= 5) score += 3 + (runV - 5);
  }

  // Rule 2: 2x2 blocks
  for (let r = 0; r < s - 1; r += 1) {
    for (let c = 0; c < s - 1; c += 1) {
      const v = mat.modules[r][c];
      if (v === mat.modules[r][c + 1] && v === mat.modules[r + 1][c] && v === mat.modules[r + 1][c + 1]) {
        score += 3;
      }
    }
  }

  // Rule 3: 1:1:3:1:1 finder-like ratio (D L DDD L D) with 4 light modules before or after
  const isRule3At = (line, start) => {
    const patOk =
      line[start] === 1 &&
      line[start + 1] === 0 &&
      line[start + 2] === 1 &&
      line[start + 3] === 1 &&
      line[start + 4] === 1 &&
      line[start + 5] === 0 &&
      line[start + 6] === 1;
    if (!patOk) return false;
    const leftLight =
      start >= 4 &&
      line[start - 1] === 0 &&
      line[start - 2] === 0 &&
      line[start - 3] === 0 &&
      line[start - 4] === 0;
    const rightLight =
      start + 10 < s &&
      line[start + 7] === 0 &&
      line[start + 8] === 0 &&
      line[start + 9] === 0 &&
      line[start + 10] === 0;
    return leftLight || rightLight;
  };
  const colBuf = new Uint8Array(s);
  for (let r = 0; r < s; r += 1) {
    for (let i = 0; i < s; i += 1) colBuf[i] = mat.modules[i][r];
    for (let c = 0; c <= s - 7; c += 1) {
      if (isRule3At(mat.modules[r], c)) score += 40;
      if (isRule3At(colBuf, c)) score += 40;
    }
  }

  // Rule 4: dark ratio deviation
  let dark = 0;
  for (let r = 0; r < s; r += 1) {
    for (let c = 0; c < s; c += 1) dark += mat.modules[r][c];
  }
  const pct = (dark * 100) / (s * s);
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/**
 * Encodes `text` as a scannable QR Code SVG markup string (white quiet-zone + crisp dark modules).
 */
export function renderQrCodeSvg(text) {
  const bytes = new TextEncoder().encode(String(text));
  const { version, spec, totalDataBytes, countBits } = selectQrVersion(bytes.length);
  const codewords = buildFinalCodewords(bytes, version, spec, totalDataBytes, countBits);

  const size = version * 4 + 17;
  const base = createEmptyMatrix(size);

  placeFinder(base, 0, 0);
  placeFinder(base, 0, size - 7);
  placeFinder(base, size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    const bit = i % 2 === 0 ? 1 : 0;
    base.reserved[6][i] = 1;
    base.modules[6][i] = bit;
    base.reserved[i][6] = 1;
    base.modules[i][6] = bit;
  }

  const coords = spec.align;
  for (const r of coords) {
    for (const c of coords) {
      if ((r === 6 && c === 6) || (r === 6 && c === size - 7) || (r === size - 7 && c === 6)) {
        continue;
      }
      placeAlignment(base, r, c);
    }
  }

  reserveFormatAndVersion(base, version);

  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    const candidate = applyMask(base, codewords, mask);
    const s = penaltyScore(candidate);
    if (s < bestScore) {
      bestScore = s;
      best = candidate;
    }
  }

  const quiet = 4;
  const viewSize = size + quiet * 2;
  const paths = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (best.modules[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" role="img" aria-label="Authenticator QR code" shape-rendering="crispEdges"><rect width="${viewSize}" height="${viewSize}" fill="#ffffff"/><path d="${paths.join("")}" fill="#18181b"/></svg>`;
}
