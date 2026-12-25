import { router } from 'expo-router';
import { View } from 'react-native';
import { LinkButton } from '@/components/ui/LinkButton';
import { space } from '@/theme/tokens';

function HomeLink() {
  return (
    <View style={{ paddingHorizontal: space[4] }}>
      <LinkButton label="Home" onPress={() => router.dismissTo('/')} />
    </View>
  );
}

/**
 * A page opened directly (refresh, deep link) is the first of its stack: there is no back button, so its header offers
 * the way home instead. Headers never show a title (useNavigationTheme); the screen's own heading names the page.
 */
export function homeWhenFirst(navigation: { getState: () => { routes: { key: string }[] } | undefined }, route: { key?: string }) {
  return navigation.getState()?.routes[0]?.key === route.key ? { headerLeft: HomeLink } : null;
}
