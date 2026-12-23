/**
 * Writes a looping GIF89a, one frame at a time.
 *
 * Every frame gets its own colors, chosen only from the pixels that changed since they were last
 * painted. Unchanged pixels are left transparent, which is what keeps the file small. The palette
 * comes from Xiaolin Wu's variance method ("Efficient Statistical Computations for Optimal Color
 * Quantization", Graphics Gems II, 1991).
 */

/** Colors per frame. The 256th index marks a pixel that stays as it was. */
const MAX_COLORS = 255;
/** 32 steps per channel, plus an empty border so a running total can look one step back. */
const SIDE = 33;
const CELLS = SIDE * SIDE * SIDE;
const HASH_SIZE = 16_384;
const MAX_CODE = 4_096;

interface ColorBox {
  r0: number;
  r1: number;
  g0: number;
  g1: number;
  b0: number;
  b1: number;
  spread: number;
}

export class GifEncoder {
  readonly #width: number;
  readonly #height: number;
  /** How far a channel may drift from what's on screen before the pixel is painted again. */
  readonly #tolerance: number;
  #out = new Uint8Array(256 * 1024);
  #length = 0;
  /** The source color each pixel had when it was last painted. */
  readonly #painted: Uint8Array;
  readonly #indexes: Uint8Array;
  readonly #count = new Float64Array(CELLS);
  readonly #red = new Float64Array(CELLS);
  readonly #green = new Float64Array(CELLS);
  readonly #blue = new Float64Array(CELLS);
  readonly #square = new Float64Array(CELLS);
  readonly #slot = new Uint8Array(CELLS);
  readonly #hashKeys = new Int32Array(HASH_SIZE);
  readonly #hashCodes = new Uint16Array(HASH_SIZE);
  /** Where the last frame's delay goes, once the next frame says how long it lasted. */
  #delayAt = -1;
  #shownAt = 0;

  constructor(width: number, height: number, tolerance = 6) {
    this.#width = width;
    this.#height = height;
    this.#tolerance = tolerance;
    this.#painted = new Uint8Array(width * height * 3);
    this.#indexes = new Uint8Array(width * height);
    this.#text("GIF89a");
    this.#u16(width);
    this.#u16(height);
    // No shared palette, no background color, square pixels.
    this.#bytes(0x70, 0, 0);
    // Netscape's extension with a count of 0: repeat forever.
    this.#bytes(0x21, 0xff, 11);
    this.#text("NETSCAPE2.0");
    this.#bytes(3, 1, 0, 0, 0);
  }

  get byteLength(): number {
    return this.#length;
  }

  /** `start` is when the frame appears, in hundredths of a second, the only unit a GIF has. */
  addFrame(rgba: Uint8ClampedArray, start: number): void {
    const width = this.#width;
    const first = this.#delayAt < 0;
    const painted = this.#painted;
    const indexes = this.#indexes;
    const tolerance = this.#tolerance;
    this.#count.fill(0);
    this.#red.fill(0);
    this.#green.fill(0);
    this.#blue.fill(0);
    this.#square.fill(0);
    let left = width;
    let right = -1;
    let top = this.#height;
    let bottom = -1;
    for (let y = 0, pixel = 0; y < this.#height; y += 1) {
      for (let x = 0; x < width; x += 1, pixel += 1) {
        const r = rgba[pixel * 4]!;
        const g = rgba[pixel * 4 + 1]!;
        const b = rgba[pixel * 4 + 2]!;
        const at = pixel * 3;
        if (
          !first &&
          Math.abs(r - painted[at]!) <= tolerance &&
          Math.abs(g - painted[at + 1]!) <= tolerance &&
          Math.abs(b - painted[at + 2]!) <= tolerance
        ) {
          indexes[pixel] = 0;
          continue;
        }
        painted[at] = r;
        painted[at + 1] = g;
        painted[at + 2] = b;
        indexes[pixel] = 1;
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        bottom = y;
        const cell = ((r >> 3) + 1) * SIDE * SIDE + ((g >> 3) + 1) * SIDE + (b >> 3) + 1;
        this.#count[cell]! += 1;
        this.#red[cell]! += r;
        this.#green[cell]! += g;
        this.#blue[cell]! += b;
        this.#square[cell]! += r * r + g * g + b * b;
      }
    }
    // Nothing moved: the frame before simply stays up longer.
    if (right < 0) return;
    if (!first) this.#setDelay(start);

    const palette = this.#choosePalette();
    const colors = palette.length / 3;
    // The palette's size is a power of two with room for the "unchanged" index.
    const bits = Math.max(2, 32 - Math.clz32(colors));
    const boxWidth = right - left + 1;
    const boxHeight = bottom - top + 1;
    let packed = 0;
    for (let y = top; y <= bottom; y += 1) {
      for (let pixel = y * width + left, end = pixel + boxWidth; pixel < end; pixel += 1) {
        // Packed to the front of the same buffer. It can't overtake the pixel being read.
        indexes[packed++] = indexes[pixel] === 0
          ? colors
          : this.#slot[
            ((painted[pixel * 3]! >> 3) + 1) * SIDE * SIDE +
            ((painted[pixel * 3 + 1]! >> 3) + 1) * SIDE +
            (painted[pixel * 3 + 2]! >> 3) + 1
          ]!;
      }
    }

