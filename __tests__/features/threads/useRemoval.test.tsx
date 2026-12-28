import { useState } from 'react';
import { Dimensions } from 'react-native';
import { act, renderHook } from '@testing-library/react-native';

import { Archive, Trash2 } from 'lucide-react-native';

import { STRIP_HOLD_MS, STRIP_WIPE_MS } from '@/features/threads/feedback';
import { useRemoval } from '@/features/threads/useRemoval';
import { useSettingsStore } from '@/stores/settingsStore';

const reanimated = jest.requireMock<{
  useSharedValue: (initial: unknown) => { value: unknown };
  useAnimatedStyle: (updater: () => object) => object;
  withTiming: (target: number, config?: object, callback?: (finished: boolean) => void) => number;
  measure: (ref: unknown) => { height: number } | null;
}>('react-native-reanimated');

const ROW_FRAME = { x: 0, y: 0, width: 390, height: 88, pageX: 0, pageY: 120 };

let animatedStyle: () => object = () => ({});

describe('useRemoval', () => {
  beforeEach(() => {
    useSettingsStore.setState({ reduceMotion: false });
    jest.spyOn(reanimated, 'useSharedValue').mockImplementation((initial) => useState(() => ({ value: initial }))[0]);
    jest.spyOn(reanimated, 'useAnimatedStyle').mockImplementation((updater) => {
      animatedStyle = updater;
      return {};
    });
    jest.spyOn(reanimated, 'measure').mockReturnValue(ROW_FRAME);
  });
  afterEach(() => jest.restoreAllMocks());

  it('collapses the row from the height it measures once the row has slid off its side', async () => {
    const stylesWhenAnimationsStart: object[] = [];
    jest.spyOn(reanimated, 'withTiming').mockImplementation((target, _config, callback) => {
      stylesWhenAnimationsStart.push(animatedStyle());
      callback?.(true);
      return target;
    });
    const { result } = renderHook(() => useRemoval('thread-1'));
    await act(() => result.current.remove('right'));
    expect(reanimated.measure).toHaveBeenCalledWith(result.current.ref);
    expect(stylesWhenAnimationsStart[1]).toMatchObject({ height: ROW_FRAME.height });
    expect(result.current.removing.current).toBe(true);
    expect(animatedStyle()).toEqual({ height: 0, transform: [{ translateX: -Dimensions.get('window').width }] });
  });

  it('puts a recycled row back to full height without offset when its key changes', async () => {
    const { result, rerender } = renderHook(({ removalKey }: { removalKey: string }) => useRemoval(removalKey), { initialProps: { removalKey: 'thread-1' } });
    await act(() => result.current.remove('left'));
    expect(animatedStyle()).toEqual({ height: 0, transform: [{ translateX: Dimensions.get('window').width }] });
    rerender({ removalKey: 'thread-2' });
    expect(animatedStyle()).toEqual({ height: 'auto', transform: [{ translateX: 0 }] });
    expect(result.current.removing.current).toBe(false);
  });

  it('puts the row back when it is restored after sliding away', async () => {
    const { result } = renderHook(() => useRemoval('thread-1'));
    await act(() => result.current.remove('right'));
    act(() => result.current.restore());
    expect(animatedStyle()).toEqual({ height: 'auto', transform: [{ translateX: 0 }] });
    expect(result.current.removing.current).toBe(false);
  });

  it('collapses without sliding when reduceMotion is on', async () => {
    useSettingsStore.setState({ reduceMotion: true });
    const withTiming = jest.spyOn(reanimated, 'withTiming');
    const { result } = renderHook(() => useRemoval('thread-1'));
    await act(() => result.current.remove('right'));
    expect(withTiming).not.toHaveBeenCalled();
    expect(animatedStyle()).toEqual({ height: 0, transform: [{ translateX: 0 }] });
    expect(result.current.removing.current).toBe(true);
  });

  it('holds the strip for the reading time before collapsing even when reduceMotion is on', async () => {
    jest.useFakeTimers();
    try {
      useSettingsStore.setState({ reduceMotion: true });
      const withTiming = jest.spyOn(reanimated, 'withTiming');
      const { result } = renderHook(() => useRemoval('thread-1'));
      const done = jest.fn();
      act(() => {
        result.current.remove('right', {
          family: 'done',
          label: 'Archived',
          Icon: Archive,
          motion: 'left',
        }).then(done);
      });
      expect(result.current.strip?.label).toBe('Archived');
      expect(withTiming).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(STRIP_HOLD_MS - 1));
      expect(done).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(1);
      });
      expect(done).toHaveBeenCalledTimes(1);
      expect(result.current.strip).toBeNull();
      expect(animatedStyle()).toEqual({ height: 0, transform: [{ translateX: 0 }] });
    } finally {
      jest.useRealTimers();
    }
  });

  it('measures the row before the strip starts rather than from inside the hold timer', () => {
    jest.useFakeTimers();
    try {
      jest.spyOn(reanimated, 'withTiming').mockImplementation((target) => target);
      const { result } = renderHook(() => useRemoval('thread-1'));
      act(() => {
        result.current.remove('right', { family: 'done', label: 'Archived', Icon: Archive, motion: 'left' });
      });
      expect(reanimated.measure).toHaveBeenCalledWith(result.current.ref);
    } finally {
      jest.useRealTimers();
    }
  });

  it('holds, wipes and collapses a strip when motion is enabled', async () => {
    jest.useFakeTimers();
    try {
      const withTiming = jest.spyOn(reanimated, 'withTiming').mockImplementation((target, _config, callback) => {
        callback?.(true);
        return target;
      });
      const { result } = renderHook(() => useRemoval('thread-1'));
      const done = jest.fn();
      act(() => {
        result.current.remove('right', {
          family: 'thrown',
          label: 'Moved to Trash',
          Icon: Trash2,
          motion: 'thrown',
        }).then(done);
      });
      expect(result.current.strip?.label).toBe('Moved to Trash');
      act(() => jest.advanceTimersByTime(STRIP_HOLD_MS));
      expect(withTiming).toHaveBeenCalledWith(1, expect.objectContaining({ duration: STRIP_WIPE_MS }));
      await act(async () => {
        jest.advanceTimersByTime(STRIP_WIPE_MS);
      });
      expect(done).toHaveBeenCalledTimes(1);
      expect(animatedStyle()).toMatchObject({ height: 0 });
    } finally {
      jest.useRealTimers();
    }
  });
});
