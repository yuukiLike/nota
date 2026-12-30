import { Pressable, StyleSheet, Text, View } from 'react-native'

const gold = '#ffdb64'
const ink = '#292a2d'
const paper = '#fffefa'
export const ui = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#faf9f3' },
  stack: {
    flexGrow: 1,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    gap: 18,
    paddingHorizontal: 16,
    paddingVertical: 16,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  spread: { justifyContent: 'space-between' },
  brand: {
    color: ink,
    fontSize: 29,
    fontWeight: '700',
    letterSpacing: -1,
    fontFamily: 'Bradley Hand',
    transform: [{ rotate: '-3deg' }],
  },
  pencil: {
    width: 32,
    height: 11,
    borderRadius: 3,
    borderWidth: 1.5,
    borderColor: ink,
    backgroundColor: gold,
    transform: [{ rotate: '-45deg' }],
  },
  tip: {
    position: 'absolute',
    left: -9,
    top: -1,
    borderRightWidth: 9,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderRightColor: ink,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
  },
  eraser: {
    position: 'absolute',
    right: 0,
    width: 8,
    height: 8,
    borderLeftWidth: 1.5,
    borderLeftColor: ink,
    backgroundColor: '#ef9e80',
  },
  title: {
    fontWeight: '800',
    fontSize: 32,
    color: ink,
    alignSelf: 'flex-start',
    borderBottomColor: gold,
    borderBottomWidth: 5,
    paddingHorizontal: 3,
  },
  subtitle: { fontWeight: '600', fontSize: 17, lineHeight: 25, color: ink },
  body: { fontSize: 16, lineHeight: 25, color: ink },
  muted: { fontSize: 14, lineHeight: 22, color: '#66625b' },
  error: { color: '#943c23', fontSize: 15, lineHeight: 23 },
  card: {
    borderWidth: 1,
    borderColor: '#45433f',
    borderRadius: 14,
    backgroundColor: paper,
    shadowColor: ink,
    shadowOpacity: 0.16,
    shadowOffset: { width: 2, height: 3 },
    shadowRadius: 0,
    padding: 16,
    gap: 12,
  },
  quote: { backgroundColor: '#fff3bb', padding: 12, borderRadius: 10, gap: 4 },
  field: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
    color: ink,
    borderRadius: 10,
    borderColor: '#bdb8ad',
    borderWidth: 1,
    minHeight: 48,
  },
  button: {
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: paper,
    borderWidth: 1,
    borderColor: '#726e66',
    borderRadius: 9,
  },
  label: { fontSize: 15, fontWeight: '600', color: ink },
  primary: {
    backgroundColor: gold,
    borderColor: ink,
    shadowColor: ink,
    shadowOpacity: 0.8,
    shadowOffset: { width: 1, height: 2 },
    shadowRadius: 0,
  },
  dim: { opacity: 0.45 },
})

export function Brand() {
  return (
    <View style={ui.row}>
      <View style={ui.pencil}>
        <View style={ui.tip} />
        <View style={ui.eraser} />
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
      <Text style={ui.label}>{label}</Text>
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
