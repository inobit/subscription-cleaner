-- 配置拉取记录：谁在什么时候、从哪个 IP 拉了哪份配置（管理界面右侧卡片展示）
-- 保留最近若干条即可，写入时不做裁剪，读取记录时按 id 裁剪
CREATE TABLE IF NOT EXISTS config_reads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  target TEXT NOT NULL,
  profile TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  outcome TEXT NOT NULL DEFAULT 'ok'
);

CREATE INDEX IF NOT EXISTS idx_config_reads_id ON config_reads(id);
