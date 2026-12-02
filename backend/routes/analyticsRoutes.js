const express = require('express');
const { getAnalytics, incrementVisit, incrementOrder } = require('../controllers/analyticsController');
const { analyticsLimiter } = require('../middlewares/rateLimitMiddleware');
const { protect } = require('../middlewares/authMiddleware');

const router = express.Router();

router.get('/', protect, getAnalytics);
router.post('/visit', analyticsLimiter, incrementVisit);
router.post('/order', analyticsLimiter, incrementOrder);

module.exports = router;
