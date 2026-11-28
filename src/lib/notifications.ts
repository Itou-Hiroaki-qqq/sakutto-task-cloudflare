import { getDB } from './db';
import { isSafeEmailAddress, type MailMessage } from './mail';
import { format, isSameDay } from 'date-fns';
import { ja } from 'date-fns/locale';
import { shouldIncludeRecurringTaskWithExclusions } from './tasks';

// 通知送信が必要なタスクを取得
export async function getTasksToNotify(
    targetDate: Date,
    targetTime: string // HH:mm形式
): Promise<
    Array<{
        taskId: string;
        userId: string;
        title: string;
        dueDate: Date;
        notificationTime: string;
    }>
> {
    const db = await getDB();

    const { results: tasks } = await db
        .prepare(`
            SELECT
                t.id as task_id, t.user_id, t.title, t.due_date, t.notification_time,
                tr.type as recurrence_type, tr.custom_days, tr.custom_unit,
                tr.weekdays as recurrence_weekdays
            FROM tasks t
            LEFT JOIN task_recurrences tr ON t.id = tr.task_id
            WHERE
                t.notification_enabled = 1
                AND TRIM(t.notification_time) = TRIM(?)
        `)
        .bind(targetTime)
        .all<any>();

    const result: Array<{
        taskId: string;
        userId: string;
        title: string;
        dueDate: Date;
        notificationTime: string;
    }> = [];

    for (const task of tasks) {
        const taskDueDate = new Date(task.due_date);
        taskDueDate.setHours(0, 0, 0, 0);

        if (!task.recurrence_type) {
            if (isSameDay(taskDueDate, targetDate)) {
                result.push({
                    taskId: task.task_id,
                    userId: task.user_id,
                    title: task.title,
                    dueDate: taskDueDate,
                    notificationTime: task.notification_time,
                });
            }
        } else {
            // 除外日を取得してからチェック
            const { results: exclusionRows } = await db
                .prepare('SELECT excluded_date, exclusion_type FROM task_exclusions WHERE task_id = ?')
                .bind(task.task_id)
                .all<any>();

            const exclusions = exclusionRows.map((ex: any) => ({
                excluded_date: new Date(ex.excluded_date),
                exclusion_type: ex.exclusion_type,
            }));

            const weekdays = task.recurrence_weekdays
                ? (() => { try { return JSON.parse(task.recurrence_weekdays); } catch { return null; } })()
                : null;

            const shouldInclude = shouldIncludeRecurringTaskWithExclusions(
                task.task_id,
                task.recurrence_type,
                taskDueDate,
                targetDate,
                task.custom_days ?? null,
                task.custom_unit ?? null,
                weekdays,
                exclusions
            );

            if (shouldInclude) {
                result.push({
                    taskId: task.task_id,
                    userId: task.user_id,
                    title: task.title,
                    dueDate: taskDueDate,
                    notificationTime: task.notification_time,
                });
            }
        }
    }

    return result;
}

// 通知メールの内容を作る（実際の送信は custom-worker.ts が Cloudflare のメール機能で行う）
export function buildNotificationMessage(
    email: string,
    taskTitle: string,
    dueDate: Date,
    notificationTime: string
): MailMessage {
    const formattedDate = format(dueDate, 'yyyy年M月d日(E)', { locale: ja });
    return {
        to: email,
        subject: `【さくっとタスク】${taskTitle} の通知`,
        text: [
            'タスクの期日・通知時刻になりました。',
            '',
            `タスク: ${taskTitle}`,
            `期日: ${formattedDate}`,
            `通知時刻: ${notificationTime}`,
            '',
            'このメールは、さくっとタスクの通知設定により自動送信されました。',
        ].join('\n'),
    };
}

// 指定日・時刻に送るべき通知メールをすべて作る
export async function collectNotificationMessages(
    targetDate: Date,
    targetTime: string
): Promise<MailMessage[]> {
    const db = await getDB();
    const tasks = await getTasksToNotify(targetDate, targetTime);
    const messages: MailMessage[] = [];

    for (const task of tasks) {
        const setting = await db
            .prepare('SELECT email, email_notification_enabled FROM user_notification_settings WHERE user_id = ? LIMIT 1')
            .bind(task.userId)
            .first<any>();

        if (!setting || setting.email_notification_enabled !== 1 || !setting.email) continue;
        if (!isSafeEmailAddress(setting.email)) {
            console.error(`[Notification] Invalid email address for user ${task.userId}`);
            continue;
        }

        messages.push(buildNotificationMessage(setting.email, task.title, task.dueDate, task.notificationTime));
    }

    return messages;
}
