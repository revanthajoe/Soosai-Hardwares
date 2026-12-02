const express = require('express');
const { body, param, query } = require('express-validator');

const {
  getProducts,
  getBrands,
  getProductById,
  createProduct,
  updateProduct,
  deleteProduct,
} = require('../controllers/productController');
const upload = require('../middlewares/uploadMiddleware');
const { uploadToCloud } = require('../middlewares/uploadMiddleware');
const { uploadLimiter } = require('../middlewares/rateLimitMiddleware');
const { protect } = require('../middlewares/authMiddleware');
const validateRequest = require('../utils/validateRequest');

const router = express.Router();

// activeOnly=false exposes drafts/hidden products, so it is admin-only. Public
// callers never pass it; the admin dashboard does, with its bearer token.
const requireAdminForInactive = (req, res, next) =>
  req.query.activeOnly === 'false' ? protect(req, res, next) : next();

router.get(
  '/',
  requireAdminForInactive,
  query('page').optional().isInt({ min: 1 }).withMessage('Page must be a positive integer.'),
  query('limit').optional().isInt({ min: 1, max: 200 }).withMessage('Limit must be between 1 and 200.'),
  query('category').optional().isInt({ min: 1 }).withMessage('Category must be a valid integer.'),
  query('featured').optional().isBoolean().withMessage('Featured must be a boolean.'),
  query('q').optional().isString().trim().isLength({ min: 1 }).withMessage('Query must be a string.'),
  validateRequest,
  getProducts
);

router.get('/brands', getBrands);

router.get(
  '/:id',
  param('id').isInt({ min: 1 }).withMessage('Invalid product id.'),
  validateRequest,
  getProductById
);

// multer must run before the body validators (it is what parses multipart
// fields into req.body), but the Cloudinary upload is deferred until after
// validation so an invalid submission never orphans an uploaded asset.
router.post(
  '/',
  protect,
  uploadLimiter,
  upload.single('image'),
  body('name').trim().notEmpty().withMessage('Product name is required.'),
  body('categoryId').isInt({ min: 1 }).withMessage('Valid category is required.'),
  validateRequest,
  uploadToCloud,
  createProduct
);

router.put(
  '/:id',
  protect,
  param('id').isInt({ min: 1 }).withMessage('Invalid product id.'),
  uploadLimiter,
  upload.single('image'),
  body('name').optional().trim().notEmpty().withMessage('Product name is required.'),
  body('categoryId').optional().isInt({ min: 1 }).withMessage('Valid category is required.'),
  validateRequest,
  uploadToCloud,
  updateProduct
);

router.delete(
  '/:id',
  protect,
  param('id').isInt({ min: 1 }).withMessage('Invalid product id.'),
  validateRequest,
  deleteProduct
);

module.exports = router;
