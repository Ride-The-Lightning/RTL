import { createOfferQrPdf, offerQrPdfAmountText, offerQrPdfDefinition } from './offer-qr-pdf';

describe('offer QR code PDF', () => {
  const OFFER = 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrcgqdxyksq2p3ehq6ttv5s8qatzd35kx93pqge8qmhnmwnpp7qcjh5maar32g25kypc2h89875xecuj4vzsfnuwq';
  const input = { header: 'Corner Cafe', description: 'Coffee beans 250g', offer: OFFER, amountText: '15,000 SATS' };

  it('should put the offer in the QR code, with the header, description and amount as text', () => {
    const definition: any = offerQrPdfDefinition(input);
    expect(definition.header.text).toBe('Corner Cafe');
    expect(definition.content.find((item) => item.qr).qr).toBe(OFFER);
    const texts = definition.content.filter((item) => item.text !== undefined).map((item) => item.text);
    expect(texts).toEqual(['Coffee beans 250g', '15,000 SATS', 'SCAN TO PAY']);
  });

  it('should say Pay Any Amount for an offer without an amount, and the amount in Sats otherwise', () => {
    expect(offerQrPdfAmountText(null)).toBe('Pay Any Amount');
    expect(offerQrPdfAmountText('')).toBe('Pay Any Amount');
    expect(offerQrPdfAmountText('15,000')).toBe('15,000 SATS');
  });

  it('should cut a long description at 160 characters', () => {
    const definition: any = offerQrPdfDefinition({ ...input, description: 'x'.repeat(200) });
    expect(definition.content.find((item) => item.text !== undefined).text).toBe('x'.repeat(160));
  });

  // The document is built by pdfmake with its bundled fonts; an export that cannot find them
  // produces no file at all.
  it('should produce a PDF document', async () => {
    const blob: Blob = await createOfferQrPdf(input).getBlob();
    expect(blob.type).toBe('application/pdf');
    expect(blob.size).toBeGreaterThan(5000);
    expect(await blob.slice(0, 5).text()).toBe('%PDF-');
  });
});
