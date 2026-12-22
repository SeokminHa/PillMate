import { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, StyleSheet, Platform, ActivityIndicator, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '@/contexts/AuthContext';
import { useLanguage } from '@/contexts/LanguageContext';
import { Alert } from '@/lib/alert';
import Colors from '@/constants/colors';
import { Ionicons } from '@expo/vector-icons';

// Invite links look like https://host/?code=12345678
export function invitedCode(): string {
  if (Platform.OS !== 'web') return '';
  return new URLSearchParams(window.location.search).get('code') ?? '';
}

interface AuthScreenProps {
  startPairing?: boolean;
  reconnect?: boolean;
  onPairingClosed?: () => void;
}

export default function AuthScreen({ startPairing = false, reconnect = false, onPairingClosed }: AuthScreenProps) {
  const { login, register, pair } = useAuth();
  const { t, language, setLanguage } = useLanguage();
  const insets = useSafeAreaInsets();
  const webTopInset = Platform.OS === "web" ? 67 : 0;

  const [mode, setMode] = useState<'login' | 'register' | 'pair'>(startPairing ? 'pair' : 'login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [code, setCode] = useState(invitedCode);
  const [loading, setLoading] = useState(false);

  const handlePair = async () => {
    setLoading(true);
    try {
      await pair(code);
      if (Platform.OS === 'web') window.history.replaceState(null, '', '/');
      onPairingClosed?.();
    } catch (err: any) {
      const status = String(err?.message ?? '').slice(0, 3);
      Alert.alert(
        status === '404'
          ? (language === 'ko' ? '코드가 맞지 않거나 만료됐어요. 가족에게 새 코드를 받아 주세요.' : 'That code is wrong or has expired. Ask your family for a new one.')
          : status === '429' ? t('tooManyAttempts') : t('saveFailed'),
      );
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!username.trim() || !password.trim()) {
      Alert.alert(t('error'), t('allFieldsRequired'));
      return;
    }
    if (mode === 'register' && !displayName.trim()) {
      Alert.alert(t('error'), t('allFieldsRequired'));
      return;
    }

    if (mode === 'register' && password.trim().length < 8) {
      Alert.alert(t('error'), t('passwordTooShort'));
      return;
    }

    setLoading(true);
    try {
      if (mode === 'login') {
        await login(username.trim(), password.trim());
      } else {
        await register(username.trim(), password.trim(), displayName.trim());
      }
    } catch (err: any) {
      const status = String(err?.message ?? '').slice(0, 3);
      Alert.alert(t('error'), status === '429' ? t('tooManyAttempts')
        : status === '409' ? t('usernameTaken')
        : mode === 'login' ? t('loginFailed') : t('registerFailed'));
    } finally {
      setLoading(false);
    }
  };

  if (mode === 'pair') {
    return (
      <ScrollView style={{ backgroundColor: Colors.background }} contentContainerStyle={[styles.pairScreen, { paddingTop: insets.top + 48 }]}>
        <Text style={styles.pairTitle}>{language === 'ko' ? '연결 코드를 넣어 주세요' : 'Enter the connection code'}</Text>
        {reconnect && (
          <Text style={[styles.pairText, { color: '#92400E' }]}>
            {language === 'ko' ? '연결이 끊어졌어요. 가족에게 새 코드를 받아 주세요.' : 'This phone was disconnected. Ask your family for a new code.'}
          </Text>
        )}
        <Text style={styles.pairText}>
          {language === 'ko' ? '가족이 알려준 숫자 8자리예요. 가입은 필요 없어요.' : 'The 8 digits your family gave you. No sign-up needed.'}
        </Text>
        <TextInput
          style={styles.pairInput}
          value={code}
          onChangeText={setCode}
          keyboardType="number-pad"
          maxLength={9}
          testID="pair-code"
        />
        <Text style={styles.pairText}>
          {language === 'ko'
            ? '연결하면 코드를 준 가족이 약 이름, 시간, 먹었는지를 볼 수 있어요. 언제든 그만둘 수 있어요.'
            : 'Your family will see your medicine names, times and whether you took them. You can stop at any time.'}
        </Text>
        <TouchableOpacity
          style={[styles.pairButton, (loading || code.replace(/\D/g, '').length !== 8) && styles.buttonDisabled]}
          onPress={handlePair}
          disabled={loading || code.replace(/\D/g, '').length !== 8}
          testID="pair-submit"
        >
          <Text style={styles.pairButtonText}>{language === 'ko' ? '동의하고 연결' : 'Agree and connect'}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.switchMode} onPress={() => { setMode('login'); onPairingClosed?.(); }}>
          <Text style={styles.switchLink}>{language === 'ko' ? '돌아가기' : 'Back'}</Text>
        </TouchableOpacity>
      </ScrollView>
    );
  }

  return (
    <View style={[styles.container, { paddingTop: insets.top + webTopInset + 40 }]}>
      <View style={styles.header}>
        <Ionicons name="medical" size={48} color={Colors.primary} />
        <Text style={styles.title}>PillMate</Text>
        <Text style={styles.subtitle}>
          {language === 'ko' ? '약 복용을 쉽고 확실하게' : 'Simple & clear medication tracking'}
        </Text>
      </View>

      <View style={styles.form}>
        <View style={styles.inputGroup}>
          <Text style={styles.label}>{t('username')}</Text>
          <TextInput
            style={styles.input}
            placeholder={t('usernamePlaceholder')}
            placeholderTextColor="#999"
            value={username}
            onChangeText={setUsername}
            autoCapitalize="none"
            autoCorrect={false}
            testID="username-input"
          />
        </View>

        <View style={styles.inputGroup}>
          <Text style={styles.label}>{t('password')}</Text>
          <TextInput
            style={styles.input}
            placeholder={t('passwordPlaceholder')}
            placeholderTextColor="#999"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
            testID="password-input"
          />
        </View>

        {mode === 'register' && (
          <View style={styles.inputGroup}>
            <Text style={styles.label}>{t('displayNameLabel')}</Text>
            <TextInput
              style={styles.input}
              placeholder={t('displayNamePlaceholder')}
              placeholderTextColor="#999"
              value={displayName}
              onChangeText={setDisplayName}
              testID="displayname-input"
            />
          </View>
        )}

        <TouchableOpacity
          style={[styles.button, loading && styles.buttonDisabled]}
          onPress={handleSubmit}
          disabled={loading}
          testID="auth-submit"
        >
          {loading ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={styles.buttonText}>
              {mode === 'login' ? t('login') : t('register')}
            </Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.switchMode}
          onPress={() => setMode(mode === 'login' ? 'register' : 'login')}
        >
          <Text style={styles.switchText}>
            {mode === 'login' ? t('noAccount') : t('hasAccount')}
          </Text>
          <Text style={styles.switchLink}>
            {mode === 'login' ? t('register') : t('login')}
          </Text>
        </TouchableOpacity>

        <TouchableOpacity style={styles.parentButton} onPress={() => setMode('pair')} testID="pair-start">
          <Text style={styles.parentButtonText}>{language === 'ko' ? '부모님 휴대폰 연결' : "Connect parent's phone"}</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={styles.langToggle}
        onPress={() => setLanguage(language === 'ko' ? 'en' : 'ko')}
      >
        <Ionicons name="globe-outline" size={18} color="#666" />
        <Text style={styles.langText}>{language === 'ko' ? 'English' : '한국어'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  pairScreen: { padding: 24, gap: 20, width: '100%', maxWidth: 560, alignSelf: 'center' },
  pairTitle: { fontFamily: 'Inter_700Bold', fontSize: 28, color: Colors.text },
  pairText: { fontFamily: 'Inter_400Regular', fontSize: 19, lineHeight: 28, color: Colors.textSecondary },
  pairInput: { width: '100%', borderWidth: 2, borderColor: Colors.primaryDark, borderRadius: 16, padding: 16, fontSize: 32, textAlign: 'center', backgroundColor: '#fff', color: Colors.text },
  pairButton: { backgroundColor: Colors.primaryDark, borderRadius: 18, paddingVertical: 22, alignItems: 'center' },
  pairButtonText: { fontFamily: 'Inter_700Bold', fontSize: 24, color: '#fff' },
  parentButton: { marginTop: 24, borderWidth: 1, borderColor: Colors.primaryDark, borderRadius: 12, paddingVertical: 14, alignItems: 'center' },
  parentButtonText: { fontFamily: 'Inter_600SemiBold', fontSize: 16, color: Colors.primaryDark },
  container: {
    flex: 1,
    backgroundColor: '#f8f9fa',
    paddingHorizontal: 24,
  },
  header: {
    alignItems: 'center',
    marginBottom: 40,
  },
  title: {
    fontSize: 32,
    fontFamily: 'Inter_700Bold',
    color: Colors.primary,
    marginTop: 12,
  },
  subtitle: {
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
    color: '#666',
    marginTop: 8,
  },
  form: {
    gap: 16,
  },
  inputGroup: {
    gap: 6,
  },
  label: {
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
    color: '#333',
    marginLeft: 4,
  },
  input: {
    backgroundColor: '#fff',
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 16,
    fontFamily: 'Inter_400Regular',
    borderWidth: 1,
    borderColor: '#e0e0e0',
    color: '#333',
  },
  button: {
    backgroundColor: Colors.primary,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 8,
  },
  buttonDisabled: {
    opacity: 0.7,
  },
  buttonText: {
    color: '#fff',
    fontSize: 17,
    fontFamily: 'Inter_600SemiBold',
  },
  switchMode: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
    marginTop: 8,
  },
  switchText: {
    color: '#666',
    fontSize: 14,
    fontFamily: 'Inter_400Regular',
  },
  switchLink: {
    color: Colors.primary,
    fontSize: 14,
    fontFamily: 'Inter_600SemiBold',
  },
  demoInfo: {
    alignItems: 'center',
    marginTop: 16,
    padding: 12,
    backgroundColor: '#e8f4f8',
    borderRadius: 8,
  },
  demoText: {
    color: '#0D9488',
    fontSize: 13,
    fontFamily: 'Inter_500Medium',
  },
  langToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 32,
  },
  langText: {
    color: '#666',
    fontSize: 14,
    fontFamily: 'Inter_500Medium',
  },
});
