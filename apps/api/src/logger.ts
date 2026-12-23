import pino from 'pino';
import { env } from './config';

export const logger = pino({
  level: env().LOG_LEVEL,
  ...(env().NODE_ENV === 'development'
    ? { transport: { target: 'pino-pretty', options: { colorize: true } } }
    : {}),
  // `referer` too: the invitation page and the password reset carry their token in the address (DECISIONS §49).
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers.referer',
    '*.password',
    '*.passwordHash',
    '*.totpSecret',
  ],
});
