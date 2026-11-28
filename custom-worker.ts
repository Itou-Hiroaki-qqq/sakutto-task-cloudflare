// OpenNext が生成するワーカーを包み、Cloudflare の Cron Trigger（wrangler.toml の [triggers]）を
// 受け取れるようにする。OpenNext 標準のワーカーには scheduled() が無く、
// そのままだと毎分「Handler does not export a scheduled() function」で失敗して通知が送られない。
//
// 毎分、アプリ内の /api/cron/notifications を内部呼び出しして「いま送るべきメール」を受け取り、
// Cloudflare のメール機能（send_email バインディング SEB）で送信する。

import { EmailMessage } from 'cloudflare:email';
import { buildRawMail, isSafeEmailAddress, type MailMessage } from './src/lib/mail';
// @ts-ignore: .open-next/worker.js は `opennextjs-cloudflare build` で生成される
import handler from './.open-next/worker.js';

// @ts-ignore: OpenNext が生成するワーカーが export している Durable Object。再 export が必要
export { DOQueueHandler, DOShardedTagCache, BucketCachePurge } from './.open-next/worker.js';

const NOTIFICATION_URL = 'https://sakutto-task.chiteijin315.workers.dev/api/cron/notifications';

// 差出人は、Email Routing を有効にしたドメイン上のアドレスにする
const FROM = { name: 'さくっとタスク', address: 'noreply@hattatsu-kufu.com' };

interface WorkerEnv {
    CRON_SECRET?: string;
    SEB: { send(message: EmailMessage): Promise<void> };
}

export default {
    fetch: handler.fetch,

    async scheduled(_controller: unknown, env: WorkerEnv, ctx: { waitUntil(p: Promise<unknown>): void }) {
        const run = async () => {
            const headers: Record<string, string> = {};
            if (env.CRON_SECRET) headers.authorization = `Bearer ${env.CRON_SECRET}`;

            const res = await handler.fetch(
                new Request(NOTIFICATION_URL, { method: 'POST', headers }),
                env,
                ctx
            );
            if (!res.ok) {
                console.error(`[cron] notifications failed: ${res.status} ${await res.text()}`);
                return;
            }

            const data = await res.json() as { time: string; messages: MailMessage[] };
            let sent = 0;
            for (const message of data.messages) {
                if (!isSafeEmailAddress(message.to)) {
                    console.error('[cron] skipped: invalid recipient');
                    continue;
                }
                try {
                    await env.SEB.send(new EmailMessage(FROM.address, message.to, buildRawMail(message, FROM)));
                    sent++;
                } catch (e) {
                    console.error(`[cron] send failed: ${e instanceof Error ? e.message : String(e)}`);
                }
            }
            console.log(`[cron] ${data.time} notifications: ${sent}/${data.messages.length} sent`);
        };
        ctx.waitUntil(run());
    },
};
