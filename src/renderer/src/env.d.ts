import type { OverclockApi } from '@core/types';

declare global {
  interface Window {
    overclock?: OverclockApi;
  }
}
