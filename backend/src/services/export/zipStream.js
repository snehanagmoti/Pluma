// Minimal streaming ZIP writer (enough for EPUB). Each entry is compressed
// on its own and written straight to the output stream, so memory use is
// one entry at a time whatever the size of the book. No ZIP64: archives
// must stay under 4 GB, far above any book.
const zlib = require("zlib");
const { promisify } = require("util");

const deflateRaw = promisify(zlib.deflateRaw);
const UTF8_NAMES = 0x0800;

const dosDateTime = (date = new Date()) => ({
  time: (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2),
  date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
});

const writeAsync = (stream, chunk) => new Promise((resolve, reject) => {
  if (stream.destroyed) return reject(new Error("Output closed"));
  if (stream.write(chunk)) return resolve();
  const onDrain = () => { stream.off("close", onClose); resolve(); };
  const onClose = () => { stream.off("drain", onDrain); reject(new Error("Output closed")); };
  stream.once("drain", onDrain);
  stream.once("close", onClose);
});

const createZipWriter = output => {
  const entries = [];
  let offset = 0;
  const { time, date } = dosDateTime();

  const add = async (name, content, { store = false } = {}) => {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const body = store ? data : await deflateRaw(data, { level: 6 });
    const nameBytes = Buffer.from(name, "utf8");
    const crc = zlib.crc32(data);
    const method = store ? 0 : 8;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(UTF8_NAMES, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(body.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    header.writeUInt16LE(0, 28);
    entries.push({ nameBytes, crc, method, compressed: body.length, size: data.length, offset });
    await writeAsync(output, Buffer.concat([header, nameBytes]));
    await writeAsync(output, body);
    offset += header.length + nameBytes.length + body.length;
  };

  const finish = async () => {
    const start = offset;
    const records = entries.map(entry => {
      const record = Buffer.alloc(46);
      record.writeUInt32LE(0x02014b50, 0);
      record.writeUInt16LE(20, 4);
      record.writeUInt16LE(20, 6);
      record.writeUInt16LE(UTF8_NAMES, 8);
      record.writeUInt16LE(entry.method, 10);
      record.writeUInt16LE(time, 12);
      record.writeUInt16LE(date, 14);
      record.writeUInt32LE(entry.crc, 16);
      record.writeUInt32LE(entry.compressed, 20);
      record.writeUInt32LE(entry.size, 24);
      record.writeUInt16LE(entry.nameBytes.length, 28);
      record.writeUInt32LE(entry.offset, 42);
      return Buffer.concat([record, entry.nameBytes]);
    });
    const directory = Buffer.concat(records);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(entries.length, 8);
    end.writeUInt16LE(entries.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(start, 16);
    await writeAsync(output, Buffer.concat([directory, end]));
    output.end();
  };

  return { add, finish };
};

module.exports = { createZipWriter };
