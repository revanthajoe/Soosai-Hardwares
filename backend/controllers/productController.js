/**
 * Product Controller
 * Handles product CRUD operations with validation and error handling
 */

const { Product, Category } = require('../models');
const { logger } = require('../config/logger');
const { deleteFromCloudinary, getPublicIdFromUrl } = require('../config/cloudinary');
const asyncHandler = require('../utils/asyncHandler');
const slugify = require('../utils/slugify');
const { invalidateSitemapCache } = require('./sitemapController');

// Simple in-memory cache to reduce database queries
const cache = new Map();
const CACHE_MAX_ENTRIES = 200;

// Bound the list cache: the key includes user-supplied search text, so without
// a cap anyone could grow this Map indefinitely with random queries.
const cacheSet = (key, data, ttlMs) => {
  const now = Date.now();
  if (cache.size >= CACHE_MAX_ENTRIES) {
    for (const [k, v] of cache) {
      if (v.expiresAt <= now) cache.delete(k);
    }
    // Still full of live entries: drop the oldest insertion.
    if (cache.size >= CACHE_MAX_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
  }
  cache.set(key, { data, expiresAt: now + ttlMs });
};

// Exposed so other controllers (categories) can drop stale list/brand pages.
const clearProductCache = () => cache.clear();

// Upload middleware runs before the controller, so when the controller then
// rejects the request the freshly uploaded asset would be orphaned.
const discardUpload = async (req) => {
  if (!req.cloudinaryPublicId) return;
  try {
    await deleteFromCloudinary(req.cloudinaryPublicId);
  } catch (err) {
    logger.warn(`Failed to discard orphaned upload ${req.cloudinaryPublicId}: ${err.message}`);
  }
};

const parseBool = (value) => value === true || value === 'true';

// Slugs must be non-empty and unique. Names with no ASCII letters/digits
// (e.g. Tamil) slugify to '' so fall back to a generic base, then suffix.
const uniqueSlug = async (name, excludeId = null) => {
  const baseSlug = slugify(name) || 'product';
  let slug = baseSlug;
  let count = 1;
  while (await Product.findOneBySlug(slug, excludeId)) {
    slug = `${baseSlug}-${count}`;
    count++;
  }
  return slug;
};

/**
 * @swagger
 * /api/products:
 *   get:
 *     summary: Get all products
 *     tags: [Products]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *         description: Page number (default 1)
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *         description: Items per page (default 20)
 *       - in: query
 *         name: category
 *         schema:
 *           type: integer
 *         description: Filter by category ID
 *       - in: query
 *         name: brand
 *         schema:
 *           type: string
 *         description: Filter by brand
 *       - in: query
 *         name: q
 *         schema:
 *           type: string
 *         description: Search query (searches in name)
 *       - in: query
 *         name: featured
 *         schema:
 *           type: boolean
 *         description: Filter featured products
 *     responses:
 *       200:
 *         description: Products list
 *       500:
 *         description: Server error
 */
const getProducts = asyncHandler(async (req, res) => {
  const { category, brand, q, featured, sortBy, page = 1, limit = 20, activeOnly } = req.query;

  logger.debug('Fetching products', { category, brand, q, featured, page, limit });

  // Validate pagination
  const pageNum = Math.max(1, parseInt(page) || 1);
  const limitNum = Math.min(200, Math.max(1, parseInt(limit) || 20));
  // Public storefront only ever sees active products; the admin dashboard
  // passes activeOnly=false to also manage drafts/hidden products.
  const activeOnlyFlag = activeOnly !== 'false';

  // Category filter validation
  if (category) {
    const categoryId = parseInt(category);
    if (isNaN(categoryId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid category ID',
        statusCode: 400,
      });
    }
  }

  const cacheKey = `products_${category}_${brand}_${q}_${featured}_${sortBy}_${pageNum}_${limitNum}_${activeOnlyFlag}`;
  if (cache.has(cacheKey)) {
    const cachedData = cache.get(cacheKey);
    if (cachedData.expiresAt > Date.now()) {
      return res.status(200).json(cachedData.data);
    }
    cache.delete(cacheKey);
  }

  const { rows, count } = await Product.findAll({
    category,
    brand,
    q,
    featured,
    sortBy,
    activeOnly: activeOnlyFlag,
    page: pageNum,
    limit: limitNum,
  });

  const responseData = {
    success: true,
    data: rows,
    pagination: {
      total: count,
      page: pageNum,
      limit: limitNum,
      pages: Math.ceil(count / limitNum),
    },
  };

  cacheSet(cacheKey, responseData, 30000); // Cache for 30 seconds

  res.status(200).json(responseData);
});

