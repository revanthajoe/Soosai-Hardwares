const express = require('express');
const { body } = require('express-validator');

const { loginAdmin, verifyToken } = require('../controllers/authController');
const { protect } = require('../middlewares/authMiddleware');
const validateRequest = require('../utils/validateRequest');

const router = express.Router();

router.get('/verify', protect, verifyToken);

router.post(
  '/login',
  body('username').trim().notEmpty().withMessage('Username is required.'),
  body('password').notEmpty().withMessage('Password is required.'),
  validateRequest,
  loginAdmin
);

module.exports = router;
