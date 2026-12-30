class AppError extends Error {
  constructor(message, statusCode = 400, details = null) {
    super(message);
    this.statusCode = statusCode;
    this.details = details;
  }
}

function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

function errorHandler(err, _req, res, _next) {
  // Firestore gRPC ALREADY_EXISTS (6) or NOT_FOUND (5)
  if (err.code === 6 || err.code === 11000) {
    return res.status(409).json({
      success: false,
      message: err.message || 'Duplicate record already exists',
    });
  }

  if (err.code === 5) {
    return res.status(404).json({
      success: false,
      message: 'Requested Firestore document was not found',
    });
  }

  const statusCode = err.statusCode || 500;
  const isSafeAppError = err instanceof AppError && statusCode < 504 && statusCode !== 500;
  const message =
    statusCode >= 500 && process.env.NODE_ENV === 'production' && !isSafeAppError
      ? 'Internal server error'
      : err.message || 'Internal server error';

  return res.status(statusCode).json({
    success: false,
    message,
    ...(err.details ? { details: err.details } : {}),
  });
}

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

module.exports = { AppError, notFoundHandler, errorHandler, asyncHandler };