/**
 * @swagger
 * /api/products/brands:
 *   get:
 *     summary: Get all unique brands
 *     tags: [Products]
 *     responses:
 *       200:
 *         description: List of brands
 */
const getBrands = asyncHandler(async (req, res) => {
  const cacheKey = 'all_brands';
  if (cache.has(cacheKey)) {
    const cachedData = cache.get(cacheKey);
    if (cachedData.expiresAt > Date.now()) {
      return res.status(200).json(cachedData.data);
    }
    cache.delete(cacheKey);
  }

  const brands = await Product.getBrands();

  const responseData = {
    success: true,
    data: brands,
  };

  cacheSet(cacheKey, responseData, 300000); // Cache for 5 minutes

  res.status(200).json(responseData);
});

/**
 * @swagger
 * /api/products/{id}:
 *   get:
 *     summary: Get product by ID
 *     tags: [Products]
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Product details
 *       404:
 *         description: Product not found
 */
const getProductById = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const productId = parseInt(id);
  if (isNaN(productId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID',
      statusCode: 400,
    });
  }

  const product = await Product.findById(productId);

  if (!product || !product.isActive) {
    logger.warn(`Product not found: ${productId}`);
    return res.status(404).json({
      success: false,
      message: 'Product not found',
      statusCode: 404,
    });
  }

  res.status(200).json({
    success: true,
    data: product,
  });
});

/**
 * @swagger
 * /api/products/slug/{slug}:
 *   get:
 *     summary: Get product by slug
 *     tags: [Products]
 *     parameters:
 *       - in: path
 *         name: slug
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Product details
 *       404:
 *         description: Product not found
 */
const getProductBySlug = asyncHandler(async (req, res) => {
  const { slug } = req.params;

  if (!slug || typeof slug !== 'string' || slug.trim() === '') {
    return res.status(400).json({
      success: false,
      message: 'Invalid slug',
      statusCode: 400,
    });
  }

  const product = await Product.findBySlug(slug.toLowerCase());

  if (!product) {
    logger.warn(`Product slug not found: ${slug}`);
    return res.status(404).json({
      success: false,
      message: 'Product not found',
      statusCode: 404,
    });
  }

  res.status(200).json({
    success: true,
    data: product,
  });
});

/**
 * @swagger
 * /api/products:
 *   post:
 *     summary: Create new product
 *     tags: [Products]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required:
 *               - name
 *               - categoryId
 *               - price
 *               - stock
 *             properties:
 *               name:
 *                 type: string
 *               categoryId:
 *                 type: integer
 *               brand:
 *                 type: string
 *               unit:
 *                 type: string
 *               price:
 *                 type: number
 *               stock:
 *                 type: integer
 *               description:
 *                 type: string
 *               isActive:
 *                 type: boolean
 *               isFeatured:
 *                 type: boolean
 *               image:
 *                 type: string
 *                 format: binary
 *     responses:
 *       201:
 *         description: Product created
 *       400:
 *         description: Validation error
 */
const createProduct = asyncHandler(async (req, res) => {
  const { name, categoryId, brand, unit, nickname, description, isActive, isFeatured } = req.body;

  // Validate required fields
  if (!name || !categoryId) {
    await discardUpload(req);
    return res.status(400).json({
      success: false,
      message: 'Missing required fields: name, categoryId',
      statusCode: 400,
    });
  }

  // Validate category exists
  const category = await Category.findById(parseInt(categoryId));
  if (!category) {
    logger.warn(`Invalid category: ${categoryId}`);
    await discardUpload(req);
    return res.status(400).json({
      success: false,
      message: 'Category not found',
      statusCode: 400,
    });
  }

  const slug = await uniqueSlug(name);
  const image = req.cloudinaryUrl || '';

  // Create product
  let product;
  try {
    product = await Product.create({
      name: name.trim(),
      slug,
      category_id: parseInt(categoryId),
      brand: (brand || '').trim(),
      unit: (unit || 'piece').trim(),
      nickname: (nickname || '').trim(),
      description: (description || '').trim(),
      image,
      is_active: isActive === undefined ? true : parseBool(isActive),
      is_featured: parseBool(isFeatured),
    });
  } catch (err) {
    await discardUpload(req);
    throw err;
  }

  // Invalidate after the write lands, so a concurrent read cannot repopulate
  // the cache with pre-write data in the gap.
  cache.clear();
  invalidateSitemapCache();

  logger.info(`Product created: ${product.id} - ${product.name}`);

  res.status(201).json({
    success: true,
    message: 'Product created successfully',
    data: product,
  });
});

