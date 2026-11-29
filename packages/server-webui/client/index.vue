<template>
  <k-layout>
    <template #header>
      <span class="crumb">Server</span>
      <span class="self-url" v-if="state.baseUrl">{{ state.baseUrl }}</span>
    </template>

    <template #menu>
      <span
        class="badge"
        :class="state.listening ? 'badge-success' : 'badge-error'"
      >{{ state.listening ? 'Listening' : 'Offline' }}</span>
    </template>

    <div class="content-area">
      <k-tab-bar :tabs="tabs" :active="active" @select="active = $event as typeof active" />
      <routes v-if="active === 'routes'" />
      <requests v-else />
    </div>
  </k-layout>
</template>

<script lang="ts" setup>

import { ref } from 'vue'
import { useRpc } from '@cordisjs/client'
import type { Expose, State } from '../src'
import Routes from './routes.vue'
import Requests from './requests.vue'

const { state } = useRpc<State, Expose>()

const tabs = [
  { id: 'routes', label: 'Routes' },
  { id: 'requests', label: 'Requests' },
]

const active = ref<'routes' | 'requests'>('routes')

</script>

<style lang="scss" scoped>

.self-url {
  font-size: 12px;
  color: var(--text-tertiary);
  font-family: var(--font-mono);
  font-weight: 400;
  margin-left: 6px;
}

</style>
