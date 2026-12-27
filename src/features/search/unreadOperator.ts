// The unread filter lives in the search text, as `is:unread`, so the query
// string is the only record of it: the chip reads its state from here and
// edits the text, and the store strips the operator out before searching.
const OPERATOR = /^is:unread$/i;

const tokens = (text: string) => text.split(/\s+/).filter(Boolean);

export const hasUnreadOperator = (text: string) => tokens(text).some((token) => OPERATOR.test(token));

export const withoutUnreadOperator = (text: string) =>
  tokens(text)
    .filter((token) => !OPERATOR.test(token))
    .join(' ');

export const withUnreadOperator = (text: string) => [...tokens(withoutUnreadOperator(text)), 'is:unread'].join(' ');