/**
 * @swagger
 * /api/products/{id}:
 *   put:
 *     summary: Update product
 *     tags: [Products]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *               categoryId:
 *                 type: integer
 *               brand:
 *                 type: string
 *               unit:
 *                 type: string
 *               price:
 *                 type: number
 *               stock:
 *                 type: integer
 *               description:
 *                 type: string
 *               isActive:
 *                 type: boolean
 *               isFeatured:
 *                 type: boolean
 *               image:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: Product updated
 *       404:
 *         description: Product not found
 */
const updateProduct = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const { name, categoryId, brand, unit, nickname, description, isActive, isFeatured } = req.body;

  const productId = parseInt(id);
  if (isNaN(productId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID',
      statusCode: 400,
    });
  }

  const existingProduct = await Product.findById(productId);
  if (!existingProduct) {
    logger.warn(`Product not found for update: ${productId}`);
    await discardUpload(req);
    return res.status(404).json({
      success: false,
      message: 'Product not found',
      statusCode: 404,
    });
  }

  const updates = {};

  // Update category if provided
  if (categoryId) {
    const category = await Category.findById(parseInt(categoryId));
    if (!category) {
      await discardUpload(req);
      return res.status(400).json({
        success: false,
        message: 'Category not found',
        statusCode: 400,
      });
    }
    updates.category_id = parseInt(categoryId);
  }

  // Update slug if name changed
  if (name && name !== existingProduct.name) {
    updates.name = name.trim();
    updates.slug = await uniqueSlug(name, productId);
  }

  // Update other fields
  if (brand !== undefined) updates.brand = (brand || '').trim();
  if (unit !== undefined) updates.unit = (unit || 'piece').trim();
  if (nickname !== undefined) updates.nickname = (nickname || '').trim();
  if (description !== undefined) updates.description = (description || '').trim();
  if (isActive !== undefined) updates.is_active = parseBool(isActive);
  if (isFeatured !== undefined) updates.is_featured = parseBool(isFeatured);

  // Point the product at the new image first; only once that write has
  // succeeded is it safe to destroy the old asset.
  if (req.cloudinaryUrl) {
    updates.image = req.cloudinaryUrl;
  }

  let updatedProduct;
  try {
    updatedProduct = await Product.update(productId, updates);
  } catch (err) {
    await discardUpload(req);
    throw err;
  }

  if (req.cloudinaryUrl) {
    const oldPublicId = getPublicIdFromUrl(existingProduct.image);
    if (oldPublicId) {
      try {
        await deleteFromCloudinary(oldPublicId);
        logger.info(`Deleted old Cloudinary image: ${oldPublicId}`);
      } catch (err) {
        logger.warn(`Failed to delete old Cloudinary image: ${err.message}`);
      }
    }
  }

  // Invalidate after the write lands, not before.
  cache.clear();
  invalidateSitemapCache();

  logger.info(`Product updated: ${productId}`);

  res.status(200).json({
    success: true,
    message: 'Product updated successfully',
    data: updatedProduct,
  });
});

/**
 * @swagger
 * /api/products/{id}:
 *   delete:
 *     summary: Delete product
 *     tags: [Products]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: integer
 *     responses:
 *       200:
 *         description: Product deleted
 *       404:
 *         description: Product not found
 */
const deleteProduct = asyncHandler(async (req, res) => {
  const { id } = req.params;

  const productId = parseInt(id);
  if (isNaN(productId)) {
    return res.status(400).json({
      success: false,
      message: 'Invalid product ID',
      statusCode: 400,
    });
  }

  const product = await Product.findById(productId);
  if (!product) {
    logger.warn(`Product not found for deletion: ${productId}`);
    return res.status(404).json({
      success: false,
      message: 'Product not found',
      statusCode: 404,
    });
  }

  // Delete image from Cloudinary
  const publicId = getPublicIdFromUrl(product.image);
  if (publicId) {
    try {
      await deleteFromCloudinary(publicId);
      logger.info(`Deleted Cloudinary image: ${publicId}`);
    } catch (err) {
      logger.warn(`Failed to delete Cloudinary image: ${err.message}`);
    }
  }

  await Product.delete(productId);

  // Invalidate after the write lands, not before.
  cache.clear();
  invalidateSitemapCache();

  logger.info(`Product deleted: ${productId}`);

  res.status(200).json({
    success: true,
    message: 'Product deleted successfully',
    data: { id: productId },
  });
});

module.exports = {
  clearProductCache,
  getProducts,
  getBrands,
  getProductById,
  getProductBySlug,
  createProduct,
  updateProduct,
  deleteProduct,
};
