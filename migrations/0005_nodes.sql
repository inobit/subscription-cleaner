-- 节点统一表：手动节点（source_tag=''）与节点源同步下来的节点同构
-- fingerprint 仅节点源节点有值，用于同步对账与跨源去重
CREATE TABLE IF NOT EXISTS nodes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_tag TEXT NOT NULL DEFAULT '',
  fingerprint TEXT,
  data TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  last_test_ms INTEGER,
  last_test_at TEXT,
  last_test_ok INTEGER,
  updated_at TEXT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_nodes_source_fp
  ON nodes(source_tag, fingerprint) WHERE fingerprint IS NOT NULL;

-- 把手动节点表里的存量数据搬过来（只搬一次）
INSERT INTO nodes (source_tag, data, enabled, updated_at)
SELECT '', data, 1, datetime('now') FROM proxies
WHERE NOT EXISTS (SELECT 1 FROM nodes);
