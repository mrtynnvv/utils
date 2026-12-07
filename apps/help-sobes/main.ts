import { createApp } from 'vue'
import App from './App.vue'
import { importRoomPreferences } from './importRoomPreferences'

importRoomPreferences()
createApp(App).mount('#app')
