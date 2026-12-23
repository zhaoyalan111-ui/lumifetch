import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { logger } from './logger';

const MEDIA_MIME_MAP: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/opus',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Local loopback HTTP/1.1 media streaming server (127.0.0.1 ephemeral port, per-session token).
 * Provides full RFC 7233 byte-range seeking for HTML5 <audio> and <video> elements without
 * Electron custom-protocol Readable.toWeb demuxer bugs.
 */
export class LocalMediaServer {
  private server: http.Server | null = null;
  private readonly token = randomBytes(24).toString('hex');
  private port = 0;

  getBaseUrl(): string {
    if (!this.port) return '';
    return `http://127.0.0.1:${this.port}/media?token=${this.token}`;
  }

  start(): Promise<string> {
    if (this.server && this.port) {
      return Promise.resolve(this.getBaseUrl());
    }

    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        try {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/media' || reqUrl.searchParams.get('token') !== this.token) {
            res.writeHead(403, { 'Content-Type': 'text/plain' });
            res.end('Forbidden');
            return;
          }

          const rawPath = reqUrl.searchParams.get('path');
          if (!rawPath) {
            res.writeHead(400, { 'Content-Type': 'text/plain' });
            res.end('Missing path');
            return;
          }

          const resolvedPath = path.resolve(rawPath);
          if (!fs.existsSync(resolvedPath)) {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not Found');
            return;
          }

          const stat = fs.statSync(resolvedPath);
          if (!stat.isFile()) {
            res.writeHead(403, { 'Content-Type': 'text/plain' });
            res.end('Not a file');
            return;
          }

          const ext = path.extname(resolvedPath).toLowerCase();
          const contentType = MEDIA_MIME_MAP[ext];
          if (!contentType) {
            res.writeHead(415, { 'Content-Type': 'text/plain' });
            res.end('Unsupported media type');
            return;
          }

          const fileSize = stat.size;
          const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;
          const baseHeaders: http.OutgoingHttpHeaders = {
            'Content-Type': contentType,
            'Accept-Ranges': 'bytes',
            ETag: etag,
            'Cache-Control': 'no-cache',
          };

          if (req.method === 'HEAD') {
            res.writeHead(200, { ...baseHeaders, 'Content-Length': String(fileSize) });
            res.end();
            return;
          }

          const rangeHeader = req.headers.range;
          if (rangeHeader) {
            let start = 0;
            let end = fileSize - 1;
            const rangeMatch = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
            if (!rangeMatch || (!rangeMatch[1] && !rangeMatch[2])) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }

            if (rangeMatch[1] === '') {
              // Suffix range: bytes=-500
              const suffixLen = Number(rangeMatch[2]);
              start = Math.max(0, fileSize - suffixLen);
              end = fileSize - 1;
            } else {
              start = Number(rangeMatch[1]);
              end = rangeMatch[2] ? Math.min(Number(rangeMatch[2]), fileSize - 1) : fileSize - 1;
            }

            if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || start > end) {
              res.writeHead(416, { 'Content-Range': `bytes */${fileSize}` });
              res.end();
              return;
            }

            const chunkSize = end - start + 1;
            res.writeHead(206, {
              ...baseHeaders,
              'Content-Length': String(chunkSize),
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            });

            const stream = fs.createReadStream(resolvedPath, { start, end, highWaterMark: 256 * 1024 });
            req.on('close', () => stream.destroy());
            res.on('close', () => stream.destroy());
            stream.on('error', () => {
              if (!res.headersSent) res.writeHead(500);
              res.end();
            });
            stream.pipe(res);
            return;
          }

          res.writeHead(200, { ...baseHeaders, 'Content-Length': String(fileSize) });
          const stream = fs.createReadStream(resolvedPath, { highWaterMark: 256 * 1024 });
          req.on('close', () => stream.destroy());
          res.on('close', () => stream.destroy());
          stream.on('error', () => {
            if (!res.headersSent) res.writeHead(500);
            res.end();
          });
          stream.pipe(res);
        } catch {
          if (!res.headersSent) res.writeHead(500);
          res.end();
        }
      });

      server.on('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          this.port = addr.port;
          this.server = server;
          logger.info('media-server', `Loopback media server listening on 127.0.0.1:${this.port}`);
          resolve(this.getBaseUrl());
        } else {
          reject(new Error('Failed to bind loopback media server'));
        }
      });
    });
  }

  stop() {
    if (this.server) {
      try {
        this.server.close();
      } catch {
        // ignore
      }
      this.server = null;
      this.port = 0;
    }
  }
}
