/**
 * Auth Controller
 * Handles authentication and authorization
 */

const { User } = require('../models');
const { logger } = require('../config/logger');
const asyncHandler = require('../utils/asyncHandler');
const crypto = require('crypto');
const generateToken = require('../utils/generateToken');

const ENV_ADMIN_ID = 'env-admin'; // keep in sync with authMiddleware

// Constant-time string comparison (hash first so lengths always match).
const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Admin login
 *     tags: [Auth]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - username
 *               - password
 *             properties:
 *               username:
 *                 type: string
 *                 example: admin
 *               password:
 *                 type: string
 *                 format: password
 *                 example: your-password
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     token:
 *                       type: string
 *                     user:
 *                       type: object
 *       400:
 *         $ref: '#/components/responses/ValidationError'
 *       401:
 *         description: Invalid credentials
 *       500:
 *         description: Server error
 */
const loginAdmin = asyncHandler(async (req, res) => {
  const { username, password } = req.body;

  logger.debug(`Login attempt for user: ${JSON.stringify(String(username))}`);

  // Validate input
  if (!username || !password) {
    logger.warn(`Login attempt with missing credentials`);
    return res.status(400).json({
      success: false,
      message: 'Username and password are required',
      statusCode: 400,
    });
  }

  // Check against Environment variables first (Bypasses DB/RLS).
  // No literal fallbacks: if these are unset the env path is skipped
  // entirely and login falls through to the database user lookup.
  const envUser = process.env.ADMIN_USERNAME;
  const envPass = process.env.ADMIN_PASSWORD;

  if (envUser && envPass && safeEqual(username, envUser) && safeEqual(password, envPass)) {
    const token = generateToken({ id: ENV_ADMIN_ID, role: 'admin' });
    logger.info(`Successful login via ENV credentials: ${username}`);
    return res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        token,
        user: {
          id: ENV_ADMIN_ID,
          username,
          role: 'admin',
          createdAt: new Date().toISOString(),
        },
      },
    });
  }

  // Find admin user in DB (Fallback if ENV fails)
  const user = await User.findByUsername(username);

  if (!user) {
    logger.warn(`Login failed: user not found - ${JSON.stringify(String(username))}`);
    return res.status(401).json({
      success: false,
      message: 'Invalid username or password',
      statusCode: 401,
    });
  }

  // Check password
  const isMatch = await User.matchPassword(password, user.password);
  if (!isMatch) {
    logger.warn(`Login failed: incorrect password - ${JSON.stringify(String(username))}`);
    return res.status(401).json({
      success: false,
      message: 'Invalid username or password',
      statusCode: 401,
    });
  }

  // Generate token
  const token = generateToken({ id: user.id, role: user.role });

  logger.info(`Successful login via DB: ${username}`);

  res.status(200).json({
    success: true,
    message: 'Login successful',
    data: {
      token,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        createdAt: user.created_at,
      },
    },
  });
});

/**
 * @swagger
 * /api/auth/verify:
 *   get:
 *     summary: Verify JWT token
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Token is valid
 *       401:
 *         $ref: '#/components/responses/UnauthorizedError'
 */
const verifyToken = asyncHandler(async (req, res) => {
  // If we reach here, token is valid (checked by auth middleware)
  res.status(200).json({
    success: true,
    message: 'Token is valid',
    user: req.user,
  });
});

module.exports = {
  loginAdmin,
  verifyToken,
};
