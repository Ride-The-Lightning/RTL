import exprs from 'express';
const { Router } = exprs;
import { authenticateUser, resetPassword, logoutUser, verify2FASetupToken } from '../../controllers/shared/authenticate.js';
import { isAuthenticated, isAuthenticatedForPasswordChange } from '../../utils/authCheck.js';

const router = Router();

router.post('/', authenticateUser);
// Password changes mint a fresh session token, so the route requires an existing
// authenticated session; the frontend interceptor attaches it for the settings UI. It is the
// one route that also takes the token of a login whose password has to be changed first.
router.post('/reset', isAuthenticatedForPasswordChange, resetPassword);
// A POST, so the CSRF check applies: as a GET, a link or page on another site could end a
// logged-in user's session. It needs no session token, as logout also follows a failed one.
router.post('/logout', logoutUser);
// The 2FA setup dialog checks a code against the secret it is about to save.
router.post('/2fa/verify', isAuthenticated, verify2FASetupToken);

export default router;
