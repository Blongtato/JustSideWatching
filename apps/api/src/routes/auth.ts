import { Router } from 'express';
import * as c from '../controllers/auth.js';
import { requireAuth } from '../middleware/auth.js';
import { authLimiter, sensitiveLimiter } from '../middleware/rateLimit.js';

export const authRouter = Router();
authRouter.post('/register', authLimiter, c.register);
authRouter.post('/login', authLimiter, c.login);
authRouter.post('/refresh', authLimiter, c.refresh);
authRouter.post('/logout', c.logout);
authRouter.get('/me', requireAuth, c.me);
authRouter.post('/password', requireAuth, sensitiveLimiter, c.changePassword);
authRouter.delete('/account', requireAuth, sensitiveLimiter, c.deleteAccount);
