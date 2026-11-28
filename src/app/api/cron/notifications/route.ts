import { NextRequest, NextResponse } from 'next/server';
import { collectNotificationMessages } from '@/lib/notifications';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { format } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';

// 毎分、Cloudflare の Cron Trigger（wrangler.toml の [triggers]）で呼ばれる。
// custom-worker.ts の scheduled() がこのエンドポイントを内部呼び出しし、
// 返ってきた「いま送るべきメール」を Cloudflare のメール機能（send_email）で送信する。
// このエンドポイント自身はメールを送らない（宛先・本文が返るため CRON_SECRET で必ず認証する）。
export async function POST(request: NextRequest) {
    try {
        const { env } = await getCloudflareContext({ async: true });

        // 認証（秘密の値が未設定のときは、誰でも呼べてしまうため拒否する）
        const cronSecret = env.CRON_SECRET;
        const authHeader = request.headers.get('authorization');
        if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const jstTime = toZonedTime(new Date(), 'Asia/Tokyo');
        const currentDate = format(jstTime, 'yyyy-MM-dd');
        const currentTime = format(jstTime, 'HH:mm');

        const messages = await collectNotificationMessages(jstTime, currentTime);

        return NextResponse.json({
            success: true,
            date: currentDate,
            time: currentTime,
            messages,
        });
    } catch (error) {
        console.error('Failed to process notifications:', error);
        return NextResponse.json(
            {
                success: false,
                error: error instanceof Error ? error.message : 'Unknown error',
            },
            { status: 500 }
        );
    }
}
