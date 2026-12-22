import { DatePipe } from '@angular/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { CommonService } from './common.service';
import { CurrencyUnitEnum } from './consts-enums-functions';
import { mockLoggerService } from '../test-helpers/mock-services';

describe('CommonService', () => {
  let commonService: CommonService;
  let dataServiceSpy: { getFiatRates: jasmine.Spy };
  let sanitizerStub: { bypassSecurityTrustHtml: jasmine.Spy };

  beforeEach(() => {
    dataServiceSpy = jasmine.createSpyObj('DataService', ['getFiatRates']);
    sanitizerStub = { bypassSecurityTrustHtml: jasmine.createSpy('bypassSecurityTrustHtml').and.callFake((v: string) => v) };
    commonService = new CommonService(dataServiceSpy as any, new mockLoggerService() as any, new DatePipe('en-US'), sanitizerStub as any);
  });

  describe('convertToCSV', () => {
    it('should write plain values unchanged', () => {
      const csv = commonService.convertToCSV([{ alias: 'honest-node', amount: 1000, active: true }, { alias: 'other', amount: -5, active: false }]);
      expect(csv).toBe('alias,amount,active\r\nhonest-node,1000,true\r\nother,-5,false\r\n');
    });

    it('should neutralise text that a spreadsheet would read as a formula', () => {
      const csv = commonService.convertToCSV([
        { alias: '=cmd|\'/C calc\'!A0' },
        { alias: '+1+1' },
        { alias: '-2+3' },
        { alias: '@SUM(1)' },
        { alias: '\tx' },
        { alias: '\rx' }
      ]);
      expect(csv.split('\r\n')).toEqual([
        'alias',
        '\'=cmd|\'/C calc\'!A0',
        '\'+1+1',
        '\'-2+3',
        '\'@SUM(1)',
        '\'\tx',
        '"\'\rx"',
        ''
      ]);
    });

    it('should keep numeric text with a sign as a number', () => {
      const csv = commonService.convertToCSV([{ amount: '-50000', fee: '+12.5' }]);
      expect(csv).toBe('amount,fee\r\n-50000,+12.5\r\n');
    });

    it('should quote text containing commas, quotes or line breaks so rows and columns stay aligned', () => {
      const csv = commonService.convertToCSV([{ memo: 'a,b', note: 'say "hi"', other: 'line1\r\nline2', last: 'x' }]);
      expect(csv).toBe('memo,note,other,last\r\n"a,b","say ""hi""","line1\r\nline2",x\r\n');
    });

    it('should keep an array field with a comma in one column', () => {
      const csv = commonService.convertToCSV([{ hops: ['a,b', 'c'], last: 'x' }]);
      expect(csv).toBe('hops,last\r\n"(a,b)(c)",x\r\n');
    });

    it('should quote an object field so its JSON stays in one column', () => {
      const csv = commonService.convertToCSV([{ policy: { fee: 1, note: '=x' }, last: 'x' }]);
      expect(csv).toBe('policy,last\r\n"{""fee"":1;""note"":""=x""}",x\r\n');
    });

    it('should escape date and timestamp fields that are not dates', () => {
      // 6 characters: neither a seconds nor a milliseconds timestamp, so it is written as it came
      // 10 characters: read as seconds, the date pipe throws on it, so the fallback writes it
      const csv = commonService.convertToCSV([{ creation_date: '=1+1,x' }, { creation_date: '=cmd|12,34' }]);
      expect(csv).toBe('creation_date\r\n"\'=1+1,x"\r\n"\'=cmd|12,34"\r\n');
    });

    it('should leave an empty cell for a missing key', () => {
      const csv = commonService.convertToCSV([{ a: 1, b: 2 }, { a: 3 }]);
      expect(csv).toBe('a,b\r\n1,2\r\n3,\r\n');
    });

    it('should write the given columns in order whatever order the rows set their keys in', () => {
      const columns = ['a', 'b', 'c'];
      expect(commonService.convertToCSV([{ c: 3, a: 1, b: 2 }], columns)).toBe('a,b,c\r\n1,2,3\r\n');
      expect(commonService.convertToCSV([{ b: 5, a: 4, c: 6 }], columns)).toBe('a,b,c\r\n4,5,6\r\n');
    });

    it('should leave an empty cell for a given column no row has', () => {
      expect(commonService.convertToCSV([{ a: 1, c: 3 }], ['a', 'b', 'c'])).toBe('a,b,c\r\n1,,3\r\n');
    });

    it('should add keys missing from the given columns after them', () => {
      expect(commonService.convertToCSV([{ z: 9, b: 2, a: 1 }], ['a', 'b'])).toBe('a,b,z\r\n1,2,9\r\n');
    });
  });

  describe('convertCurrency and convertToSendSats', () => {
    const usdRates = { USD: { last: 50000, symbol: 'USD' } };

    it('should convert between Sats and BTC without fetching fiat rates', (done: DoneFn) => {
      commonService.convertCurrency(100000000, CurrencyUnitEnum.SATS, CurrencyUnitEnum.BTC, 'USD', false).subscribe({
        next: (res) => {
          expect(res[CurrencyUnitEnum.SATS]).toBe(100000000);
          expect(res[CurrencyUnitEnum.BTC]).toBe(1);
          expect(dataServiceSpy.getFiatRates).not.toHaveBeenCalled();
          done();
        },
        error: done.fail
      });
    });

    it('should fetch fiat rates once and reuse cached rates within 5 minutes', async () => {
      dataServiceSpy.getFiatRates.and.returnValue(of(JSON.stringify(usdRates)));
      const first = await firstValueFrom(commonService.convertCurrency(50, CurrencyUnitEnum.OTHER, CurrencyUnitEnum.SATS, 'USD', true));
      expect(first[CurrencyUnitEnum.SATS]).toBe(100000);
      expect(first[CurrencyUnitEnum.BTC]).toBe(0.001);
      expect(dataServiceSpy.getFiatRates).toHaveBeenCalledTimes(1);

      const second = await firstValueFrom(commonService.convertCurrency(100, CurrencyUnitEnum.OTHER, CurrencyUnitEnum.SATS, 'USD', true));
      expect(second[CurrencyUnitEnum.SATS]).toBe(200000);
      expect(dataServiceSpy.getFiatRates).toHaveBeenCalledTimes(1);
    });

    it('should report Currency Conversion Error when fiat rate fetch fails and allow retry', async () => {
      dataServiceSpy.getFiatRates.and.returnValue(throwError(() => ({ status: 503 })));
      await expectAsync(firstValueFrom(commonService.convertCurrency(100, CurrencyUnitEnum.OTHER, CurrencyUnitEnum.SATS, 'USD', true))).toBeRejectedWith('Currency Conversion Error.');

      dataServiceSpy.getFiatRates.and.returnValue(of(usdRates));
      const res = await firstValueFrom(commonService.convertCurrency(100, CurrencyUnitEnum.OTHER, CurrencyUnitEnum.SATS, 'USD', true));
      expect(res[CurrencyUnitEnum.SATS]).toBe(200000);
    });

    it('should convert Sats, BTC, and Fiat amounts to whole sats with confirmation summaries', async () => {
      dataServiceSpy.getFiatRates.and.returnValue(of(usdRates));
      const btcRes = await firstValueFrom(commonService.convertToSendSats(0.5, CurrencyUnitEnum.BTC, 'USD', true));
      expect(btcRes).toEqual({ sats: 50000000, summary: '0.5 BTC' });

      const fiatRes = await firstValueFrom(commonService.convertToSendSats(100, 'USD', 'USD', true));
      expect(fiatRes).toEqual({ sats: 200000, summary: '100.00 USD at 1 BTC = 50,000.00 USD' });
    });

    it('should reject zero or negative converted sat amounts in convertToSendSats', (done: DoneFn) => {
      commonService.convertToSendSats(0, CurrencyUnitEnum.SATS, 'USD', false).subscribe({
        next: () => done.fail('expected error for zero sats'),
        error: (err) => {
          expect(err).toBe('Currency Conversion Error.');
          done();
        }
      });
    });
  });

  describe('error extraction', () => {
    it('should detect an HTML error page as API route not found', () => {
      const msg = commonService.extractErrorMessage({ error: { text: '<!DOCTYPE html><html lang="en"><body>404</body></html>' } });
      expect(msg.trim()).toBe('Api Route Does Not Exist.');
    });

    it('should unwrap deeply nested error strings and fall back to genericErrorMessage', () => {
      expect(commonService.extractErrorMessage({ error: { error: { error: 'channel not found' } } }).trim()).toBe('Channel Not Found');
      expect(commonService.extractErrorMessage({ error: { error: { message: 'insufficient funds' } } }).trim()).toBe('Insufficient Funds');
      expect(commonService.extractErrorMessage({}, 'Custom Fallback').trim()).toBe('Custom Fallback');
    });

    it('should extract error codes and numbers from nested error objects with fallbacks', () => {
      expect(commonService.extractErrorCode({ error: { error: { message: { code: 'ECONNREFUSED' } } } })).toBe('ECONNREFUSED');
      expect(commonService.extractErrorCode({ status: 503 })).toBe(503);
      expect(commonService.extractErrorCode({}, 418)).toBe(418);

      expect(commonService.extractErrorNumber({ error: { error: { errno: -111 } } })).toBe(-111);
      expect(commonService.extractErrorNumber({ status: 502 })).toBe(502);
      expect(commonService.extractErrorNumber({}, 500)).toBe(500);
    });
  });

  describe('isVersionCompatible', () => {
    it('should compare major, minor, and patch versions including v-prefixed strings', () => {
      expect(commonService.isVersionCompatible('v0.18.3-beta', '0.18.3')).toBeTrue();
      expect(commonService.isVersionCompatible('0.18.4', '0.18.3')).toBeTrue();
      expect(commonService.isVersionCompatible('1.0.0', '0.99.9')).toBeTrue();
      expect(commonService.isVersionCompatible('v24.08.1', '24.08.0')).toBeTrue();
      expect(commonService.isVersionCompatible('0.17.9', '0.18.0')).toBeFalse();
      expect(commonService.isVersionCompatible('0.18.2', '0.18.3')).toBeFalse();
    });

    it('should return false for empty or invalid version strings', () => {
      expect(commonService.isVersionCompatible('', '0.18.0')).toBeFalse();
      expect(commonService.isVersionCompatible('not-a-version', '0.18.0')).toBeFalse();
    });
  });
});
