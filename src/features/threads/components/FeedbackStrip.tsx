import { useCallback, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import { useTheme } from 'expo-router';

import { Typography } from '@/ui/components';

import type { StripSpec } from '../feedback';

const EDGE_WIDTH = 4;
const THROWN_SKEW = 14;
const THROWN_SHIFT = 56;

interface FeedbackStripProps {
  spec: StripSpec;
  progress: SharedValue<number>;
}

export function FeedbackStrip({ spec, progress }: FeedbackStripProps) {
  const theme = useTheme();
  const [width, setWidth] = useState(0);
  const entry = theme.feedback[spec.family];
  const isFinal = spec.final === true;
  const backgroundColor = isFinal ? (entry.finalStrip ?? entry.color) : (entry.strip ?? theme.colors.surface);
  const textColor = isFinal ? (entry.finalText ?? '#ffffff') : theme.colors.text;
  const edgeColor = entry.color;

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    if (next > 0) setWidth((current) => (current === next ? current : next));
  }, []);

  const clipStyle = useAnimatedStyle(() => {
    const fraction = progress.value;
    if (width === 0) return {};
    switch (spec.motion) {
      case 'left':
        return { transform: [{ translateX: -fraction * width }] };
      case 'right':
        return { transform: [{ translateX: fraction * width }] };
      case 'curtain':
        return { left: (fraction * width) / 2, right: (fraction * width) / 2 };
      case 'thrown':
        return {
          transform: [
            { translateX: -fraction * (width + THROWN_SHIFT) },
            { skewX: `-${THROWN_SKEW}deg` },
          ],
        };
    }
  });

  const contentStyle = useAnimatedStyle(() => {
    const fraction = progress.value;
    if (width === 0) return {};
    switch (spec.motion) {
      case 'left':
        return { transform: [{ translateX: fraction * width }] };
      case 'right':
        return { transform: [{ translateX: -fraction * width }] };
      case 'curtain':
        return { transform: [{ translateX: -(fraction * width) / 2 }] };
      case 'thrown':
        return {
          transform: [
            { skewX: `${THROWN_SKEW}deg` },
            { translateX: fraction * (width + THROWN_SHIFT) },
          ],
        };
    }
  });

  const Icon = spec.Icon;
  const edgeSide = spec.motion === 'right' ? styles.edgeLeft : styles.edgeRight;

  return (
    <View
      testID="feedback-strip"
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      aria-hidden
      onLayout={onLayout}
      style={StyleSheet.absoluteFill}
    >
      <Animated.View style={[styles.clip, { backgroundColor }, clipStyle]}>
        <View style={[styles.edge, edgeSide, { backgroundColor: edgeColor }]} />
        <Animated.View style={[styles.content, width > 0 ? { width } : StyleSheet.absoluteFill, contentStyle]}>
          <Icon size={20} color={textColor} />
          <Typography numberOfLines={1} style={[styles.label, { color: textColor }]}>
            {spec.label}
          </Typography>
        </Animated.View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  clip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 16,
  },
  edge: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: EDGE_WIDTH,
  },
  edgeLeft: { left: 0 },
  edgeRight: { right: 0 },
  label: {
    fontSize: 15,
    fontWeight: '600',
    flexShrink: 1,
  },
});
