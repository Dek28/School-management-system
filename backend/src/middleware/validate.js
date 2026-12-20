/**
 * Validates request parts with Zod. Usage: validate({ body: schema, query: schema, params: schema }).
 * Parsed values replace the raw ones on req.validated; use .strict() schemas to reject unknown fields.
 * Failures throw a ZodError, which the error handler maps to a 422 response.
 */
export function validate(schemas) {
  const validator = (req, _res, next) => {
    try {
      req.validated = {};
      for (const part of ['params', 'query', 'body']) {
        if (schemas[part]) req.validated[part] = schemas[part].parse(req[part]);
      }
      next();
    } catch (err) {
      next(err);
    }
  };
  validator.schemas = schemas; // read by scripts/generate-docs.js
  return validator;
}
