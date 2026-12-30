import 'fast-text-encoding'
import 'react-native-url-polyfill/auto'
import { AppRegistry } from 'react-native'
import App from './App'
import { name } from './app.json'

AppRegistry.registerComponent(name, () => App)
