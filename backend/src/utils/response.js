/** Standard success envelope: { success, data, meta?, requestId } */
export function sendOk(res, data, { status = 200, meta } = {}) {
  const body = { success: true, data, requestId: res.req.id };
  if (meta) body.meta = meta;
  return res.status(status).json(body);
}

/** Standard error envelope: { success:false, error:{code,message,details?}, requestId } */
export function sendError(res, status, code, message, details) {
  const error = { code, message };
  if (details) error.details = details;
  return res.status(status).json({ success: false, error, requestId: res.req.id });
}
