import { MAILTO } from '@/features/composer/prefill';

const PAIRING = /^(?:openmailbox|com\.soluce\.openmailbox):\/\/\/?pair\/?\?(.+)$/i;
const SIGN_IN_ANSWER = /^[\w.+-]+:\/\/?(oauth|oauth2redirect)\b/;

export function redirectSystemPath({ path, initial }: { path: string; initial: boolean }): string {
  if (SIGN_IN_ANSWER.test(path)) return initial ? '/' : '';
  const pairing = PAIRING.exec(path);
  if (pairing) return `/settings/helper?${pairing[1]}`;
  if (MAILTO.test(path)) return `/compose?mailto=${encodeURIComponent(path)}`;
  return path.includes('expo-sharing') ? '/compose?shared=1' : path;
}
