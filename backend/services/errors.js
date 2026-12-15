class AppError extends Error {
  constructor(status, errorCode, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.error_code = errorCode;
    this.details = details;
  }
}

function sendSuccess(res, status, message, data = null, meta = undefined) {
  const payload = {
    success: true,
    message
  };
  if (data !== undefined) payload.data = data;
  if (meta !== undefined) payload.meta = meta;
  return res.status(status).json(payload);
}

function sendError(res, status, errorCode, message, extra = {}) {
  return res.status(status).json({
    success: false,
    error_code: errorCode,
    message,
    ...extra
  });
}

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

module.exports = {
  AppError,
  sendSuccess,
  sendError,
  asyncHandler
};
