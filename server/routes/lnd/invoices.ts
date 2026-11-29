import exprs from 'express';
const { Router } = exprs;
import { isAuthenticated } from '../../utils/authCheck.js';
import { listInvoices, invoiceLookup, addInvoice, cancelInvoice } from '../../controllers/lnd/invoices.js';

const router = Router();

router.get('/', isAuthenticated, listInvoices);
router.get('/lookup/', isAuthenticated, invoiceLookup);
router.post('/', isAuthenticated, addInvoice);
router.post('/cancel', isAuthenticated, cancelInvoice);

export default router;
