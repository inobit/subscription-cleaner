/**
 * 界面统一时间格式：yyyy/mm/dd hh:MM:ss，时区固定 Asia/Shanghai
 * 不依赖浏览器本地时区，避免不同机器显示不一致
 */
const formatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

/**
 * 把时间戳 / ISO 字符串格式化为 yyyy/mm/dd hh:MM:ss
 * @param value 毫秒时间戳、ISO 字符串或 Date
 * @param fallback 无效值时返回的内容
 */
export function formatTime(value: string | number | Date | null | undefined, fallback = '—'): string {
  if (value === null || value === undefined || value === '') return fallback;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  const parts = formatter.formatToParts(date);
  const pick = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('year')}/${pick('month')}/${pick('day')} ${pick('hour')}:${pick('minute')}:${pick('second')}`;
}