    // Graphic control: leave the picture in place afterwards, and one index is transparent.
    this.#bytes(0x21, 0xf9, 4, 0x05);
    this.#delayAt = this.#length;
    this.#shownAt = start;
    this.#u16(0);
    this.#bytes(colors, 0);
    this.#bytes(0x2c);
    this.#u16(left);
    this.#u16(top);
    this.#u16(boxWidth);
    this.#u16(boxHeight);
    this.#bytes(0x80 | (bits - 1));
    this.#reserve(3 << bits);
    this.#out.fill(0, this.#length, this.#length + (3 << bits));
    this.#out.set(palette, this.#length);
    this.#length += 3 << bits;
    this.#compress(indexes, packed, bits);
  }

  /** Closes the file. `end` is when the last frame gives way to the first again. */
  finish(end: number): Uint8Array {
    if (this.#delayAt < 0) throw new Error("A GIF needs at least one frame.");
    this.#setDelay(end);
    this.#bytes(0x3b);
    return this.#out.slice(0, this.#length);
  }

  #setDelay(end: number): void {
    const delay = Math.max(1, Math.min(0xffff, end - this.#shownAt));
    this.#out[this.#delayAt] = delay & 0xff;
    this.#out[this.#delayAt + 1] = delay >> 8;
  }

  /** Splits the colors in use into boxes, always the one with the widest spread next. */
  #choosePalette(): Uint8Array {
    this.#accumulate();
    const whole: ColorBox = { r0: 0, r1: 32, g0: 0, g1: 32, b0: 0, b1: 32, spread: 0 };
    whole.spread = this.#spread(whole);
    const list = [whole];
    while (list.length < MAX_COLORS) {
      let widest = 0;
      for (let index = 1; index < list.length; index += 1) {
        if (list[index]!.spread > list[widest]!.spread) widest = index;
      }
      const box = list[widest]!;
      if (box.spread <= 0) break;
      const half = this.#split(box);
      if (half) list.push(half);
      else box.spread = 0;
    }
    const palette = new Uint8Array(list.length * 3);
    list.forEach((box, index) => {
      const count = Math.max(1, sum(this.#count, box));
      palette[index * 3] = Math.round(sum(this.#red, box) / count);
      palette[index * 3 + 1] = Math.round(sum(this.#green, box) / count);
      palette[index * 3 + 2] = Math.round(sum(this.#blue, box) / count);
      for (let r = box.r0 + 1; r <= box.r1; r += 1) {
        for (let g = box.g0 + 1; g <= box.g1; g += 1) {
          const row = r * SIDE * SIDE + g * SIDE;
          this.#slot.fill(index, row + box.b0 + 1, row + box.b1 + 1);
        }
      }
    });
    return palette;
  }

  /** Turns the counts into running totals, so any box can be summed from its eight corners. */
  #accumulate(): void {
    for (const table of [this.#count, this.#red, this.#green, this.#blue, this.#square]) {
      for (let r = 1; r < SIDE; r += 1) {
        for (let g = 1; g < SIDE; g += 1) {
          let line = 0;
          for (let b = 1; b < SIDE; b += 1) {
            const at = r * SIDE * SIDE + g * SIDE + b;
            line += table[at]!;
            table[at] = line + table[at - SIDE]! + table[at - SIDE * SIDE]! - table[at - SIDE * SIDE - SIDE]!;
          }
        }
      }
    }
  }

  #spread(box: ColorBox): number {
    // A box one step wide can't be split, whatever is in it.
    if ((box.r1 - box.r0) * (box.g1 - box.g0) * (box.b1 - box.b0) <= 1) return 0;
    const count = sum(this.#count, box);
    return count === 0 ? 0 : sum(this.#square, box) - this.#weight(box, count);
  }

  /** The squared length of the box's mean color, times its pixels. Splitting tries to raise it. */
  #weight(box: ColorBox, count: number): number {
    const r = sum(this.#red, box);
    const g = sum(this.#green, box);
    const b = sum(this.#blue, box);
    return (r * r + g * g + b * b) / count;
  }

  /** Cuts `box` where it helps most, and returns the part cut off. */
  #split(box: ColorBox): ColorBox | null {
    let best = 0;
    let bestHalves: [ColorBox, ColorBox] | null = null;
    for (const [low, high] of [["r0", "r1"], ["g0", "g1"], ["b0", "b1"]] as const) {
      for (let cut = box[low] + 1; cut < box[high]; cut += 1) {
        const one = { ...box, [high]: cut };
        const two = { ...box, [low]: cut };
        const oneCount = sum(this.#count, one);
        const twoCount = sum(this.#count, two);
        if (oneCount === 0 || twoCount === 0) continue;
        const gain = this.#weight(one, oneCount) + this.#weight(two, twoCount);
        if (gain > best) {
          best = gain;
          bestHalves = [one, two];
        }
      }
    }
    if (!bestHalves) return null;
    const [kept, cutOff] = bestHalves;
    Object.assign(box, kept);
    box.spread = this.#spread(box);
    cutOff.spread = this.#spread(cutOff);
    return cutOff;
  }

  /** GIF's own LZW: codes grow from `bits + 1` to 12 bits, then the table starts over. */
  #compress(indexes: Uint8Array, count: number, bits: number): void {
    const keys = this.#hashKeys;
    const codes = this.#hashCodes;
    const clear = 1 << bits;
    this.#bytes(bits);
    let next = clear + 2;
    let width = bits + 1;
    let held = 0;
    let heldBits = 0;
    let blockAt = -1;
    const flush = (value: number): void => {
      if (blockAt < 0) {
        this.#reserve(256);
        blockAt = this.#length;
        this.#length += 1;
      }
      this.#out[this.#length++] = value;
      if (this.#length - blockAt === 256) {
        this.#out[blockAt] = 255;
        blockAt = -1;
      }
    };
    const emit = (code: number): void => {
      held |= code << heldBits;
      heldBits += width;
      while (heldBits >= 8) {
        flush(held & 0xff);
        held >>>= 8;
        heldBits -= 8;
      }
    };
    keys.fill(-1);
    emit(clear);
    let prefix = indexes[0]!;
    for (let at = 1; at < count; at += 1) {
      const value = indexes[at]!;
      const key = (prefix << 8) | value;
      let slot = Math.imul(key, 0x9e3779b1) >>> 18;
      while (keys[slot] !== key && keys[slot] !== -1) slot = (slot + 1) & (HASH_SIZE - 1);
      if (keys[slot] === key) {
        prefix = codes[slot]!;
        continue;
      }
      emit(prefix);
      prefix = value;
      if (next === MAX_CODE) {
        emit(clear);
        keys.fill(-1);
        next = clear + 2;
        width = bits + 1;
        continue;
      }
      // The reader learns each code one step late, so the width grows one code late too.
      if (next === 1 << width) width += 1;
      keys[slot] = key;
      codes[slot] = next++;
    }
    emit(prefix);
    if (next === 1 << width && width < 12) width += 1;
    emit(clear + 1);
    if (heldBits > 0) flush(held & 0xff);
    if (blockAt >= 0) this.#out[blockAt] = this.#length - blockAt - 1;
    this.#bytes(0);
  }

  #reserve(extra: number): void {
    if (this.#length + extra <= this.#out.length) return;
    const grown = new Uint8Array(Math.max(this.#out.length * 2, this.#length + extra));
    grown.set(this.#out.subarray(0, this.#length));
    this.#out = grown;
  }

  #bytes(...values: number[]): void {
    this.#reserve(values.length);
    for (const value of values) this.#out[this.#length++] = value;
  }

  #u16(value: number): void {
    this.#bytes(value & 0xff, value >> 8);
  }

  #text(value: string): void {
    this.#bytes(...[...value].map((letter) => letter.charCodeAt(0)));
  }
}

/** The total inside a box, from the running totals at its corners. */
function sum(table: Float64Array, box: ColorBox): number {
  const r0 = box.r0 * SIDE * SIDE;
  const r1 = box.r1 * SIDE * SIDE;
  const g0 = box.g0 * SIDE;
  const g1 = box.g1 * SIDE;
  return (
    table[r1 + g1 + box.b1]! - table[r1 + g1 + box.b0]! -
    table[r1 + g0 + box.b1]! + table[r1 + g0 + box.b0]! -
    table[r0 + g1 + box.b1]! + table[r0 + g1 + box.b0]! +
    table[r0 + g0 + box.b1]! - table[r0 + g0 + box.b0]!
  );
}
