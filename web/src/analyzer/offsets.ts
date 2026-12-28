/**
 * Converts between UTF-8 offsets, which the compiler uses, and UTF-16 offsets, which JavaScript
 * uses
 */
export class Text {
  readonly bytes: Uint8Array<ArrayBuffer>;
  private readonly isAscii: boolean;
  /** UTF-8 offset for each UTF-16 offset */
  private byteOffsets?: Uint32Array;
  private lineStarts?: number[];

  constructor(readonly text: string) {
    this.bytes = new TextEncoder().encode(text);
    this.isAscii = this.bytes.length === text.length;
  }

  private offsets(): Uint32Array {
    if (!this.byteOffsets) {
      const offsets = new Uint32Array(this.text.length + 1);
      let byte = 0;
      for (let i = 0; i < this.text.length; i++) {
        offsets[i] = byte;
        const code = this.text.charCodeAt(i);
        if (code < 0x80) byte += 1;
        else if (code < 0x800) byte += 2;
        else if (code >= 0xd800 && code < 0xdc00 && i + 1 < this.text.length) {
          // A surrogate pair is 4 bytes in UTF-8. The offset between its halves is not a valid
          // position, so map it to the start.
          offsets[++i] = byte;
          byte += 4;
        } else byte += 3;
      }
      offsets[this.text.length] = byte;
      this.byteOffsets = offsets;
    }
    return this.byteOffsets;
  }

  toByte(position: number): number {
    return this.isAscii ? position : this.offsets()[Math.min(position, this.text.length)];
  }

  fromByte(byte: number): number {
    if (this.isAscii) return Math.min(byte, this.text.length);
    const offsets = this.offsets();
    let low = 0;
    let high = offsets.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (offsets[middle] < byte) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /**
   * Convert a position as reported in diagnostics. Lines and columns start at 1, and columns are
   * counted in bytes.
   */
  fromLineColumn(line: number, column: number): number {
    if (!this.lineStarts) {
      this.lineStarts = [0];
      for (let i = 0; i < this.bytes.length; i++) {
        if (this.bytes[i] === 10) this.lineStarts.push(i + 1);
      }
    }
    const start = this.lineStarts[Math.min(line, this.lineStarts.length) - 1] ?? 0;
    return this.fromByte(Math.min(start + column - 1, this.bytes.length));
  }
}
