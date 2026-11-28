import sharp from "sharp";
import { AppError } from "./errors.js";

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp"]);
const MAX_DIMENSION = 1600;

export interface ProcessedImage {
  buffer: Buffer;
  contentType: "image/webp";
  width: number;
  height: number;
}

/**
 * Every uploaded photo is decoded and re-encoded, which:
 *  - checks the real format from the file's bytes, not the client-supplied
 *    Content-Type or extension (a renamed .exe or an SVG with script is rejected)
 *  - strips EXIF metadata, which often contains the GPS location where the
 *    photo was taken (a privacy problem for students photographing at home)
 *  - applies the EXIF rotation, so photos display the right way up
 *  - caps the size at 1600px and converts to WebP, so pages load fast on phones
 */
export async function processPhoto(input: Buffer): Promise<ProcessedImage> {
  let format: string | undefined;
  try {
    format = (await sharp(input, { limitInputPixels: 40_000_000 }).metadata()).format;
  } catch {
    throw new AppError(400, "INVALID_IMAGE", "File is not a readable image");
  }
  if (!format || !ALLOWED_FORMATS.has(format)) {
    throw new AppError(400, "UNSUPPORTED_FILE_TYPE", "Only JPEG, PNG and WebP images are allowed");
  }

  try {
    const { data, info } = await sharp(input, { limitInputPixels: 40_000_000 })
      .rotate()
      .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    return { buffer: data, contentType: "image/webp", width: info.width, height: info.height };
  } catch {
    throw new AppError(400, "INVALID_IMAGE", "Image could not be processed");
  }
}
