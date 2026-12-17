import { installPageHook } from './installHook';

if (typeof window !== 'undefined') {
  installPageHook(window);
}
