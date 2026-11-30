const { sendError } = require('../services/errors');

function roleGuard(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return sendError(res, 401, 'ERR_UNAUTHORIZED', 'Anda harus masuk ke sistem terlebih dahulu.');
    }
    if (!allowedRoles.includes(req.user.role)) {
      return sendError(
        res,
        403,
        'ERR_FORBIDDEN_SCOPE',
        'Anda tidak memiliki hak akses untuk membuka atau mengubah data ini.'
      );
    }
    next();
  };
}

module.exports = { roleGuard };
