const OPERATOR = /^is:unread$/i;

const tokens = (text: string) => text.split(/\s+/).filter(Boolean);

export const hasUnreadOperator = (text: string) => tokens(text).some((token) => OPERATOR.test(token));

export const withoutUnreadOperator = (text: string) =>
  tokens(text)
    .filter((token) => !OPERATOR.test(token))
    .join(' ');

export const withUnreadOperator = (text: string) => [...tokens(withoutUnreadOperator(text)), 'is:unread'].join(' ');
