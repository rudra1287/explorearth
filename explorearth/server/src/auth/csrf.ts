import type { RequestHandler } from 'express';
import { config } from '../config.js';
import { verifyCsrfToken } from '../security.js';

export const CSRF_COOKIE = 'explorearth_csrf';

export const requireCsrf: RequestHandler = (request, response, next) => {
  if (!verifyCsrfToken(
    config.csrfSecret,
    request.cookies?.[CSRF_COOKIE],
    request.get('x-csrf-token')
  )) {
    response.status(403).json({ error: 'Request verification failed. Refresh the page and try again.' });
    return;
  }
  next();
};
