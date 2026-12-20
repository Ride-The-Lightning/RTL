// An invoice issued for a BOLT 12 offer says which offer and which payer, as base64 like all
// bytes in LND's REST API. The UI gets both as hex, the form the offers list uses.
export const hexOfferDetail = (invoice) => {
    const detail = invoice.bolt12_detail;
    if (detail && typeof detail === 'object') {
        if (typeof detail.offer_hash === 'string') {
            detail.offer_hash = Buffer.from(detail.offer_hash, 'base64').toString('hex');
        }
        if (typeof detail.invreq_payer_id === 'string') {
            detail.invreq_payer_id = Buffer.from(detail.invreq_payer_id, 'base64').toString('hex');
        }
    }
};
