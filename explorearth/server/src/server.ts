import { createServer } from 'node:http';
import cookieParser from 'cookie-parser';
import express, { type ErrorRequestHandler } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { authRouter } from './auth/routes.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { createChatRouter } from './chat/routes.js';
import { createChatSocket } from './chat/socket.js';
import { createFriendsRouter } from './friends/routes.js';
import { createProfilesRouter } from './profiles/routes.js';
import { createAccountRouter } from './account/routes.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', config.trustProxy ? 1 : false);
app.use(helmet());
app.use(express.json({ limit: '16kb' }));
app.use(cookieParser());
app.use('/api', rateLimit({
  limit: 120,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  windowMs: 60 * 1000
}));

app.get('/api/health', async (_request, response) => {
  await prisma.$queryRaw`SELECT 1`;
  response.json({ status: 'ok' });
});

app.use('/api/auth', authRouter);
const server = createServer(app);
const io = createChatSocket(server);
app.use('/api/chat', createChatRouter(io));
app.use('/api/friends', createFriendsRouter(io));
app.use('/api/profiles', createProfilesRouter());
app.use('/api/account', createAccountRouter(io));
app.use((_request, response) => response.status(404).json({ error: 'Not found.' }));

const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  console.error('API request failed:', error);
  if (response.headersSent) {
    next(error);
    return;
  }
  if (error instanceof SyntaxError) {
    response.status(400).json({ error: 'Request body contains invalid JSON.' });
    return;
  }
  response.status(500).json({ error: 'An unexpected server error occurred.' });
};
app.use(errorHandler);

server.listen(config.port, '127.0.0.1', () => {
  console.info(`Explorearth API listening on http://127.0.0.1:${config.port}`);
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    io.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  });
}
