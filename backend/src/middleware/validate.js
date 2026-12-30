const { AppError } = require('./errorHandler');

function validateBody(schema) {
  return (req, _res, next) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const details = parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`);
      return next(new AppError('Invalid request payload', 400, details));
    }
    req.body = parsed.data;
    next();
  };
}

module.exports = { validateBody };
