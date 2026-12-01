-- 全局设置（键值对），例如测速使用的测试地址
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
