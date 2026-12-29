import { useEffect, useState } from 'react'
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import * as SecureStore from 'expo-secure-store'
import { ApiError, NotaClient, pair, serverUrl, type Connection } from '@nota/client'
import Notebook from './Notebook'
import { reminders } from './notifications'
import { recordings } from './recordingStorage'
import { Brand, Button, ErrorText, ui } from './ui'

const key = 'nota.mobile.connection.v1'
const storage = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }

function Connect({ onPaired, notice }: { onPaired: (connection: Connection) => void; notice: string }) {
  const [url, setUrl] = useState(__DEV__ ? 'http://127.0.0.1:3000' : '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(notice)
  const address = url.trim()
  const normalized = code.replace(/[\s-]/g, '')
  const valid = /^[0-9a-f]{12}$/i.test(normalized)
  const canConnect = !busy && !!address && valid

  async function connect() {
    if (!canConnect) return
    setBusy(true)
    setError('')
    try {
      const connection = await pair(
        address,
        normalized,
        Platform.OS === 'ios' ? 'iOS · Nota' : 'Android · Nota',
      )
      setCode('')
      try {
        await recordings.clear()
        await SecureStore.setItemAsync(key, JSON.stringify(connection), storage)
      } catch {
        await new NotaClient(connection).disconnect().catch(() => {})
        setError('无法安全保存登录信息，请在电脑撤销本次连接，解锁设备后重新配对。')
        return
      }
      onPaired(connection)
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '连接失败。请检查服务地址、网络和配对码。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={ui.stack}>
      <Brand />
      <View style={{ gap: 8, marginTop: 12 }}>
        <Text style={ui.title}>连接你的便签</Text>
        <Text style={ui.body}>在电脑上打开 Nota，点击头像，从「设备与声纹」选择「连接手机」。</Text>
      </View>
      <View style={ui.card}>
        <Text style={ui.subtitle}>服务地址</Text>
        <TextInput
          accessibilityLabel="服务地址"
          editable={!busy}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          value={url}
          onChangeText={setUrl}
          style={ui.field}
          placeholder="https://…"
          placeholderTextColor="#71817b"
        />
        <Text style={ui.muted}>
          填写自己的 HTTPS 地址。仅在 iOS 模拟器或已设置 USB 端口转发的 Android 上使用本机地址。
        </Text>
        <Text style={ui.subtitle}>一次性配对码</Text>
        <TextInput
          accessibilityLabel="一次性配对码"
          editable={!busy}
          autoCapitalize="characters"
          autoCorrect={false}
          secureTextEntry
          autoComplete="off"
          value={code}
          onChangeText={setCode}
          style={ui.field}
          placeholder="12 位配对码，5 分钟有效"
          placeholderTextColor="#71817b"
          onSubmitEditing={connect}
        />
        <ErrorText
          message={error || (normalized.length >= 12 && !valid ? '请输入 12 位数字或字母 A 至 F。' : '')}
        />
        <Button
          label={busy ? '正在连接…' : '连接手机'}
          primary
          disabled={!canConnect}
          onPress={connect}
        />
      </View>
      <Text style={ui.muted}>
        仅连接自己信任的服务。此手机可以查看和提交便签、回听录音及管理待办。你可随时在电脑撤销连接，管理硬件与声纹。
      </Text>
    </ScrollView>
  )
}

export default function App() {
  const [session, setSession] = useState<Connection | null>()
  const [notice, setNotice] = useState('')
  useEffect(() => {
    SecureStore.getItemAsync(key, storage)
      .then((raw) => {
        if (!raw) return setSession(null)
        const value = JSON.parse(raw)
        if (
          !value ||
          typeof value.owner !== 'string' ||
          !value.owner ||
          typeof value.token !== 'string' ||
          !/^[a-f0-9]{64}$/.test(value.token) ||
          serverUrl(value.url) !== value.url
        )
          throw Error()
        setSession(value)
      })
      .catch(() => {
        setNotice('无法读取连接信息，请检查设备是否已解锁。可重启应用重试，或在电脑撤销旧连接后配对。')
        setSession(null)
      })
  }, [])

  async function forget(message: string) {
    setSession(undefined)
    const notices = [message]
    try {
      await recordings.clear()
    } catch {
      notices.push('未能完全清除本机待重试录音。')
    }
    try {
      await reminders?.clear()
    } catch {
      notices.push('未能清除本机提醒，请在系统设置中关闭 Nota 通知。')
    }
    try {
      await SecureStore.deleteItemAsync(key, storage)
    } catch {
      notices.push('本机凭据未能清除，请在电脑撤销此手机的连接。')
    } finally {
      setNotice(notices.filter(Boolean).join(' '))
      setSession(null)
    }
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={ui.screen}>
        <StatusBar barStyle="dark-content" />
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={ui.screen}>
          {session === undefined ? (
            <ActivityIndicator style={ui.screen} color="#176657" />
          ) : session ? (
            <Notebook connection={session} onExit={forget} />
          ) : (
            <Connect onPaired={setSession} notice={notice} />
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </SafeAreaProvider>
  )
}
