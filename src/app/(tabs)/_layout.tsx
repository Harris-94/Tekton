import { NativeTabs } from 'expo-router/native-tabs';
import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useUserRole } from '@/hooks/use-user-role';
import { SymbolView } from 'expo-symbols';

const allTabs = [
  {
    name: 'index',
    title: 'Summary',
    sf: { default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' },
    md: { default: 'dashboard', selected: 'dashboard' },
    techAllowed: true,
  },
  {
    name: 'estimates',
    title: 'Estimates',
    sf: { default: 'doc.text', selected: 'doc.text.fill' },
    md: { default: 'request_quote', selected: 'request_quote' },
    techAllowed: false,
  },
  {
    name: 'work-orders',
    title: 'Work Orders',
    sf: { default: 'wrench.and.screwdriver', selected: 'wrench.and.screwdriver.fill' },
    md: { default: 'construction', selected: 'construction' },
    techAllowed: true,
  },
  {
    name: 'invoices',
    title: 'Invoices',
    sf: { default: 'dollarsign.circle', selected: 'dollarsign.circle.fill' },
    md: { default: 'receipt_long', selected: 'receipt_long' },
    techAllowed: false,
  },
  {
    name: 'directory',
    title: 'Directory',
    sf: { default: 'person.2', selected: 'person.2.fill' },
    md: { default: 'groups', selected: 'groups' },
    techAllowed: false,
  },
] as const;

export default function TabLayout() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const { isTech } = useUserRole();

  const visibleTabs = isTech ? allTabs.filter((t) => t.techAllowed) : allTabs;

  if (Platform.OS === 'web') {
    return (
      <Tabs
        screenOptions={{
          headerShadowVisible: false,
          tabBarActiveTintColor: colors.accent,
          tabBarInactiveTintColor: colors.textSecondary,
          tabBarStyle: { backgroundColor: colors.background },
          headerStyle: { backgroundColor: colors.background },
          headerTintColor: colors.text,
          tabBarHideOnKeyboard: true,
        }}>
        {visibleTabs.map((tab) => (
          <Tabs.Screen
            key={tab.name}
            name={tab.name}
            options={{
              title: tab.title,
              tabBarIcon: ({ color }) => (
                <SymbolView
                  tintColor={color}
                  name={{ ios: 'house.fill', android: tab.md.default, web: tab.md.default }}
                  size={22}
                />
              ),
            }}
          />
        ))}
      </Tabs>
    );
  }

  return (
    <NativeTabs
      backgroundColor={colors.background}
      indicatorColor={colors.backgroundElement}
      labelStyle={{ selected: { color: colors.text } }}>
      {visibleTabs.map((tab) => (
        <NativeTabs.Trigger key={tab.name} name={tab.name}>
          <NativeTabs.Trigger.Label>{tab.title}</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={tab.sf} md={tab.md} />
        </NativeTabs.Trigger>
      ))}
    </NativeTabs>
  );
}
