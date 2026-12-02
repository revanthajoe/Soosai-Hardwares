const xss = require('xss');

// Credentials are compared, never rendered, so escaping them would only make a
// password containing < or > fail to match its stored value.
const RAW_KEYS = new Set(['password']);

const sanitizeValue = (value, key) => {
  if (typeof value === 'string') {
    return RAW_KEYS.has(key) ? value : xss(value);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, key));
  }

  if (value && typeof value === 'object') {
    return Object.keys(value).reduce((acc, k) => {
      acc[k] = sanitizeValue(value[k], k);
      return acc;
    }, {});
  }

  return value;
};

const sanitizeInputs = (req, res, next) => {
  req.body = sanitizeValue(req.body);
  req.query = sanitizeValue(req.query);
  req.params = sanitizeValue(req.params);
  next();
};

module.exports = {
  sanitizeInputs,
};
