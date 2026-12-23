import type { LumiFetchApi } from '../preload/index';

declare global {
  interface Window {
    lumifetch: LumiFetchApi;
  }
}
export {};
