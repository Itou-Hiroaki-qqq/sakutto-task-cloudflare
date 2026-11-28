import { describe, it, expect } from 'vitest';
import { buildRawMail, encodeHeader, isSafeEmailAddress, toBase64 } from './mail';

function decodeBase64Utf8(b64: string): string {
    const binary = atob(b64);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

describe('encodeHeader', () => {
    it('日本語をRFC2047でエンコードし、復元すると元の文字列になる', () => {
        const text = '【さくっとタスク】牛乳を買いに行く用事のタスク の通知';
        const encoded = encodeHeader(text);
        const words = encoded.match(/=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=/g) ?? [];
        expect(words.length).toBeGreaterThan(1);
        const decoded = words
            .map((w) => decodeBase64Utf8(w.replace(/^=\?UTF-8\?B\?|\?=$/g, '')))
            .join('');
        expect(decoded).toBe(text);
        // 1語は75文字以内（RFC2047）
        for (const w of words) expect(w.length).toBeLessThanOrEqual(75);
    });

    it('改行を含む題名でもヘッダーが分断されない', () => {
        const encoded = encodeHeader('件名\r\nBcc: attacker@example.com');
        expect(encoded).not.toMatch(/[\r\n]/);
    });
});

describe('isSafeEmailAddress', () => {
    it('通常のアドレスは許可、改行・空白・複数宛先は拒否', () => {
        expect(isSafeEmailAddress('user@example.com')).toBe(true);
        expect(isSafeEmailAddress('user@example.com\r\nBcc: a@b.com')).toBe(false);
        expect(isSafeEmailAddress('a@b.com, c@d.com')).toBe(false);
        expect(isSafeEmailAddress('not-an-email')).toBe(false);
    });
});

describe('buildRawMail', () => {
    const from = { name: 'さくっとタスク', address: 'noreply@example.com' };
    const raw = buildRawMail(
        { to: 'user@example.com', subject: '【テスト】通知', text: '一行目\n二行目' },
        from,
        new Date('2026-11-28T00:00:00Z')
    );

    it('必須ヘッダーを含む', () => {
        expect(raw).toContain('To: user@example.com');
        expect(raw).toContain('Content-Type: text/plain; charset=UTF-8');
        expect(raw).toContain('Content-Transfer-Encoding: base64');
        expect(raw).toMatch(/Message-ID: <[0-9a-f-]+@example\.com>/);
    });

    it('本文を復元でき、改行はCRLFになる', () => {
        const body = raw.split('\r\n\r\n')[1].replace(/\r\n/g, '');
        expect(decodeBase64Utf8(body)).toBe('一行目\r\n二行目');
    });

    it('toBase64 は日本語を往復できる', () => {
        expect(decodeBase64Utf8(toBase64('あいう🙂'))).toBe('あいう🙂');
    });
});
