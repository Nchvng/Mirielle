// middleware/auth.js
const jwt = require('jsonwebtoken');

/**
 * @param {boolean} requireAuth - Does the page require a logged-in user?
 * @param {Array} allowedRoles - What roles are permitted? (e.g., ['admin', 'manager'])
 */
const gatekeeper = (requireAuth = false, allowedRoles = []) => {
    return (req, res, next) => {
        const token = req.cookies?.token;

        // 1. If not logged in
        if (!token) {
            if (requireAuth) return res.redirect('/login');
            req.user = null; // Guest user
            return next();
        }

        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET);
            req.user = decoded;

            // 2. If role-based access is required
            if (allowedRoles.length > 0 && !allowedRoles.includes(decoded.role)) {
                return res.status(403).send("Access Denied: Insufficient permissions.");
            }

            next();
        } catch (err) {
            if (requireAuth) return res.redirect('/login');
            req.user = null;
            next();
        }
    };
};

module.exports = { gatekeeper };