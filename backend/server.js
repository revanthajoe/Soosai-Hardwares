const express = require('express');
const path = require('path');
const dotenv = require('dotenv');
const compression = require('compression');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
require('express-async-errors');

// Configuration
dotenv.config();

// Database connection
const connectDB = require('./config/db');

// Routes
const authRoutes = require('./routes/authRoutes');
const categoryRoutes = require('./routes/categoryRoutes');
const productRoutes = require('./routes/productRoutes');
const reviewRoutes = require('./routes/reviewRoutes');
const analyticsRoutes = require('./routes/analyticsRoutes');
const sitemapRoutes = require('./routes/sitemapRoutes');
const adRoutes = require('./routes/adRoutes');

// Utilities
const ensureDefaultAdmin = require('./utils/ensureDefaultAdmin');

// Middleware
const { errorHandler, notFound } = require('./middlewares/errorMiddleware');
const { helmetConfig, customSecurityHeaders, corsOptions } = require('./middlewares/securityMiddleware');
const { apiLimiter, authLimiter } = require('./middlewares/rateLimitMiddleware');
const { sanitizeInputs } = require('./middlewares/sanitizeMiddleware');
const { logger, morganFormat, morganOptions } = require('./config/logger');

// Swagger
const { swaggerSetup, docsEnabled } = require('./config/swagger');

// Fail fast on a missing JWT secret (login would 500 anyway) and warn on a weak
// one. Weakness is a warning, not a crash, so an existing deploy isn't taken
// down by a push - rotate JWT_SECRET to 32+ random characters.
if (!process.env.JWT_SECRET) {
  logger.error('JWT_SECRET is not set; admin authentication cannot work.');
  if (process.env.NODE_ENV === 'production') process.exit(1);
} else if (process.env.JWT_SECRET.length < 32) {
  logger.warn('JWT_SECRET is shorter than 32 characters; use a long random value.');
}

// Initialize Express app
const app = express();
const PORT = process.env.PORT || 5000;

// Render terminates TLS at its edge and forwards over one hop, so without this
// req.ip resolves to Render's proxy for every visitor - which would put all
// users into a single shared rate-limit bucket. Trust exactly one hop: `true`
// would let any client spoof X-Forwarded-For and evade the limiter entirely
// (express-rate-limit refuses to start on that, ERR_ERL_PERMISSIVE_TRUST_PROXY).
app.set('trust proxy', 1);

// ========== SECURITY & COMPRESSION ==========
app.use(helmetConfig);
app.use(customSecurityHeaders);
app.use(compression()); // Compress responses

// ========== LOGGING ==========
app.use(morgan(morganFormat, morganOptions));

// ========== CORS & BODY PARSING ==========
const cors = require('cors');
app.use(cors(corsOptions));
// JSON/form bodies are small; file uploads are multipart and handled by multer
// with its own per-route size limits, so they are unaffected by this cap.
app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: true, limit: '100kb' }));
app.use(cookieParser());
app.use(sanitizeInputs);

// No CSRF middleware: the API authenticates with a Bearer token in the
// Authorization header (never a cookie), so cross-site requests carry no
// credentials. The deprecated csurf package was removed for that reason.

// ========== STATIC FILES ==========
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// ========== API DOCUMENTATION ==========
swaggerSetup(app);

// ========== HEALTH CHECK ==========
// Plain GET is DB-free and cheap (uptime pings, keep-warm). ?deep=1 also pings
// Supabase and answers 503 if the database is unreachable. Both stay outside
// the rate limiter (mounted below).
app.get('/api/health', async (req, res) => {
  if (req.query.deep === '1' || req.query.deep === 'true') {
    try {
      const { supabase } = require('./config/db');
      const { error } = await supabase.from('analytics').select('id').limit(1);
      if (error) throw error;
    } catch (err) {
      logger.warn(`Deep health check failed: ${err.message}`);
      return res.status(503).json({
        success: false,
        message: 'Database unreachable',
        timestamp: new Date().toISOString(),
      });
    }
  }
  res.status(200).json({
    success: true,
    message: 'API is running',
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV,
    uptime: process.uptime(),
  });
});

// ========== SITEMAP (before rate limiting — search engines must access freely) ==========
app.use('/api/sitemap', sitemapRoutes);

// ========== API ROUTES ==========
// Apply rate limiting to all API routes
app.use('/api/', apiLimiter);

// Auth routes (with stricter rate limiting)
app.use('/api/auth', authLimiter, authRoutes);

// Product and category routes
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/promotions', adRoutes);

// ========== ERROR HANDLING ==========
app.use(notFound);
app.use(errorHandler);

// ========== SERVER STARTUP ==========
const startServer = async () => {
  try {
    // Connect to database
    await connectDB();

    const { isConnected } = require('./config/db');
    if (isConnected()) {
      logger.info('✓ Database connected successfully');

      // Initialize database schema (create tables if not exist)
      try {
        const { initSchema } = require('./models');
        await initSchema();
        logger.info('✓ Database schema initialized');
      } catch (schemaErr) {
        logger.warn(`⚠ Schema initialization failed: ${schemaErr.message}`);
      }

      // Ensure default admin user exists
      try {
        await ensureDefaultAdmin();
        logger.info('✓ Default admin user verified');
      } catch (adminErr) {
        logger.warn(`⚠ Default admin setup failed: ${adminErr.message}`);
      }
    } else {
      logger.warn('⚠ Server starting without database connection');
    }

    // Start server regardless of DB state
    app.listen(PORT, () => {
      logger.info(`✓ Server running on port ${PORT}`);
      logger.info(`✓ Environment: ${process.env.NODE_ENV}`);
      if (docsEnabled()) {
        logger.info(`✓ API Documentation: http://localhost:${PORT}/api/docs`);
      }
      logger.info(`✓ Health Check: http://localhost:${PORT}/api/health`);
    });
  } catch (error) {
    logger.error(`✗ Failed to start server: ${error.message}`);
    process.exit(1);
  }
};

// Handle unhandled promise rejections
process.on('unhandledRejection', (err) => {
  logger.error(`Unhandled Rejection: ${err.message}`);
  // In production, you might want to exit the process
  if (process.env.NODE_ENV === 'production') {
    process.exit(1);
  }
});

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  logger.error(`Uncaught Exception: ${err.message}`);
  process.exit(1);
});

if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
