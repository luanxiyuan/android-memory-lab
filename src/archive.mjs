// Small ZIP writer for local report bundles. Uses STORE (no compression) and UTF-8 names.
// No shell commands or external archive dependencies are needed at runtime.
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(data) {
  let value = 0xffffffff;
  for (const byte of data) value = crcTable[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}
export function zipReports(files) {
  const entries = Object.entries(files);
  if (entries.length > 65535) throw new Error('Too many ZIP entries');
  const local = [], central = [];
  let offset = 0, centralSize = 0;
  for (const [filename, content] of entries) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) throw new Error('Invalid report filename');
    const name = Buffer.from(filename), data = Buffer.from(content, 'utf8'), crc = crc32(data);
    if (name.length > 65535 || data.length > 0xffffffff || offset > 0xffffffff) throw new Error('ZIP size limit exceeded');
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6);
    header.writeUInt16LE(33, 12); header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(name.length, 26);
    local.push(header, name, data);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x800, 8);
    directory.writeUInt16LE(33, 14); directory.writeUInt32LE(crc, 16);
    directory.writeUInt32LE(data.length, 20); directory.writeUInt32LE(data.length, 24); directory.writeUInt16LE(name.length, 28); directory.writeUInt32LE(offset, 42);
    central.push(directory, name); centralSize += directory.length + name.length;
    offset += header.length + name.length + data.length;
  }
  if (offset + centralSize > 0xffffffff) throw new Error('ZIP size limit exceeded');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
