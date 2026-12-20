import exprs from 'express';
const { Router } = exprs;
import { isAuthenticated } from '../../utils/authCheck.js';
import { listOffers, createOffer, disableOffer, enableOffer } from '../../controllers/lnd/offers.js';

const router = Router();

router.get('/', isAuthenticated, listOffers);
router.post('/', isAuthenticated, createOffer);
router.post('/disable', isAuthenticated, disableOffer);
router.post('/enable', isAuthenticated, enableOffer);

export default router;
