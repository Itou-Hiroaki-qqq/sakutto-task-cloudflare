import { describe, it, expect } from 'vitest';
import { assignSortOrders, compareManualOrder } from './tasks';

describe('compareManualOrder', () => {
    it('並べ替え済みどうしは番号の小さい方が先', () => {
        expect(compareManualOrder({ sort_order: 1 }, { sort_order: 3 })).toBeLessThan(0);
        expect(compareManualOrder({ sort_order: 5 }, { sort_order: 2 })).toBeGreaterThan(0);
    });
    it('並べ替え済みは未設定より先', () => {
        expect(compareManualOrder({ sort_order: 9 }, { sort_order: null })).toBe(-1);
        expect(compareManualOrder({}, { sort_order: 0 })).toBe(1);
    });
    it('どちらも未設定・同じ番号なら従来の順番に任せる(null)', () => {
        expect(compareManualOrder({ sort_order: null }, {})).toBeNull();
        expect(compareManualOrder({ sort_order: 4 }, { sort_order: 4 })).toBeNull();
    });
});

describe('assignSortOrders', () => {
    it('今の番号を新しい並び順に割り当て直す', () => {
        const current = new Map<string, number | null>([['a', 1], ['b', 5], ['c', 9]]);
        const r = assignSortOrders(['c', 'a', 'b'], current, 9);
        expect([r.get('c'), r.get('a'), r.get('b')]).toEqual([1, 5, 9]);
    });
    it('未設定のタスクには最大値より大きい番号を配る', () => {
        const current = new Map<string, number | null>([['a', null], ['b', null]]);
        const r = assignSortOrders(['b', 'a'], current, 10);
        expect(r.get('b')).toBe(11);
        expect(r.get('a')).toBe(12);
    });
    it('並べ替え済みと未設定が混ざっていても、新しい順番どおりの大小になる', () => {
        const current = new Map<string, number | null>([['a', 3], ['b', null], ['c', 7]]);
        const r = assignSortOrders(['b', 'c', 'a'], current, 7);
        expect(r.get('b')!).toBeLessThan(r.get('c')!);
        expect(r.get('c')!).toBeLessThan(r.get('a')!);
    });
    it('他の日だけに出るタスクとの前後関係を崩さない（番号の範囲が変わらない）', () => {
        // x(番号4)は別の日だけに出るタスク。a=2, b=6 を入れ替えても、4 は2と6の間のまま
        const current = new Map<string, number | null>([['a', 2], ['b', 6]]);
        const r = assignSortOrders(['b', 'a'], current, 6);
        expect(r.get('b')).toBe(2);
        expect(r.get('a')).toBe(6);
    });
    it('番号が重なっていたら、ずらして重複をなくす', () => {
        const current = new Map<string, number | null>([['a', 3], ['b', 3]]);
        const r = assignSortOrders(['b', 'a'], current, 3);
        expect(r.get('b')).toBe(3);
        expect(r.get('a')).toBe(4);
    });
});
