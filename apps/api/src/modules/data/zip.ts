import { createDeflateRaw, crc32 } from "node:zlib";

const LOCAL_HEADER = 0x04034b50;
const DATA_DESCRIPTOR = 0x08074b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_CENTRAL = 0x06054b50;
const VERSION = 20;
// Names are UTF-8, so that a reader never guesses at an old code page. Sizes and checksum follow
// each file instead of preceding it, so a file can be written before it is known in full.
const FLAGS = 0x0800 | 0x0008;
const DEFLATE = 8;

export interface ZipEntry {
  name: string;
  /** The file's bytes, a piece at a time. */
  data: AsyncIterable<Buffer>;
}

/** DOS date and time, the only kind the basic headers hold. Read as local time by archivers. */
function dosTime(date: Date): { time: number; day: number } {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
    day: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** Compresses a stream of pieces off the main thread, yielding output as it comes. */
async function* deflate(
  pieces: AsyncIterable<Buffer>,
  onInput: (piece: Buffer) => void,
): AsyncGenerator<Buffer> {
  const stream = createDeflateRaw();
  const feed = (async () => {
    for await (const piece of pieces) {
      onInput(piece);
      if (!stream.write(piece)) {
        await new Promise<void>((resolve) => stream.once("drain", resolve));
      }
    }
    stream.end();
  })();
  feed.catch((error: unknown) => stream.destroy(error as Error));
  for await (const chunk of stream) yield chunk as Buffer;
  await feed;
}

/**
 * A zip archive written while its files are still being read, so the download starts at once and
 * no file sits in memory whole. Plain zip without the 64-bit extension: a table of one person's
 * data never comes near 4 GB.
 */
export async function* zipFiles(entries: ZipEntry[], now: Date): AsyncGenerator<Buffer> {
  const { time, day } = dosTime(now);
  const central: Buffer[] = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LOCAL_HEADER, 0);
    local.writeUInt16LE(VERSION, 4);
    local.writeUInt16LE(FLAGS, 6);
    local.writeUInt16LE(DEFLATE, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt16LE(nameBytes.length, 26);
    const header = Buffer.concat([local, nameBytes]);
    yield header;

    let crc = 0;
    let size = 0;
    let compressed = 0;
    for await (const chunk of deflate(data, (piece) => {
      crc = crc32(piece, crc);
      size += piece.length;
    })) {
      compressed += chunk.length;
      yield chunk;
    }

    const descriptor = Buffer.alloc(16);
    descriptor.writeUInt32LE(DATA_DESCRIPTOR, 0);
    descriptor.writeUInt32LE(crc, 4);
    descriptor.writeUInt32LE(compressed, 8);
    descriptor.writeUInt32LE(size, 12);
    yield descriptor;

    const record = Buffer.alloc(46);
    record.writeUInt32LE(CENTRAL_HEADER, 0);
    record.writeUInt16LE(VERSION, 4);
    record.writeUInt16LE(VERSION, 6);
    record.writeUInt16LE(FLAGS, 8);
    record.writeUInt16LE(DEFLATE, 10);
    record.writeUInt16LE(time, 12);
    record.writeUInt16LE(day, 14);
    record.writeUInt32LE(crc, 16);
    record.writeUInt32LE(compressed, 20);
    record.writeUInt32LE(size, 24);
    record.writeUInt16LE(nameBytes.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, nameBytes);
    offset += header.length + compressed + descriptor.length;
  }

  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(END_OF_CENTRAL, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  yield directory;
  yield end;
}
