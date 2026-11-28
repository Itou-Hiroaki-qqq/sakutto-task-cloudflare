// メールの組み立て（日本語を文字化けさせないための最小限のMIME）。
// Cloudflare 固有の部品に依存しないので、そのままテストできる。

export interface MailMessage {
    to: string;
    subject: string;
    text: string;
}

export function toBase64(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
}

/** ヘッダー用の日本語。長さの上限を超えないよう、短く区切ってエンコードする */
export function encodeHeader(text: string): string {
    const chars = Array.from(text);
    const parts: string[] = [];
    for (let i = 0; i < chars.length; i += 12) {
        parts.push(`=?UTF-8?B?${toBase64(chars.slice(i, i + 12).join(''))}?=`);
    }
    return parts.join(' ');
}

function wrap76(base64: string): string {
    return (base64.match(/.{1,76}/g) ?? []).join('\r\n');
}

/** 宛先として安全か（改行などを含むヘッダー改ざんを防ぐ） */
export function isSafeEmailAddress(address: string): boolean {
    return /^[^\s<>"',;:\\()[\]]+@[^\s<>"',;:\\()[\]]+\.[^\s<>"',;:\\()[\]]+$/.test(address);
}

export function buildRawMail(
    message: MailMessage,
    from: { name: string; address: string },
    now: Date = new Date()
): string {
    const domain = from.address.split('@')[1] ?? 'localhost';
    return [
        `From: ${encodeHeader(from.name)} <${from.address}>`,
        `To: ${message.to}`,
        `Subject: ${encodeHeader(message.subject)}`,
        `Date: ${now.toUTCString()}`,
        `Message-ID: <${crypto.randomUUID()}@${domain}>`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        wrap76(toBase64(message.text.replace(/\r?\n/g, '\r\n'))),
        '',
    ].join('\r\n');
}
