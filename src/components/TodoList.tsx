'use client';

import { MutableRefObject, useEffect, useRef, useState } from 'react';
import { DisplayTask } from '@/types/database';
import { format } from 'date-fns';
import { ja } from 'date-fns/locale';
import { ensureHolidaysLoaded, getHolidayWithRemote, subscribeHolidaysLoaded } from '@/lib/holidaysClient';
import Link from 'next/link';

interface TodoListProps {
    date: Date;
    tasks: DisplayTask[];
    onToggleCompletion: (taskId: string, completed: boolean) => void;
    memorials?: Array<{ id: string; title: string }>;
    /** 並び替えが確定したとき。同じグループ内の表示ID（DisplayTask.id）を新しい順番で渡す */
    onReorder?: (orderedIds: string[]) => void;
    /** 並び替え操作中は true（親の「横スワイプでメモを開く」を止めるため） */
    dragGestureRef?: MutableRefObject<boolean>;
}

/** 長押しと判定するまでの時間(ms)（スマホ） */
const LONG_PRESS_MS = 450;
/** この距離(px)動いたらドラッグ開始（PC）／長押し前ならスクロール扱い（スマホ） */
const MOVE_THRESHOLD = 8;

// 並び替えはこのグループの中だけで行う（未完了 → 引継ぎ → 完了 の区分けは崩さない）
function groupOf(task: DisplayTask): string {
    return `${task.completed ? 1 : 0}-${task.is_carryover ? 1 : 0}`;
}

export default function TodoList({
    date,
    tasks,
    onToggleCompletion,
    memorials = [],
    onReorder,
    dragGestureRef,
}: TodoListProps) {
    const [, forceHolidayRerender] = useState(0);
    // ドラッグ中だけ使う、画面上の並び（表示IDの配列）
    const [liveOrder, setLiveOrder] = useState<string[] | null>(null);
    // 持ち上げているタスク（長押し成立・ドラッグ中）
    const [activeId, setActiveId] = useState<string | null>(null);
    const liveOrderRef = useRef<string[] | null>(null);
    const finishRef = useRef<((commit: boolean) => void) | null>(null);

    useEffect(() => {
        ensureHolidaysLoaded(date.getFullYear());
        return subscribeHolidaysLoaded(() => forceHolidayRerender(n => n + 1));
    }, [date]);

    // 画面を離れるときは、ドラッグ用のリスナーを必ず外す
    useEffect(() => () => finishRef.current?.(false), []);

    const holiday = getHolidayWithRemote(date);
    const dateStr = format(date, 'yyyy年M月d日(E)', { locale: ja });

    // ソート: 未完了(通常) → 未完了(引継ぎ) → 完了(通常) → 完了(引継ぎ)
    const sortedTasks = tasks
        .map((task, index) => ({ task, index }))
        .sort((a, b) => {
            // 1. 完了状態で分ける（未完了が先）
            if (a.task.completed !== b.task.completed) {
                return a.task.completed ? 1 : -1;
            }
            // 2. 同じ完了状態内で、引継ぎタスクは後ろ
            const aCarryover = a.task.is_carryover ? 1 : 0;
            const bCarryover = b.task.is_carryover ? 1 : 0;
            if (aCarryover !== bCarryover) {
                return aCarryover - bCarryover;
            }
            // 3. 元の順序（サーバーが手動の並び順を反映済み）を維持
            return a.index - b.index;
        })
        .map(({ task }) => task);

    const byId = new Map(sortedTasks.map((t) => [t.id, t]));
    const displayTasks = liveOrder
        ? (liveOrder.map((id) => byId.get(id)).filter(Boolean) as DisplayTask[])
        : sortedTasks;

    const handlePointerDown = (e: React.PointerEvent, task: DisplayTask) => {
        if (!onReorder) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        // チェックボックスの操作はドラッグにしない
        if ((e.target as Element).closest('input')) return;

        finishRef.current?.(false);
        if (dragGestureRef) dragGestureRef.current = false;

        const pointerId = e.pointerId;
        const isTouch = e.pointerType !== 'mouse';
        const startX = e.clientX;
        const startY = e.clientY;
        const id = task.id;
        const group = groupOf(task);
        const initialOrder = sortedTasks.map((t) => t.id);
        const groupById = new Map(sortedTasks.map((t) => [t.id, groupOf(t)]));
        let armed = false;   // 長押しが成立した（スマホ）
        let dragging = false; // 実際に動かし始めた
        let timer: number | undefined;

        const markGesture = () => {
            if (dragGestureRef) dragGestureRef.current = true;
        };

        const begin = () => {
            dragging = true;
            markGesture();
            liveOrderRef.current = initialOrder;
            setLiveOrder(initialOrder);
            setActiveId(id);
        };

        const onMove = (ev: PointerEvent) => {
            if (ev.pointerId !== pointerId) return;
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            const dist = Math.hypot(dx, dy);

            if (!dragging) {
                if (isTouch) {
                    // 長押し前に動いた → スクロールとみなす
                    if (!armed) {
                        if (dist > MOVE_THRESHOLD) finish(false);
                        return;
                    }
                    begin();
                } else {
                    if (dist <= MOVE_THRESHOLD) return;
                    // 横向きの動きは「メモを開くスワイプ」に任せる
                    if (Math.abs(dx) > Math.abs(dy)) {
                        finish(false);
                        return;
                    }
                    begin();
                }
            }

            // 指（マウス）の下にあるタスクを探し、同じグループならその位置へ移す
            const overEl = document
                .elementFromPoint(ev.clientX, ev.clientY)
                ?.closest('[data-todo-id]') as HTMLElement | null;
            if (!overEl) return;
            const overId = overEl.dataset.todoId;
            if (!overId || overId === id || groupById.get(overId) !== group) return;

            const order = liveOrderRef.current;
            if (!order) return;
            const from = order.indexOf(id);
            const to = order.indexOf(overId);
            if (from < 0 || to < 0) return;
            const next = [...order];
            next.splice(from, 1);
            next.splice(to, 0, id);
            liveOrderRef.current = next;
            setLiveOrder(next);
        };

        // 長押し後・ドラッグ中は画面のスクロールを止める
        const blockTouchScroll = (te: TouchEvent) => {
            if (armed || dragging) te.preventDefault();
        };

        const onUp = (ev: PointerEvent) => {
            if (ev.pointerId !== pointerId) return;
            finish(true);
        };
        const onCancel = (ev: PointerEvent) => {
            if (ev.pointerId !== pointerId) return;
            finish(false);
        };

        const finish = (commit: boolean) => {
            window.clearTimeout(timer);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onCancel);
            window.removeEventListener('touchmove', blockTouchScroll);
            finishRef.current = null;

            if (armed || dragging) {
                // 指を離した直後の click（リンクでタスク画面へ移動してしまう）を打ち消す
                const swallow = (ce: Event) => {
                    ce.preventDefault();
                    ce.stopPropagation();
                };
                window.addEventListener('click', swallow, { capture: true, once: true });
                window.setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 300);
                // 同じ pointerup で動く「メモを開くスワイプ」の判定が終わってから戻す
                window.setTimeout(() => {
                    if (dragGestureRef) dragGestureRef.current = false;
                }, 0);
            }

            const finalOrder = liveOrderRef.current;
            liveOrderRef.current = null;
            setActiveId(null);
            setLiveOrder(null);

            if (commit && dragging && finalOrder && finalOrder.join('\n') !== initialOrder.join('\n')) {
                onReorder(finalOrder.filter((x) => groupById.get(x) === group));
            }
        };

        if (isTouch) {
            timer = window.setTimeout(() => {
                armed = true;
                markGesture();
                setActiveId(id);
                try { navigator.vibrate?.(30); } catch { /* 振動に未対応の端末 */ }
            }, LONG_PRESS_MS);
        }

        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onCancel);
        window.addEventListener('touchmove', blockTouchScroll, { passive: false });
        finishRef.current = finish;
    };

    return (
        <div className="todo-zone">
            {holiday && (
                <div className="alert alert-info mb-4">
                    <span>{holiday.name}</span>
                </div>
            )}

            {memorials.map((memorial) => (
                <div key={memorial.id} className="alert alert-success mb-4">
                    <span>{memorial.title}</span>
                </div>
            ))}

            <h2 className="text-xl font-bold mb-4">{dateStr}</h2>

            <div className="space-y-2">
                {displayTasks.map((task) => (
                    <TodoItem
                        key={task.id}
                        task={task}
                        onToggleCompletion={onToggleCompletion}
                        active={activeId === task.id}
                        draggable={!!onReorder}
                        onPointerDown={(e) => handlePointerDown(e, task)}
                    />
                ))}

                {tasks.length === 0 && (
                    <div className="text-center text-base-content/50 py-8">
                        この日にタスクはありません
                    </div>
                )}
            </div>
        </div>
    );
}

