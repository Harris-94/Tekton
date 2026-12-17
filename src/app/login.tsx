import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, TextField } from '@/components/ui';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { Spacing } from '@/constants/theme';
import { errorMessage } from '@/utils/format';
import { supabase } from '../../lib/supabase';

type Mode = 'login' | 'signup';

export default function LoginScreen() {
  const [mode, setMode] = useState<Mode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isError, setIsError] = useState(false);

  async function claimInviteIfAny() {
    const { error } = await supabase.rpc('claim_technician_invite');
    if (error) {
      console.warn('claim_technician_invite error:', error.message);
    }
  }

  async function onSubmit() {
    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setIsError(true);
      setMessage('Enter your email and password.');
      return;
    }

    setSubmitting(true);
    setMessage(null);

    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({
          email: trimmedEmail,
          password,
        });
        if (error) {
          throw error;
        }
        await claimInviteIfAny();
        return;
      }

      const { data, error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password,
      });
      if (error) {
        throw error;
      }
      if (data.session) {
        await claimInviteIfAny();
        return;
      }
      setIsError(false);
      setMessage('Account created. Check your email to confirm, then sign in.');
      setMode('login');
    } catch (error) {
      setIsError(true);
      setMessage(errorMessage(error));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ThemedView style={styles.root}>
      <SafeAreaView style={styles.safe}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboard}>
          <View style={styles.header}>
            <ThemedText type="subtitle">Tekton</ThemedText>
            <ThemedText themeColor="textSecondary">
              {mode === 'login'
                ? 'Sign in to manage estimates, work, and invoices.'
                : 'Create an account to start tracking jobs.'}
            </ThemedText>
          </View>

          <Card>
            <View style={styles.modeRow}>
              <ModeTab label="Login" selected={mode === 'login'} onPress={() => setMode('login')} />
              <ModeTab
                label="Sign Up"
                selected={mode === 'signup'}
                onPress={() => setMode('signup')}
              />
            </View>

            <TextField
              label="Email"
              autoCapitalize="none"
              autoComplete="email"
              keyboardType="email-address"
              placeholder="you@shop.com"
              value={email}
              onChangeText={setEmail}
            />
            <TextField
              label="Password"
              autoCapitalize="none"
              autoComplete={mode === 'login' ? 'password' : 'new-password'}
              placeholder="At least 6 characters"
              secureTextEntry
              value={password}
              onChangeText={setPassword}
            />

            {message ? (
              <ThemedText type="small" themeColor={isError ? 'danger' : 'success'}>
                {message}
              </ThemedText>
            ) : null}

            <Button
              label={mode === 'login' ? 'Sign In' : 'Create Account'}
              loading={submitting}
              onPress={() => {
                void onSubmit();
              }}
            />
          </Card>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </ThemedView>
  );
}

function ModeTab({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={[styles.modeTab, selected && styles.modeTabSelected]}>
      <ThemedText type="smallBold" themeColor={selected ? 'text' : 'textSecondary'}>
        {label}
      </ThemedText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  safe: {
    flex: 1,
  },
  keyboard: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.three,
    gap: Spacing.four,
  },
  header: {
    gap: Spacing.two,
  },
  modeRow: {
    flexDirection: 'row',
    gap: Spacing.two,
    marginBottom: Spacing.one,
  },
  modeTab: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  modeTabSelected: {
    backgroundColor: 'rgba(32, 138, 239, 0.12)',
  },
});