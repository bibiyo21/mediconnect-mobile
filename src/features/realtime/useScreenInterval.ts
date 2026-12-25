import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

/** A screen under another one stays mounted: its polling stops until it is the one shown again. */
export function useScreenInterval<T>(interval: T): T | false {
  const [shown, setShown] = useState(true);
  useFocusEffect(
    useCallback(() => {
      setShown(true);
      return () => setShown(false);
    }, []),
  );
  return shown ? interval : false;
}
