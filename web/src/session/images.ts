import type { Limits } from "../limits";
export const MiB = 1024 * 1024;
const unsupported = "仅支持静态 JPEG、PNG 和 WebP，可改用普通文件发送";

function dimensions(w: number, h: number) {
  if (!w || !h || w * h > 12_000_000)
    throw Error("图片尺寸无效或超过 1200 万像素，可改用普通文件发送");
}

// Skip payloads by their declared lengths. Cache a bounded window even with large EXIF blocks.
export async function inspectImage(file: Blob, valid: () => boolean) {
  if (!file.size || file.size > 25 * MiB)
    throw Error("请选择不超过 25 MiB 的非空文件");
  let start = -1;
  let view = new DataView(new ArrayBuffer(0));
  async function read(offset: number, size: number) {
    if (!valid() || offset + size > file.size) throw Error(unsupported);
    if (
      start < 0 ||
      offset < start ||
      offset + size > start + view.byteLength
    ) {
      view = new DataView(
        await file.slice(offset, offset + 32768).arrayBuffer(),
      );
      start = offset;
    }
    return new DataView(view.buffer, offset - start, size);
  }
  const h = await read(0, 12);
  if (h.getUint32(0) === 0x89504e47 && h.getUint32(4) === 0x0d0a1a0a) {
    const header = await read(8, 25);
    if (header.getUint32(0) !== 13 || header.getUint32(4) !== 0x49484452)
      throw Error(unsupported);
    dimensions(header.getUint32(8), header.getUint32(12));
    for (let p = 33, n = 0; n < 4096; n++) {
      const chunk = await read(p, 8);
      const type = chunk.getUint32(4);
      if ([0x6163544c, 0x6663544c, 0x66644154, 0x49484452].includes(type))
        throw Error(unsupported);
      p += 12 + chunk.getUint32(0);
      if (type === 0x49454e44 && p === file.size) return "image/png";
    }
  }
  if (h.getUint16(0) === 0xffd8) {
    let frame = false;
    for (let p = 2, n = 0; n < 1024; n++) {
      const m = await read(p, 4);
      if (m.getUint8(0) !== 255 || m.getUint16(2) < 2) throw Error(unsupported);
      const type = m.getUint8(1);
      if (type === 0xe2 && (await read(p + 4, 4)).getUint32(0) === 0x4d504600)
        throw Error(unsupported);
      if (type >= 0xc0 && type <= 0xc2) {
        if (frame) throw Error(unsupported);
        const size = await read(p + 5, 4);
        dimensions(size.getUint16(2), size.getUint16(0));
        frame = true;
      }
      if (type === 0xda && frame) return "image/jpeg";
      p += 2 + m.getUint16(2);
    }
  }
  if (
    h.getUint32(0) === 0x52494646 &&
    h.getUint32(8) === 0x57454250 &&
    h.getUint32(4, true) + 8 === file.size
  ) {
    let frame = false;
    let p = 12;
    for (let n = 0; p < file.size && n < 1024; n++) {
      const chunk = await read(p, 8);
      const size = chunk.getUint32(4, true);
      const type = chunk.getUint32(0);
      if (type === 0x414e494d || type === 0x414e4d46) throw Error(unsupported);
      if (type === 0x56503858) {
        const x = await read(p + 8, 10);
        if (p !== 12 || x.getUint8(0) & 2) throw Error(unsupported);
        dimensions(
          1 + (x.getUint32(3, true) >>> 8),
          1 + (x.getUint32(6, true) >>> 8),
        );
      }
      if (type === 0x56503820 || type === 0x5650384c) {
        if (frame) throw Error(unsupported);
        frame = true;
        if (type === 0x56503820) {
          const x = await read(p + 14, 4);
          dimensions(
            x.getUint16(0, true) & 16383,
            x.getUint16(2, true) & 16383,
          );
        } else {
          const x = (await read(p + 9, 4)).getUint32(0, true);
          dimensions(1 + (x & 16383), 1 + ((x >>> 14) & 16383));
        }
      }
      p += size + 8 + (size % 2);
    }
    if (frame && p === file.size) return "image/webp";
  }
  throw Error(unsupported);
}

export async function decode(file: Blob, valid: () => boolean) {
  const mime = await inspectImage(file, valid);
  if (!valid()) throw Error(unsupported);
  const bitmap = await createImageBitmap(file.slice(0, file.size, mime), {
    imageOrientation: "from-image",
  });
  if (!valid() || bitmap.width * bitmap.height > 12_000_000) {
    bitmap.close();
    throw Error(unsupported);
  }
  return { bitmap, mime };
}

export async function encodeImage(
  file: File,
  valid: () => boolean,
  limits: Limits,
) {
  const { bitmap, mime } = await decode(file, valid);
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { colorSpace: "srgb" });
  const target = limits.targetKiB * 1024;
  const max = limits.imageMiB * MiB;
  let scale = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
  let best: Blob | undefined;
  let type = mime;
  try {
    if (!context) throw Error(unsupported);
    for (const quality of [0.86, 0.81, 0.76, 0.72, 0.68]) {
      if (!valid()) throw Error(unsupported);
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, type, quality),
      );
      if (
        !valid() ||
        !blob?.size ||
        !["image/png", "image/jpeg", "image/webp"].includes(blob.type)
      )
        throw Error(unsupported);
      if (!best || blob.size < best.size) best = blob;
      if (blob.size <= target) break;
      // Keep small PNGs lossless. Try WebP at the same resolution before shrinking.
      // Browsers without WebP encoding return PNG, which also preserves alpha.
      if (type === "image/png") {
        type = "image/webp";
        continue;
      }
      scale *= Math.max(0.55, Math.min(0.9, Math.sqrt(target / blob.size)));
    }
    if (!best || best.size > max)
      throw Error(
        `图片处理后仍超过 ${limits.imageMiB} MiB，请改用普通文件发送`,
      );
    const ext = best.type === "image/jpeg" ? "jpg" : best.type.slice(6);
    const name = file.name.replace(/\.[^.]*$/, "") + "." + ext;
    return { file: new File([best], name, { type: best.type }) };
  } finally {
    bitmap.close();
    canvas.width = canvas.height = 0;
  }
}
