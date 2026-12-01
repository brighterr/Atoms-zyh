import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlobNotFoundError, BlobPreconditionFailedError, get, head, put } from '@vercel/blob';
import { HttpError } from './http.js';

const dataDir = process.env.ATOMS_DATA_DIR || fileURLToPath(new URL('../.data/', import.meta.url));
const blobName = id => 'apps/' + id + '.json';
const digest = value => createHash('sha256').update(value).digest();

function usingBlob() {
  if (process.env.BLOB_READ_WRITE_TOKEN) return true;
  if (process.env.BLOB_STORE_ID && (process.env.VERCEL || process.env.VERCEL_OIDC_TOKEN)) return true;
  if (process.env.VERCEL) throw new HttpError(503, '服务端尚未连接专用 Vercel Blob 存储。');
  return false;
}

async function readRecord(id) {
  if (usingBlob()) {
    try {
      const result = await get(blobName(id), { access: 'private', useCache: false });
      if (!result) return null;
      return { data: await new Response(result.stream).json() };
    } catch (error) {
      if (error instanceof BlobNotFoundError) return null;
      throw new HttpError(503, '暂时无法读取发布存储，请检查 Vercel Blob 连接。');
    }
  }
  try {
    return { data: JSON.parse(await readFile(join(dataDir, id + '.json'), 'utf8')) };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

export async function readApp(id) {
  const record = await readRecord(id);
  if (!record) throw new HttpError(404, '找不到这个已发布的应用。');
  const { projectId, title, html } = record.data;
  return { projectId, title, html };
}

export async function publishApp(projectId, title, html, editToken) {
  if (editToken != null && (typeof editToken !== 'string' || !/^[\w-]{24,128}$/.test(editToken))) {
    throw new HttpError(400, '无效的编辑凭证。');
  }
  const existing = await readRecord(projectId);
  const token = editToken || randomBytes(32).toString('base64url');
  const hash = digest(token);
  if (existing && !timingSafeEqual(Buffer.from(existing.data.ownerHash, 'hex'), hash)) {
    throw new HttpError(403, '只有发布这个项目的浏览器可以更新它。');
  }
  const encoded = JSON.stringify({ projectId, title, html, ownerHash: hash.toString('hex') });
  if (usingBlob()) {
    try {
      const pathname = blobName(projectId);
      // Use the storage object's ETag for conditional writes; the served response may be encoded.
      const condition = existing ? { ifMatch: (await head(pathname)).etag } : { allowOverwrite: false };
      await put(pathname, encoded, {
        access: 'private', contentType: 'application/json', addRandomSuffix: false,
        ...condition
      });
    } catch (error) {
      if (error instanceof BlobPreconditionFailedError || /already exists/i.test(error.message)) {
        throw new HttpError(409, '另一个发布请求刚刚完成，请重试。');
      }
      throw new HttpError(503, '暂时无法写入发布存储，请检查 Vercel Blob 连接。');
    }
  } else {
    await mkdir(dataDir, { recursive: true });
    const path = join(dataDir, projectId + '.json');
    const temporary = join(dataDir, randomUUID() + '.tmp');
    try {
      await writeFile(temporary, encoded, { flag: 'wx', mode: 0o600 });
      if (existing) await rename(temporary, path);
      else await link(temporary, path);
    } catch (error) {
      if (error.code === 'EEXIST') throw new HttpError(409, '另一个发布请求刚刚完成，请重试。');
      throw error;
    } finally {
      await rm(temporary, { force: true });
    }
  }
  return { url: '/apps/' + projectId, editToken: token };
}
