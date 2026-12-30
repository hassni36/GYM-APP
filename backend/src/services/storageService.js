const crypto = require('crypto');
const { env } = require('../config/env');
const { getServiceAccountAccessToken } = require('../config/db');
const { AppError } = require('../middleware/errorHandler');

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

let customStorageHandlerForTesting = null;

function setStorageHandlerForTesting(handler) {
  customStorageHandlerForTesting = handler;
}

function validateAndDecodeImage({ base64Data, mimeType }) {
  const normalizedMime = String(mimeType || '').toLowerCase().trim();
  const ext = ALLOWED_MIME_EXT[normalizedMime];
  if (!ext) {
    throw new AppError('Unsupported image format. Only JPEG, PNG, and WEBP are allowed.', 400);
  }

  const cleaned = String(base64Data || '').replace(/^data:image\/[a-zA-Z+]+;base64,/, '').trim();
  if (!cleaned) {
    throw new AppError('Image payload is empty.', 400);
  }

  const buffer = Buffer.from(cleaned, 'base64');
  if (!buffer.length || buffer.length > MAX_IMAGE_BYTES) {
    throw new AppError('Image size must be greater than 0 and at most 2 MB.', 400);
  }

  // Magic-byte validation to guard against spoofed Content-Types
  const isJpg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isPng =
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isWebp =
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (!isJpg && !isPng && !isWebp) {
    throw new AppError('Invalid image file signature.', 400);
  }

  return { buffer, ext, mimeType: normalizedMime === 'image/jpg' ? 'image/jpeg' : normalizedMime };
}

async function resolveBucketCandidates(accessToken, projectId) {
  if (env.firebase.storageBucket) {
    return [env.firebase.storageBucket.replace(/^gs:\/\//, '').trim()];
  }
  const pid = env.firebase.projectId || projectId;
  if (!pid) return [];
  const candidates = [`${pid}.firebasestorage.app`, `${pid}.appspot.com`];
  for (const bucket of candidates) {
    const check = await fetch(`https://storage.googleapis.com/storage/v1/b/${bucket}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (check.ok) return [bucket];
  }
  return [];
}

async function uploadImageToStorage({ base64Data, mimeType, folder, entityId }) {
  const { buffer, ext, mimeType: safeMime } = validateAndDecodeImage({ base64Data, mimeType });
  const safeFolder = String(folder || 'uploads').replace(/[^a-zA-Z0-9_-]/g, '');
  const safeEntity = String(entityId || 'item').replace(/[^a-zA-Z0-9_-]/g, '');
  const objectPath = `${safeFolder}/${safeEntity}/${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const downloadToken = crypto.randomUUID();

  if (customStorageHandlerForTesting?.upload) {
    return customStorageHandlerForTesting.upload({ objectPath, mimeType: safeMime, size: buffer.length, downloadToken });
  }

  let accessToken;
  let projectId;
  try {
    ({ accessToken, projectId } = await getServiceAccountAccessToken(
      'https://www.googleapis.com/auth/devstorage.read_write'
    ));
  } catch {
    throw new AppError('Firebase Cloud Storage credentials are not configured on the server.', 503);
  }

  const buckets = await resolveBucketCandidates(accessToken, projectId);
  if (buckets.length === 0) {
    throw new AppError(
      'Firebase Storage bucket is not initialized. Enable Storage in Firebase Console and set FIREBASE_STORAGE_BUCKET.',
      503
    );
  }

  const bucket = buckets[0];
  const uploadUrl =
    `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(bucket)}/o` +
    `?uploadType=media&name=${encodeURIComponent(objectPath)}`;

  const uploadRes = await fetch(uploadUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': safeMime,
      'Content-Length': String(buffer.length),
    },
    body: buffer,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new AppError(`Cloud storage upload failed (${uploadRes.status}): ${errText.slice(0, 140)}`, 502);
  }

  // Attach Firebase download token metadata so URL stays private-write / tokened-read
  const metaUrl = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(bucket)}/o/${encodeURIComponent(objectPath)}`;
  await fetch(metaUrl, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      metadata: {
        firebaseStorageDownloadTokens: downloadToken,
      },
    }),
  });

  const url =
    `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(objectPath)}` +
    `?alt=media&token=${downloadToken}`;

  return {
    url,
    storagePath: objectPath,
    bucket,
    size: buffer.length,
    mimeType: safeMime,
  };
}

async function deleteImageFromStorage(storagePath) {
  if (!storagePath) return false;
  if (customStorageHandlerForTesting?.remove) {
    return customStorageHandlerForTesting.remove(storagePath);
  }

  try {
    const { accessToken, projectId } = await getServiceAccountAccessToken(
      'https://www.googleapis.com/auth/devstorage.read_write'
    );
    const buckets = await resolveBucketCandidates(accessToken, projectId);
    if (buckets.length === 0) return false;

    const url = `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(
      buckets[0]
    )}/o/${encodeURIComponent(storagePath)}`;
    const res = await fetch(url, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

module.exports = {
  MAX_IMAGE_BYTES,
  validateAndDecodeImage,
  uploadImageToStorage,
  deleteImageFromStorage,
  setStorageHandlerForTesting,
};
