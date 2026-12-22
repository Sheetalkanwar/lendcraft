import { randomBytes } from 'crypto';
import { Response } from 'express';
import { getMongoDb } from '../../../config/mongo';
import { jsonDb } from '../../../config/json-db';
import { BadRequestError, NotFoundError } from '../../../common/errors/app-error';

export const PRODUCT_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const PRODUCT_IMAGE_PATH = '/api/v1/products/images';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const IMAGES_COLLECTION = 'product_images';
const IMAGE_ID_RE = /^[a-f0-9]{24}$/i;
const IMAGE_REF_RE = /\/api\/v1\/products\/images\/([a-f0-9]{24})/i;
const DATA_URL_RE = /^data:(image\/(?:jpeg|jpg|png|webp|gif));base64,(.+)$/i;

export type UploadedProductImage = {
  id: string;
  url: string;
  fileName: string;
};

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'image.jpg';
}

function extensionOk(name: string): boolean {
  return /\.(jpe?g|png|webp|gif)$/i.test(name);
}

function productImageUrl(id: string): string {
  return `${PRODUCT_IMAGE_PATH}/${id}`;
}

export function extractGridFsImageId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  const fromPath = trimmed.match(IMAGE_REF_RE);
  if (fromPath) return fromPath[1].toLowerCase();
  if (IMAGE_ID_RE.test(trimmed)) return trimmed.toLowerCase();
  return null;
}

function addImageRef(value: unknown, out: Set<string>): void {
  if (typeof value === 'string') {
    const id = extractGridFsImageId(value);
    if (id) out.add(id);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addImageRef(item, out);
  }
}

export function collectProductImageIds(product: unknown): Set<string> {
  const out = new Set<string>();
  if (!product || typeof product !== 'object') return out;
  const p = product as Record<string, unknown>;
  addImageRef(p['image'], out);
  addImageRef(p['galleryImages'], out);
  if (Array.isArray(p['variants'])) {
    for (const v of p['variants']) {
      if (v && typeof v === 'object') {
        const vr = v as Record<string, unknown>;
        addImageRef(vr['image'], out);
        addImageRef(vr['images'], out);
      }
    }
  }
  if (p['wizardData'] && typeof p['wizardData'] === 'object') {
    const w = p['wizardData'] as Record<string, unknown>;
    addImageRef(w['primaryImage'], out);
    addImageRef(w['galleryImages'], out);
    addImageRef(w['variantImages'], out);
  }
  return out;
}

export async function deleteGridFsImage(imageId: string): Promise<void> {
  const id = extractGridFsImageId(imageId);
  if (!id) return;
  const db = await getMongoDb();
  await db.collection(IMAGES_COLLECTION).deleteOne({ _id: id });
}

export async function deleteOrphanedProductImages(
  candidateIds: Iterable<string>,
  excludeProductId?: string,
): Promise<void> {
  const candidates = new Set<string>();
  for (const raw of candidateIds) {
    const id = extractGridFsImageId(raw);
    if (id) candidates.add(id);
  }
  if (candidates.size === 0) return;

  const products = jsonDb.findMany('products') as Array<Record<string, unknown>>;
  for (const prod of products) {
    if (excludeProductId && String(prod['id']) === String(excludeProductId)) continue;
    for (const usedId of collectProductImageIds(prod)) {
      candidates.delete(usedId);
    }
  }

  for (const orphanId of candidates) {
    await deleteGridFsImage(orphanId).catch(() => undefined);
  }
}

async function persistOneImage(value: unknown): Promise<unknown> {
  if (typeof value !== 'string') return value;
  const match = value.trim().match(DATA_URL_RE);
  if (!match) return value;
  const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  const uploaded = await storeProductImage({
    buffer,
    size: buffer.length,
    mimetype: mime,
    originalname: `upload.${mime.split('/')[1] || 'jpg'}`,
  } as Express.Multer.File);
  return uploaded.url;
}

async function persistImageList(value: unknown): Promise<unknown> {
  if (!Array.isArray(value)) return value;
  return Promise.all(value.map((item) => persistOneImage(item)));
}

async function persistVariantImages(value: unknown): Promise<unknown> {
  if (!Array.isArray(value)) return value;
  return Promise.all(
    value.map(async (v) => {
      if (!v || typeof v !== 'object') return v;
      const next = { ...(v as Record<string, unknown>) };
      next['image'] = await persistOneImage(next['image']);
      next['images'] = await persistImageList(next['images']);
      return next;
    }),
  );
}

export async function persistInlineProductImages<T>(data: T): Promise<T> {
  if (!data || typeof data !== 'object') return data;
  const next = { ...(data as Record<string, unknown>) };
  next['image'] = await persistOneImage(next['image']);
  next['galleryImages'] = await persistImageList(next['galleryImages']);
  next['variants'] = await persistVariantImages(next['variants']);

  if (next['wizardData'] && typeof next['wizardData'] === 'object') {
    const wizard = { ...(next['wizardData'] as Record<string, unknown>) };
    wizard['primaryImage'] = await persistOneImage(wizard['primaryImage']);
    wizard['galleryImages'] = await persistImageList(wizard['galleryImages']);
    wizard['variantImages'] = await persistImageList(wizard['variantImages']);
    wizard['variants'] = await persistVariantImages(wizard['variants']);
    next['wizardData'] = wizard;
  }

  return next as T;
}

export async function storeProductImage(
  file: Express.Multer.File | undefined,
): Promise<UploadedProductImage> {
  if (!file?.buffer?.length) {
    throw new BadRequestError('Image file is required.');
  }
  if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
    throw new BadRequestError('Image must be 5MB or smaller.');
  }

  const mime = String(file.mimetype || '');
  const original = sanitizeFileName(file.originalname || 'image.jpg');
  if (!ALLOWED_MIME.has(mime) && !extensionOk(original)) {
    throw new BadRequestError('Image must be JPG, PNG, WEBP, or GIF.');
  }

  const imageId = randomBytes(12).toString('hex');
  const db = await getMongoDb();
  await db.collection(IMAGES_COLLECTION).insertOne({
    _id: imageId,
    id: imageId,
    fileName: original,
    contentType: mime || 'image/jpeg',
    length: file.buffer.length,
    base64: file.buffer.toString('base64'),
    uploadedAt: new Date().toISOString(),
  });

  return {
    id: imageId,
    url: productImageUrl(imageId),
    fileName: original,
  };
}

export async function streamProductImage(
  imageId: string,
  res: Response,
  _widthQuery?: unknown,
): Promise<void> {
  if (!IMAGE_ID_RE.test(imageId)) {
    throw new NotFoundError('Product image not found.');
  }
  const db = await getMongoDb();
  const file = await db.collection(IMAGES_COLLECTION).findOne({ _id: imageId.toLowerCase() });
  if (!file || typeof file['base64'] !== 'string') {
    throw new NotFoundError('Product image not found.');
  }

  const buffer = Buffer.from(file['base64'], 'base64');
  res.setHeader('Content-Type', String(file['contentType'] || 'image/jpeg'));
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Content-Length', String(buffer.length));
  res.end(buffer);
}
