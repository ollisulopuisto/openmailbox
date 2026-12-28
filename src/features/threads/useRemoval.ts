import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Dimensions } from 'react-native';
import Animated, { Easing, measure, useAnimatedRef, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { executeOnUIRuntimeSync, scheduleOnRN } from 'react-native-worklets';

import { useSettingsStore } from '@/stores/settingsStore';

import type { Side } from './components/SwipeActions';
import {
  COLLAPSE_DURATION_MS,
  COLLAPSE_LEAD_MS,
  STRIP_FINAL_HOLD_MS,
  STRIP_HOLD_MS,
  STRIP_WIPE_MS,
  type StripSpec,
} from './feedback';

const AUTO_HEIGHT = -1;
const SLIDE_DURATION = 180;
const WIPE_EASING = Easing.bezier(0.65, 0, 0.35, 1);

export function useRemoval(key: string) {
  const ref = useAnimatedRef<Animated.View>();
  const offset = useSharedValue(0);
  const height = useSharedValue(AUTO_HEIGHT);
  const wipe = useSharedValue(0);
  const rowHeight = useSharedValue(0);
  const removing = useRef(false);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const collapseTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [strip, setStrip] = useState<StripSpec | null>(null);
  const reduceMotion = useSettingsStore((state) => state.reduceMotion);

  const clearTimers = useCallback(() => {
    if (holdTimer.current !== undefined) {
      clearTimeout(holdTimer.current);
      holdTimer.current = undefined;
    }
    if (collapseTimer.current !== undefined) {
      clearTimeout(collapseTimer.current);
      collapseTimer.current = undefined;
    }
  }, []);

  const restore = useCallback(() => {
    clearTimers();
    if (!removing.current) return;
    removing.current = false;
    offset.value = 0;
    wipe.value = 0;
    height.value = AUTO_HEIGHT;
    setStrip(null);
  }, [clearTimers, offset, wipe, height]);

  const previousKey = useRef(key);
  useLayoutEffect(() => {
    if (previousKey.current === key) return;
    previousKey.current = key;
    restore();
  }, [key, restore]);
  useEffect(() => clearTimers, [clearTimers]);

  const style = useAnimatedStyle(() => ({
    height: height.value === AUTO_HEIGHT ? 'auto' : height.value,
    transform: [{ translateX: offset.value }],
  }));

  const remove = useCallback(
    (side: Side, nextStrip?: StripSpec) =>
      new Promise<void>((resolve) => {
        clearTimers();
        removing.current = true;
        const finish = () => {
          clearTimers();
          resolve();
        };
        if (nextStrip) {
          setStrip(nextStrip);
          offset.value = 0;
          wipe.value = 0;
          // measure() is a UI-runtime worklet: called from this JS thread it returns null, which would
          // wipe a zero-height row. Take the height on the UI thread before the hold starts.
          rowHeight.value = executeOnUIRuntimeSync(() => measure(ref)?.height ?? 0)();
          const holdMs = nextStrip.final ? STRIP_FINAL_HOLD_MS : STRIP_HOLD_MS;
          holdTimer.current = setTimeout(() => {
            holdTimer.current = undefined;
            if (!removing.current) return;
            if (reduceMotion || rowHeight.value <= 0) {
              setStrip(null);
              height.value = 0;
              finish();
              return;
            }
            height.value = rowHeight.value;
            wipe.value = withTiming(1, { duration: STRIP_WIPE_MS, easing: WIPE_EASING });
            collapseTimer.current = setTimeout(() => {
              collapseTimer.current = undefined;
              if (!removing.current) return;
              height.value = withTiming(0, { duration: COLLAPSE_DURATION_MS }, () => scheduleOnRN(finish));
            }, STRIP_WIPE_MS - COLLAPSE_LEAD_MS);
          }, holdMs);
          return;
        }
        if (reduceMotion) {
          height.value = 0;
          finish();
          return;
        }
        const distance = Dimensions.get('window').width;
        offset.value = withTiming(side === 'right' ? -distance : distance, { duration: SLIDE_DURATION }, (slid) => {
          if (!slid) {
            scheduleOnRN(finish);
            return;
          }
          height.value = measure(ref)?.height ?? 0;
          height.value = withTiming(0, { duration: COLLAPSE_DURATION_MS }, () => scheduleOnRN(finish));
        });
      }),
    [clearTimers, ref, offset, wipe, height, rowHeight, reduceMotion],
  );

  return { ref, style, remove, restore, removing, strip, wipe };
}
