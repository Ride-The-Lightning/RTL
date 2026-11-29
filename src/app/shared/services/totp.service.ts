import { Injectable } from '@angular/core';

/**
 * The secret and the otpauth URI of the 2FA setup dialog. The parameters of keyuri must stay
 * in sync with otplib's authenticator defaults, which the backend verifies codes with
 * (server/controllers/shared/authenticate.ts), for the setup dialog as for a login.
 */
@Injectable({ providedIn: 'root' })
export class TotpService {

  private base32Chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

  generateSecret(numberOfBytes: number = 10): string {
    const bytes = new Uint8Array(numberOfBytes);
    window.crypto.getRandomValues(bytes);
    return this.base32Encode(bytes);
  }

  keyuri(accountName: string, issuer: string, secret: string): string {
    return 'otpauth://totp/' + encodeURIComponent(issuer) + ':' + encodeURIComponent(accountName) +
      '?secret=' + secret + '&period=30&digits=6&algorithm=SHA1&issuer=' + encodeURIComponent(issuer);
  }

  private base32Encode(bytes: Uint8Array): string {
    let bits = 0;
    let value = 0;
    let encoded = '';
    for (const byte of bytes) {
      value = (value << 8) | byte;
      bits += 8;
      while (bits >= 5) {
        encoded += this.base32Chars[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) {
      encoded += this.base32Chars[(value << (5 - bits)) & 31];
    }
    return encoded;
  }

}
