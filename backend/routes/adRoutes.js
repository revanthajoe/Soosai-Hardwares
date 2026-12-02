const express = require('express');
const { body, param } = require('express-validator');

const {
  getAds,
  getAdminAds,
  createAd,
  updateAd,
  deleteAd,
  reorderAd,
} = require('../controllers/adController');
const { uploadAdMedia, uploadAdToCloud } = require('../middlewares/uploadMiddleware');
const { uploadLimiter } = require('../middlewares/rateLimitMiddleware');
const { protect } = require('../middlewares/authMiddleware');
const validateRequest = require('../utils/validateRequest');

const router = express.Router();

// Only plain http(s) URLs: blocks javascript:, data:, vbscript: and friends
// from ever being stored as an ad link or media source.
const HTTP_URL = { protocols: ['http', 'https'], require_protocol: true };

router.get('/', getAds);

router.get('/admin', protect, getAdminAds);

router.post(
  '/',
  protect,
  uploadLimiter,
  uploadAdMedia.single('media'),
  body('title').optional().trim(),
  body('linkUrl').optional({ checkFalsy: true }).trim().isURL(HTTP_URL).withMessage('linkUrl must be a valid http(s) URL.'),
  body('mediaUrl').optional({ checkFalsy: true }).trim().isURL(HTTP_URL).withMessage('mediaUrl must be a valid http(s) URL.'),
  body('mediaType').optional().isIn(['image', 'gif', 'video']),
  validateRequest,
  uploadAdToCloud,
  createAd
);

router.put(
  '/:id',
  protect,
  param('id').isInt({ min: 1 }).withMessage('Invalid advertisement id.'),
  uploadLimiter,
  uploadAdMedia.single('media'),
  body('title').optional().trim(),
  body('linkUrl').optional({ checkFalsy: true }).trim().isURL(HTTP_URL).withMessage('linkUrl must be a valid http(s) URL.'),
  body('mediaUrl').optional({ checkFalsy: true }).trim().isURL(HTTP_URL).withMessage('mediaUrl must be a valid http(s) URL.'),
  body('mediaType').optional().isIn(['image', 'gif', 'video']),
  validateRequest,
  uploadAdToCloud,
  updateAd
);

router.patch(
  '/:id/reorder',
  protect,
  param('id').isInt({ min: 1 }).withMessage('Invalid advertisement id.'),
  body('direction').isIn(['up', 'down']).withMessage('Direction must be up or down.'),
  validateRequest,
  reorderAd
);

router.delete(
  '/:id',
  protect,
  param('id').isInt({ min: 1 }).withMessage('Invalid advertisement id.'),
  validateRequest,
  deleteAd
);

module.exports = router;
