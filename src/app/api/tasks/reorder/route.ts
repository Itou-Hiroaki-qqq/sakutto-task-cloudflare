import { NextRequest, NextResponse } from 'next/server';
import { getAuthUser } from '@/lib/auth';
import { getDB } from '@/lib/db';
import { assignSortOrders } from '@/lib/tasks';

const MAX_IDS = 200;
// D1のバインドパラメータ上限(100)を超えないように分割する
const BATCH_SIZE = 50;

// ToDoの並び順を保存する。body: { taskIds: string[] }（新しい並び順。上から順）
export async function POST(request: NextRequest) {
    try {
        const payload = await getAuthUser(request);
        if (!payload) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        const body = await request.json().catch(() => null) as any;
        const taskIds = body?.taskIds;
        if (
            !Array.isArray(taskIds) ||
            taskIds.length === 0 ||
            taskIds.length > MAX_IDS ||
            !taskIds.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 64) ||
            new Set(taskIds).size !== taskIds.length
        ) {
            return NextResponse.json({ error: 'Invalid parameters' }, { status: 400 });
        }

        const db = await getDB();

        // 自分のタスクだけを対象にする（今の番号も一緒に取る）
        const current = new Map<string, number | null>();
        for (let i = 0; i < taskIds.length; i += BATCH_SIZE) {
            const batch: string[] = taskIds.slice(i, i + BATCH_SIZE);
            const { results } = await db
                .prepare(
                    `SELECT id, sort_order FROM tasks WHERE user_id = ? AND id IN (${batch.map(() => '?').join(',')})`
                )
                .bind(payload.uid, ...batch)
                .all<{ id: string; sort_order: number | null }>();
            for (const row of results) current.set(row.id, row.sort_order);
        }
        if (current.size !== taskIds.length) {
            return NextResponse.json({ error: 'Task not found' }, { status: 404 });
        }

        const maxRow = await db
            .prepare('SELECT MAX(sort_order) AS max_order FROM tasks WHERE user_id = ?')
            .bind(payload.uid)
            .first<{ max_order: number | null }>();

        const orders = assignSortOrders(taskIds, current, maxRow?.max_order ?? 0);

        const statements = taskIds.map((id: string) =>
            db
                .prepare('UPDATE tasks SET sort_order = ? WHERE id = ? AND user_id = ?')
                .bind(orders.get(id)!, id, payload.uid)
        );
        await db.batch(statements);

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('Error reordering tasks:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