function TodoItem({
    task,
    onToggleCompletion,
    active,
    draggable,
    onPointerDown,
}: {
    task: DisplayTask;
    onToggleCompletion: (taskId: string, completed: boolean) => void;
    active: boolean;
    draggable: boolean;
    onPointerDown: (e: React.PointerEvent) => void;
}) {
    const handleCheckboxChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        onToggleCompletion(task.task_id, e.target.checked);
    };

    // 引継ぎタスクの場合は original_date を使ったURLでリンク先を設定する
    const taskLinkHref = task.is_carryover
        ? `/task?taskId=${task.task_id}&date=${format(task.original_date!, 'yyyy-MM-dd')}&carryover=true&returnUrl=${encodeURIComponent('/top')}`
        : `/task?taskId=${task.task_id}&date=${format(task.date, 'yyyy-MM-dd')}&returnUrl=${encodeURIComponent('/top')}`;

    return (
        <div
            data-todo-id={task.id}
            onPointerDown={onPointerDown}
            // スマホの長押しで出るメニュー（リンクを開く等）を出さない
            onContextMenu={draggable ? (e) => e.preventDefault() : undefined}
            className={`flex items-center gap-3 p-3 rounded-lg shadow hover:shadow-md transition-shadow select-none [-webkit-touch-callout:none] ${
                task.is_carryover ? 'bg-warning/10' : 'bg-base-100'
            } ${active ? 'relative z-10 scale-[1.02] shadow-lg ring-2 ring-primary' : ''}`}
        >
            <input
                type="checkbox"
                className="checkbox checkbox-primary"
                checked={task.completed}
                onChange={handleCheckboxChange}
            />
            <Link
                href={taskLinkHref}
                draggable={false}
                onDragStart={(e) => e.preventDefault()}
                className={`flex-1 cursor-pointer ${task.completed
                    ? 'line-through text-base-content/50'
                    : 'text-base-content'
                    }`}
            >
                <div className="flex items-center gap-2">
                    {task.is_carryover && (
                        <span className="material-icons text-warning text-sm">warning</span>
                    )}
                    {task.notification_time && (
                        <span className="badge badge-outline badge-sm">
                            {task.notification_time}
                        </span>
                    )}
                    <span className="whitespace-pre-line">{task.title}</span>
                </div>
            </Link>
        </div>
    );
}
