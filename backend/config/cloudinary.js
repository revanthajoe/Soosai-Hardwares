/**
 * Cloudinary Configuration
 * Handles cloud-based image storage
 */

const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

/**
 * Upload a buffer to Cloudinary
 * @param {Buffer} fileBuffer - The image file buffer
 * @param {object} options - Upload options
 * @returns {Promise<object>} Cloudinary upload result
 */
const uploadToCloudinary = (fileBuffer, options = {}) => {
  return new Promise((resolve, reject) => {
    const resourceType = options.resource_type || 'image';
    const uploadOptions = {
      folder: options.folder || 'soosai-hardwares/products',
      resource_type: resourceType,
      ...(resourceType === 'image'
        ? {
            transformation: [
              { width: 800, height: 800, crop: 'limit' },
              { quality: 'auto:good' },
              { fetch_format: 'auto' },
            ],
          }
        : {}),
      ...options,
    };

    const stream = cloudinary.uploader.upload_stream(
      uploadOptions,
      (error, result) => {
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      }
    );

    stream.end(fileBuffer);
  });
};

/**
 * Delete an image from Cloudinary by its public_id
 * @param {string} publicId - The public ID of the image
 * @returns {Promise<object>} Cloudinary deletion result
 */
const deleteFromCloudinary = async (publicId, resourceType = 'image') => {
  if (!publicId) return null;
  return cloudinary.uploader.destroy(publicId, { resource_type: resourceType });
};

/**
 * Extract public_id from a Cloudinary URL
 * @param {string} url - The Cloudinary image URL
 * @returns {string|null} The public_id or null
 */
const getPublicIdFromUrl = (url) => {
  if (!url || typeof url !== 'string' || !url.includes('cloudinary')) return null;

  try {
    // URL format:
    //   https://res.cloudinary.com/<cloud>/<image|video>/upload/[transforms/][v123/]folder/name.ext
    const parts = url.split('?')[0].split('#')[0].split('/upload/');
    if (parts.length < 2) return null;

    const segments = parts.slice(1).join('/upload/').split('/').filter(Boolean);

    // Everything up to and including the version segment is delivery
    // metadata (transformation chain + version), not part of the public id.
    const versionIdx = segments.findIndex((s) => /^v\d+$/.test(s));
    let start = 0;
    if (versionIdx !== -1) {
      start = versionIdx + 1;
    } else {
      // No version: still skip leading transformation segments such as
      // "c_limit,w_800" or "f_auto" (they contain a comma or look like k_v).
      while (start < segments.length - 1 && /^([a-z]{1,3}_[^/]*|[^/]*,[^/]*)$/.test(segments[start])) {
        start++;
      }
    }

    const idSegments = segments.slice(start);
    if (idSegments.length === 0) return null;

    // Remove the file extension from the last segment only.
    const last = idSegments.length - 1;
    idSegments[last] = idSegments[last].replace(/\.[^.]+$/, '');

    return decodeURIComponent(idSegments.join('/')) || null;
  } catch {
    return null;
  }
};

module.exports = {
  cloudinary,
  uploadToCloudinary,
  deleteFromCloudinary,
  getPublicIdFromUrl,
};
