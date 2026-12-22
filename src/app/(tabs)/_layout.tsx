import React from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { NativeTabs } from 'expo-router/native-tabs';
import { Tabs, usePathname, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';

import { Colors } from '@/constants/theme';
import { useColorScheme } from '@/hooks/use-color-scheme';
import { useUserRole } from '@/hooks/use-user-role';

const DESKTOP_BREAKPOINT = 900;
const SIDEBAR_WIDTH = 240;

const allTabs = [
  {
    name: 'index',
    href: '/',
    title: 'Summary',
    sf: { default: 'square.grid.2x2', selected: 'square.grid.2x2.fill' },
    md: { default: 'dashboard', selected: 'dashboard' },
    techAllowed: true,
  },
  {
    name: 'estimates',
    href: '/estimates',
    title: 'Estimates',
    sf: { default: 'doc.text', selected: 'doc.text.fill' },
    md: { default: 'request_quote', selected: 'request_quote' },
    techAllowed: false,
  },
  {
    name: 'work-orders',
    href: '/work-orders',
    title: 'Work Orders',
    sf: { default: 'wrench.and.screwdriver', selected: 'wrench.and.screwdriver.fill' },
    md: { default: 'construction', selected: 'construction' },
    techAllowed: true,
  },
  {
    name: 'invoices',
    href: '/invoices',
    title: 'Invoices',
    sf: { default: 'dollarsign.circle', selected: 'dollarsign.circle.fill' },
    md: { default: 'receipt_long', selected: 'receipt_long' },
    techAllowed: false,
  },
  {
    name: 'directory',
    href: '/directory',
    title: 'Directory',
    sf: { default: 'person.2', selected: 'person.2.fill' },
    md: { default: 'groups', selected: 'groups' },
    techAllowed: false,
  },
] as const;

type VisibleTab = (typeof allTabs)[number];

function DesktopSidebar({
  tabs,
  colors,
}: {
  tabs: readonly VisibleTab[];
  colors: (typeof Colors)['light'];
}) {
  const pathname = usePathname();
  const router = useRouter();

  return (
    <View
      style={[
        styles.sidebar,
        {
          width: SIDEBAR_WIDTH,
          backgroundColor: colors.backgroundElement ?? colors.background,
          borderRightColor: colors.textSecondary + '26',
        },
      ]}>
      <View style={styles.brandBlock}>
        <Text style={[styles.brandTitle, { color: colors.text }]}>Tekton</Text>
        <Text style={[styles.brandSubtitle, { color: colors.textSecondary }]}>
          Field Operations
        </Text>
      </View>

      <View style={styles.navList}>
        {tabs.map((tab) => {
          const isActive =
            tab.href === '/'
              ? pathname === '/' || pathname === '/index'
              : pathname === tab.href || pathname.startsWith(`${tab.href}/`);

          const tint = isActive ? colors.accent : colors.textSecondary;

          return (
            <Pressable
              key={tab.name}
              onPress={() => router.navigate(tab.href)}
              style={({ hovered, pressed }) => [
                styles.navItem,
                isActive && { backgroundColor: colors.accent + '18' },
                !isActive && (hovered || pressed) && { backgroundColor: colors.text + '0A' },
                Platform.OS === 'web' && ({ cursor: 'pointer' } as object),
              ]}>
              <SymbolView
                tintColor={tint}
                name={{ ios: 'house.fill', android: tab.md.default, web: tab.md.default }}
                size={20}
              />
              <Text
                style={[
                  styles.navLabel,
                  { color: isActive ? colors.text : colors.textSecondary },
                  isActive && styles.navLabelActive,
                ]}>
                {tab.title}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function TabLayout() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  const { isTech } = useUserRole();
  const { width } = useWindowDimensions();

  const visibleTabs = isTech ? allTabs.filter((t) => t.techAllowed) : allTabs;
  const isDesktopWeb = Platform.OS === 'web' && width >= DESKTOP_BREAKPOINT;

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.webShell, { backgroundColor: colors.background }]}>
        {isDesktopWeb && <DesktopSidebar tabs={visibleTabs} colors={colors} />}

        <View style={styles.webContent}>
          <Tabs
            screenOptions={{
              headerShadowVisible: false,
              tabBarActiveTintColor: colors.accent,
              tabBarInactiveTintColor: colors.textSecondary,
              tabBarStyle: isDesktopWeb
                ? { display: 'none' }
                : { backgroundColor: colors.background },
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
        </View>
      </View>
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

const styles = StyleSheet.create({
  webShell: {
    flex: 1,
    flexDirection: 'row',
    minHeight: '100%',
  },
  webContent: {
    flex: 1,
    minWidth: 0,
  },
  sidebar: {
    flexShrink: 0,
    borderRightWidth: 1,
    paddingVertical: 20,
    paddingHorizontal: 12,
    gap: 20,
  },
  brandBlock: {
    paddingHorizontal: 10,
    gap: 2,
  },
  brandTitle: {
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  brandSubtitle: {
    fontSize: 12,
    fontWeight: '500',
  },
  navList: {
    gap: 4,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  navLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  navLabelActive: {
    fontWeight: '600',
  },
});