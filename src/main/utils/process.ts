import { spawn, execFile, type ChildProcess } from 'node:child_process';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function killProcessTree(pid: number | undefined): Promise<void> {
  if (!pid) return Promise.resolve();
  return new Promise((resolve) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/pid', String(pid), '/t', '/f'], { windowsHide: true }, () => {
        resolve();
      });
    } else {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {
        // Already exited
      }
      resolve();
    }
  });
}

export function execBinary(
  binPath: string,
  args: string[],
  options: {
    cwd?: string;
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    signal?: AbortSignal;
    onStderrLine?: (line: string) => void;
    onStdoutLine?: (line: string) => void;
    onSpawn?: (child: ChildProcess) => void;
  } = {},
): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, {
      cwd: options.cwd,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        ...options.env,
      },
    });

    options.onSpawn?.(child);

    let stdout = '';
    let stderr = '';
    let stdoutBuf = '';
    let stderrBuf = '';
    let finished = false;
    let timer: NodeJS.Timeout | null = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const onAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      void killProcessTree(child.pid).finally(() => {
        reject(new Error('ABORTED'));
      });
    };

    if (options.signal) {
      if (options.signal.aborted) {
        onAbort();
        return;
      }
      options.signal.addEventListener('abort', onAbort, { once: true });
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        if (finished) return;
        finished = true;
        cleanup();
        void killProcessTree(child.pid).finally(() => {
          reject(new Error(`PROCESS_TIMEOUT (${options.timeoutMs}ms)`));
        });
      }, options.timeoutMs);
    }

    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stdout += text;
      if (options.onStdoutLine) {
        stdoutBuf += text;
        const parts = stdoutBuf.split(/\r?\n/);
        stdoutBuf = parts.pop() || '';
        for (const line of parts) {
          if (line.trim()) options.onStdoutLine(line);
        }
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderr += text;
      if (options.onStderrLine) {
        stderrBuf += text;
        const parts = stderrBuf.split(/[\r\n]+/);
        stderrBuf = parts.pop() || '';
        for (const line of parts) {
          if (line.trim()) options.onStderrLine(line);
        }
      }
    });

    child.on('error', (err) => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      cleanup();
      if (stdoutBuf.trim() && options.onStdoutLine) options.onStdoutLine(stdoutBuf);
      if (stderrBuf.trim() && options.onStderrLine) options.onStderrLine(stderrBuf);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}
