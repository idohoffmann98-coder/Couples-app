// Reads the date a photo was taken from its EXIF data (JPEG), without any library.
// Returns 'YYYY-MM-DD' or null.

function readDateTag(view, tiff, ifdOffset, little, wanted) {
  if (ifdOffset + 2 > view.byteLength) return { date: null, exifIfd: null };
  const count = view.getUint16(ifdOffset, little);
  let date = null;
  let exifIfd = null;
  for (let i = 0; i < count; i++) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > view.byteLength) break;
    const tag = view.getUint16(entry, little);
    if (tag === 0x8769) exifIfd = tiff + view.getUint32(entry + 8, little);
    if (wanted.includes(tag) && !date) {
      const valueOffset = tiff + view.getUint32(entry + 8, little);
      if (valueOffset + 19 <= view.byteLength) {
        let s = '';
        for (let k = 0; k < 19; k++) s += String.fromCharCode(view.getUint8(valueOffset + k));
        const m = s.match(/^(\d{4}):(\d{2}):(\d{2})/);
        if (m && m[1] !== '0000') date = `${m[1]}-${m[2]}-${m[3]}`;
      }
    }
  }
  return { date, exifIfd };
}

export async function photoTakenDate(file) {
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer();
    const view = new DataView(buf);
    if (view.getUint16(0) !== 0xffd8) return null; // not a JPEG
    let offset = 2;
    while (offset + 4 < view.byteLength) {
      const marker = view.getUint16(offset);
      const size = view.getUint16(offset + 2);
      if (marker === 0xffe1 && view.getUint32(offset + 4) === 0x45786966) {
        // "Exif\0\0" then the TIFF header
        const tiff = offset + 10;
        const little = view.getUint16(tiff) === 0x4949;
        const ifd0 = tiff + view.getUint32(tiff + 4, little);
        const first = readDateTag(view, tiff, ifd0, little, [0x0132]);
        if (first.exifIfd) {
          // DateTimeOriginal, then DateTimeDigitized
          const exif = readDateTag(view, tiff, first.exifIfd, little, [0x9003, 0x9004]);
          if (exif.date) return exif.date;
        }
        return first.date;
      }
      if ((marker & 0xff00) !== 0xff00) break;
      offset += 2 + size;
    }
  } catch {
    /* unreadable: no date */
  }
  return null;
}
