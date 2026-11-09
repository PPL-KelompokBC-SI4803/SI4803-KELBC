function roleGuard(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Akses ditolak: Pengguna belum terautentikasi.'
      });
    }

    const userRole = req.user.role;
    if (!allowedRoles.includes(userRole)) {
      return res.status(403).json({
        success: false,
        message: `Akses ditolak (403 Forbidden): Peran '${userRole}' tidak diizinkan mengakses modul ini.`
      });
    }

    next();
  };
}

module.exports = { roleGuard };
