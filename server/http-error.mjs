// errorCode: identificador estable para que la interfaz distinga casos (p. ej. "quote_expired").
export function createHttpError(status, message, errorCode) {
  const error = new Error(message);
  error.statusCode = status;
  if (errorCode) {
    error.errorCode = errorCode;
  }
  return error;
}
