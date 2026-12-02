const notFound = (req, res, next) => {
  const error = new Error(`Route not found: ${req.originalUrl}`);
  res.status(404);
  next(error);
};

const errorHandler = (err, req, res, next) => {
  // Upload failures (file too large, wrong type) are client errors, not 500s.
  if (err.name === 'MulterError') {
    const tooLarge = err.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      success: false,
      message: tooLarge ? 'File is too large.' : err.message,
    });
  }
  if (/^Only (image|image, GIF)/.test(err.message || '')) {
    return res.status(400).json({ success: false, message: err.message });
  }

  // Errors raised by body-parser (payload too large, malformed JSON) carry
  // their own 4xx status and never touch res.statusCode.
  const errStatus = err.status || err.statusCode;
  if (errStatus >= 400 && errStatus < 500 && (!res.statusCode || res.statusCode === 200)) {
    res.status(errStatus);
  }

  const statusCode = res.statusCode && res.statusCode !== 200 ? res.statusCode : 500;

  // Don't leak internal details (e.g. raw database errors) on unexpected 500s.
  const message =
    statusCode === 500 && process.env.NODE_ENV === 'production'
      ? 'Internal server error'
      : err.message || 'Internal server error';

  res.status(statusCode).json({
    success: false,
    message,
    stack: process.env.NODE_ENV === 'production' ? undefined : err.stack,
  });
};

module.exports = {
  notFound,
  errorHandler,
};
