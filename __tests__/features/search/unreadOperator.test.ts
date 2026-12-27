import { hasUnreadOperator, withUnreadOperator, withoutUnreadOperator } from '@/features/search/unreadOperator';

describe('unread operator', () => {
  it('finds the operator wherever it is typed, in any case', () => {
    expect(hasUnreadOperator('atlas is:unread')).toBe(true);
    expect(hasUnreadOperator('IS:UNREAD atlas')).toBe(true);
    expect(hasUnreadOperator('atlas is:unread budget')).toBe(true);
    expect(hasUnreadOperator('atlas is:unreadish')).toBe(false);
    expect(hasUnreadOperator('atlas')).toBe(false);
    expect(hasUnreadOperator('')).toBe(false);
  });

  it('adds the operator once, keeping the words that are already there', () => {
    expect(withUnreadOperator('atlas')).toBe('atlas is:unread');
    expect(withUnreadOperator('  atlas  ')).toBe('atlas is:unread');
    expect(withUnreadOperator('atlas is:unread')).toBe('atlas is:unread');
    expect(withUnreadOperator('')).toBe('is:unread');
  });

  it('removes every copy of the operator and leaves the rest alone', () => {
    expect(withoutUnreadOperator('atlas is:unread')).toBe('atlas');
    expect(withoutUnreadOperator('is:unread atlas IS:UNREAD budget')).toBe('atlas budget');
    expect(withoutUnreadOperator('is:unread')).toBe('');
    expect(withoutUnreadOperator('atlas')).toBe('atlas');
  });
});
