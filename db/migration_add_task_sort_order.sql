-- ToDoの並び替え（ドラッグ&ドロップ）用の列を追加（本番D1に1回だけ実行する）
-- 実行方法: npx wrangler d1 execute sakutto-task-db --remote --file=db/migration_add_task_sort_order.sql
-- ※ ALTER TABLE ADD COLUMN は2回実行すると「duplicate column」エラーになる（データは壊れない）
--
-- sort_order: ユーザーが手で並べた順番（小さいほど上）。
--   NULL = まだ並べ替えていない → 従来の自動の順番（時刻入り → 繰り返し → 登録順）で、並べ替え済みのタスクの後ろに表示する。
--   並び順は日付をまたいで共通（繰り返しタスクも1つの順番を持つ）。

ALTER TABLE tasks ADD COLUMN sort_order INTEGER;
