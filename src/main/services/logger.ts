import fs from 'node:fs';
import path from 'node:path';
import { desensitizeText, getLogsDir } from '../utils/paths';

type LogLevel = 'INFO' | 'WARN' | 'ERROR';

interface LogEntry {
  ts: string;
  level: LogLevel;
  scope: string;
  message: string;
}

class AppLogger {
  private entries: LogEntry[] = [];
  private readonly maxEntries = 400;

  private append(level: LogLevel, scope: string, message: string) {
    const safeMsg = desensitizeText(message);
    const entry: LogEntry = {
      ts: new Date().toISOString(),
      level,
      scope,
      message: safeMsg,
    };
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.shift();
    }

    try {
      const logFile = path.join(getLogsDir(), 'lumifetch.log');
      const line = `[${entry.ts}] [${level}] [${scope}] ${safeMsg}\n`;
      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 2 * 1024 * 1024) {
        fs.renameSync(logFile, path.join(getLogsDir(), 'lumifetch.prev.log'));
      }
      fs.appendFileSync(logFile, line, 'utf8');
    } catch {
      // Never throw from logger
    }
  }

  info(scope: string, message: string) {
    this.append('INFO', scope, message);
  }

  warn(scope: string, message: string) {
    this.append('WARN', scope, message);
  }

  error(scope: string, message: string) {
    this.append('ERROR', scope, message);
  }

  getDesensitizedLog(limit = 150): string {
    const slice = this.entries.slice(-limit);
    return slice.map((e) => `[${e.ts}] [${e.level}] [${e.scope}] ${e.message}`).join('\n');
  }
}

export const logger = new AppLogger();
