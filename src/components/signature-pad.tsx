import { useRef, useState } from 'react';
import { PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui';

export function SignaturePad({
  onChangeSvg,
}: {
  onChangeSvg: (svgMarkup: string | null) => void;
}) {
  const [paths, setPaths] = useState<string[]>([]);
  const pathsRef = useRef<string[]>([]);
  const currentPath = useRef('');

  function emitSvg(allPaths: string[]) {
    if (allPaths.length === 0) {
      onChangeSvg(null);
      return;
    }
    const dList = allPaths
      .map((d) => `<path d="${d}" stroke="#0f172a" stroke-width="2.5" fill="none" stroke-linecap="round"/>`)
      .join('');
    onChangeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140" viewBox="0 0 320 140">${dList}</svg>`,
    );
  }

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (evt) => {
        const { locationX, locationY } = evt.nativeEvent;
        currentPath.current = `M${locationX.toFixed(1)},${locationY.toFixed(1)}`;
        pathsRef.current = [...pathsRef.current, currentPath.current];
        setPaths([...pathsRef.current]);
      },
      onPanResponderMove: (evt) => {
        const { locationX, locationY } = evt.nativeEvent;
        currentPath.current += ` L${locationX.toFixed(1)},${locationY.toFixed(1)}`;
        pathsRef.current = [...pathsRef.current.slice(0, -1), currentPath.current];
        setPaths([...pathsRef.current]);
      },
      onPanResponderRelease: () => {
        emitSvg(pathsRef.current);
      },
    }),
  ).current;

  function clear() {
    currentPath.current = '';
    pathsRef.current = [];
    setPaths([]);
    onChangeSvg(null);
  }

  return (
    <View style={styles.wrap}>
      <ThemedText type="smallBold">Customer Signature (Sign with Finger)</ThemedText>
      <View style={styles.box} {...panResponder.panHandlers}>
        <Svg height="140" width="100%">
          {paths.map((d, i) => (
            <Path key={i} d={d} stroke="#0f172a" strokeWidth={2.5} fill="none" strokeLinecap="round" />
          ))}
        </Svg>
      </View>
      {paths.length > 0 ? <Button label="Clear Signature" variant="ghost" onPress={clear} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 6, marginTop: 4 },
  box: {
    height: 140,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#94A3B8',
    borderRadius: 8,
    overflow: 'hidden',
  },
});