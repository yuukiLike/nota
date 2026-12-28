import { Pressable, StyleSheet, Text, View } from 'react-native'

const green = '#176657'
const ink = '#203731'
export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f8f9f6' },
  stack: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    gap: 18,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  spread: { justifyContent: 'space-between' },
  brand: { color: ink, fontSize: 23, fontWeight: '700', letterSpacing: -1 },
  mark: {
    backgroundColor: green,
    borderRadius: 11,
    height: 36,
    width: 36,
    flexDirection: 'row',
    gap: 2.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  wave: { width: 2.5, backgroundColor: '#fff', borderRadius: 2 },
  title: { fontWeight: '700', fontSize: 30, color: ink },
  subtitle: { fontWeight: '600', fontSize: 17, lineHeight: 25, color: ink },
  body: { fontSize: 16, lineHeight: 25, color: ink },
  muted: { fontSize: 14, lineHeight: 22, color: '#52655e' },
  error: { color: '#943c23', fontSize: 15, lineHeight: 23 },
  card: {
    borderWidth: 1,
    borderColor: '#dce4de',
    borderRadius: 18,
    backgroundColor: 'white',
    padding: 16,
    gap: 12,
  },
  quote: { backgroundColor: '#f1f6f2', padding: 12, borderRadius: 10, gap: 4 },
  field: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
    color: ink,
    borderRadius: 10,
    borderColor: '#cbd7ce',
    borderWidth: 1,
    minHeight: 48,
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 15,
    paddingVertical: 10,
    backgroundColor: '#e6f2ec',
    borderRadius: 12,
  },
  label: { fontSize: 15, fontWeight: '600', color: green },
  primary: { backgroundColor: green },
  white: { color: 'white' },
  dim: { opacity: 0.45 },
})

export function Brand() {
  return (
    <View style={ui.row}>
      <View style={ui.mark}>
        {[7, 14, 22, 12, 5].map((height) => (
          <View key={height} style={[ui.wave, { height }]} />
        ))}
      </View>
      <Text style={ui.brand}>Nota</Text>
    </View>
  )
}

export function Button({
  label,
  primary = false,
  disabled = false,
  onPress,
}: {
  label: string
  primary?: boolean
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [ui.button, primary && ui.primary, (disabled || pressed) && ui.dim]}
    >
      <Text style={[ui.label, primary && ui.white]}>{label}</Text>
    </Pressable>
  )
}

export function ErrorText({ message }: { message: string }) {
  return message ? (
    <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={ui.error}>
      {message}
    </Text>
  ) : null
}
